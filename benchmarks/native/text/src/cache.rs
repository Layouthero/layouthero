//! Deterministic LRU caches and font catalog for paragraph measurement and glyph shaping (PF09).

use crate::{
    FontFace, ParagraphMetrics, ParagraphOptions, ShapedInkReport, TextError,
    measure_paragraph_with_chain_opts, order_chain, pinned_font_chain, shape_ink_with_chain_opts,
};
use lh_core::{Id, TextAlign, TextVerticalAlign, TextWrap, needs_cjk_font};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap};

/// Canonical text direction override for paragraph layout and shaping.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TextDirection {
    #[default]
    Auto,
    Ltr,
    Rtl,
}

impl TextDirection {
    #[must_use]
    pub fn as_bidi(self) -> Option<sigilbuzz::Direction> {
        match self {
            Self::Auto => None,
            Self::Ltr => Some(sigilbuzz::Direction::Ltr),
            Self::Rtl => Some(sigilbuzz::Direction::Rtl),
        }
    }
}

/// Text shaping parameters tracked in the PF09 cache key alongside font, width, and text.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TextStyleOptions {
    pub variation_axes: Vec<(String, f32)>,
    pub language: Option<String>,
    pub direction: TextDirection,
    /// Standard ligatures (`liga`, `clig`). On by default.
    #[serde(default = "default_ligatures")]
    pub ligatures: bool,
    /// Bundled OFL face tried first for glyphs the primary face lacks. `None` keeps the
    /// pinned chain order.
    #[serde(default)]
    pub fallback_font_id: Option<String>,
    /// Line box height in CSS px, from the text style or the layer. `None` keeps the font's own
    /// metrics.
    #[serde(default)]
    pub line_height: Option<f32>,
    /// Space added after every character in CSS px, from the text style or the layer; negative brings
    /// them closer. Joined scripts (Arabic) are left alone, as browsers do.
    #[serde(default)]
    pub letter_spacing: Option<f32>,
    /// Side of the box the lines are placed at. `None`: where each paragraph starts. It moves
    /// drawn lines only, so it is no part of the measuring key.
    #[serde(default)]
    pub align: Option<TextAlign>,
    /// Parts with a style of their own (`text.runs.1`). Empty: one style for the whole text.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub spans: Vec<crate::TextSpan>,
    /// The letters to draw where the case of a part changes them; the bytes of `spans` are in these.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub shown: Option<String>,
    /// Paragraph spacing, indent, justification, vertical alignment and trim (`text.paragraph.2`).
    #[serde(default, skip_serializing_if = "is_default_paragraph")]
    pub paragraph: ParagraphOptions,
    /// Draw emoji with the emoji font (`text.emoji.1`). Without that font the text is drawn as before.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub emoji: bool,
    /// The document draws Japanese and Korean (`text.cjk.1`); the layer's own language is `language`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cjk: Option<crate::CjkStyle>,
}

fn is_default_paragraph(paragraph: &ParagraphOptions) -> bool {
    *paragraph == ParagraphOptions::default()
}

fn default_ligatures() -> bool {
    true
}

impl Default for TextStyleOptions {
    fn default() -> Self {
        Self {
            variation_axes: Vec::new(),
            language: None,
            direction: TextDirection::default(),
            ligatures: true,
            fallback_font_id: None,
            line_height: None,
            letter_spacing: None,
            align: None,
            spans: Vec::new(),
            shown: None,
            paragraph: ParagraphOptions::default(),
            emoji: false,
            cjk: None,
        }
    }
}

impl TextStyleOptions {
    #[must_use]
    pub fn with_axes(mut self, axes: Vec<(String, f32)>) -> Self {
        self.variation_axes = axes;
        self
    }

    #[must_use]
    pub fn with_language(mut self, language: Option<impl Into<String>>) -> Self {
        self.language = language.map(Into::into);
        self
    }

    /// The language of the page (`export.reading.1`), for a text that names none itself (`text.cjk.1`). Call
    /// it after `with_cjk`: a text drawn with a Chinese, Japanese or Korean file is of the language of that
    /// file, which the page does not choose. The exported page and the fonts the app loads say the same.
    #[must_use]
    pub fn with_page_language(mut self, text: &str, language: Option<&str>) -> Self {
        if self.language.is_none() && !(self.cjk.is_some() && needs_cjk_font(text)) {
            self.language = language.map(str::to_string);
        }
        self
    }

    #[must_use]
    pub fn with_ligatures(mut self, ligatures: bool) -> Self {
        self.ligatures = ligatures;
        self
    }

    #[must_use]
    pub fn with_fallback_font_id(mut self, fallback_font_id: Option<impl Into<String>>) -> Self {
        self.fallback_font_id = fallback_font_id.map(Into::into);
        self
    }

    #[must_use]
    pub fn with_line_height(mut self, line_height: Option<f32>) -> Self {
        self.line_height = line_height;
        self
    }

    #[must_use]
    pub fn with_letter_spacing(mut self, letter_spacing: Option<f32>) -> Self {
        self.letter_spacing = letter_spacing.filter(|px| *px != 0.0);
        self
    }

    #[must_use]
    pub fn with_align(mut self, align: Option<TextAlign>) -> Self {
        self.align = align;
        self
    }

    #[must_use]
    pub fn with_spans(mut self, spans: Vec<crate::TextSpan>) -> Self {
        self.spans = spans;
        self
    }

    #[must_use]
    pub fn with_shown(mut self, shown: Option<String>) -> Self {
        self.shown = shown;
        self
    }

    #[must_use]
    pub fn with_paragraph(mut self, paragraph: ParagraphOptions) -> Self {
        self.paragraph = paragraph;
        self
    }

    #[must_use]
    pub fn with_cjk(mut self, document: Option<lh_core::TextLanguage>) -> Self {
        self.cjk = document.map(crate::CjkStyle::of);
        self
    }

    #[must_use]
    pub fn with_emoji(mut self, emoji: bool) -> Self {
        self.emoji = emoji;
        self
    }

    #[must_use]
    pub fn with_direction(mut self, direction: TextDirection) -> Self {
        self.direction = direction;
        self
    }
}

#[derive(Debug, Clone)]
enum StoredBytes {
    Static(&'static [u8]),
    Owned(Vec<u8>),
}

impl StoredBytes {
    fn as_slice(&self) -> &[u8] {
        match self {
            Self::Static(s) => s,
            Self::Owned(v) => v.as_slice(),
        }
    }
}

#[derive(Debug, Clone)]
struct CatalogEntry {
    faces: Vec<(FontFace, StoredBytes)>,
    version: u64,
    is_substitute: bool,
}

/// Resolved font fallback chain paired with provenance hashes and catalog version.
#[derive(Debug, Clone)]
pub struct ResolvedFontChain<'a> {
    pub refs: Vec<(FontFace, &'a [u8])>,
    pub chain_hashes: Vec<String>,
    pub version: u64,
    pub is_substitute: bool,
}

/// Font registry tracking loaded faces, provisional substitutes, and per-font revisions.
///
/// Loading the real font after a substitute increments the entry's `version` and replaces
/// its `chain_hashes`, ensuring cached substitute metrics are immediately invalidated.
#[derive(Debug, Clone, Default)]
pub struct FontCatalog {
    epoch: u64,
    entries: BTreeMap<String, CatalogEntry>,
}

impl FontCatalog {
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    #[must_use]
    pub fn epoch(&self) -> u64 {
        self.epoch
    }

    fn bump_version(&mut self, font_id: &str) -> u64 {
        self.epoch = self.epoch.wrapping_add(1);
        let prev = self.entries.get(font_id).map_or(0, |e| e.version);
        prev.wrapping_add(1)
    }

    /// Register or replace the full chain for `font_id` as a real (non-substitute) font.
    pub fn register_chain(&mut self, font_id: &str, chain: Vec<(FontFace, Vec<u8>)>) {
        let version = self.bump_version(font_id);
        let faces = chain
            .into_iter()
            .map(|(f, b)| (f, StoredBytes::Owned(b)))
            .collect();
        self.entries.insert(
            font_id.to_string(),
            CatalogEntry {
                faces,
                version,
                is_substitute: false,
            },
        );
    }

    /// Register a single font face under its own ID as loaded (non-substitute).
    pub fn register_font(&mut self, face: FontFace, bytes: Vec<u8>) {
        let id = face.id.as_str().to_string();
        self.register_chain(&id, vec![(face, bytes)]);
    }

    /// Register a provisional substitute chain for an unloaded font ID.
    pub fn register_substitute(
        &mut self,
        requested_font_id: &str,
        chain: Vec<(FontFace, Vec<u8>)>,
    ) {
        let version = self.bump_version(requested_font_id);
        let faces = chain
            .into_iter()
            .map(|(f, b)| (f, StoredBytes::Owned(b)))
            .collect();
        self.entries.insert(
            requested_font_id.to_string(),
            CatalogEntry {
                faces,
                version,
                is_substitute: true,
            },
        );
    }

    /// Register a provisional substitute backed by a pinned font chain.
    ///
    /// # Errors
    /// Returns [`TextError::MissingFont`] when `pinned_fallback_id` is not registered.
    pub fn register_pinned_substitute(
        &mut self,
        requested_font_id: &str,
        pinned_fallback_id: &str,
    ) -> Result<(), TextError> {
        let chain = pinned_font_chain(pinned_fallback_id).ok_or_else(|| {
            let id = Id::parse(pinned_fallback_id)
                .unwrap_or_else(|_| Id::parse("unknown-font").expect("static font id"));
            TextError::MissingFont(id)
        })?;
        let version = self.bump_version(requested_font_id);
        let faces = chain
            .into_iter()
            .map(|(f, b)| (f, StoredBytes::Static(b)))
            .collect();
        self.entries.insert(
            requested_font_id.to_string(),
            CatalogEntry {
                faces,
                version,
                is_substitute: true,
            },
        );
        Ok(())
    }

    /// Load the real font for `font_id`, replacing any provisional substitute.
    pub fn load_font(&mut self, font_id: &str, face: FontFace, bytes: Vec<u8>) {
        self.register_chain(font_id, vec![(face, bytes)]);
    }

    /// Remove an override/substitute entry for `font_id`.
    pub fn unregister(&mut self, font_id: &str) -> bool {
        let removed = self.entries.remove(font_id).is_some();
        if removed {
            self.epoch = self.epoch.wrapping_add(1);
        }
        removed
    }

    #[must_use]
    pub fn is_substitute(&self, font_id: &str) -> bool {
        self.entries
            .get(font_id)
            .is_some_and(|entry| entry.is_substitute)
    }

    /// Resolve a font chain from catalog overrides or the built-in pinned chains.
    #[must_use]
    pub fn resolve<'a>(&'a self, font_id: &str) -> Option<ResolvedFontChain<'a>> {
        if let Some(entry) = self.entries.get(font_id) {
            let refs: Vec<(FontFace, &'a [u8])> = entry
                .faces
                .iter()
                .map(|(f, b)| (f.clone(), b.as_slice()))
                .collect();
            let chain_hashes = entry
                .faces
                .iter()
                .map(|(f, _)| format!("{}:{}", f.id.as_str(), f.data_hash))
                .collect();
            return Some(ResolvedFontChain {
                refs,
                chain_hashes,
                version: entry.version,
                is_substitute: entry.is_substitute,
            });
        }
        let chain = pinned_font_chain(font_id)?;
        let chain_hashes = chain
            .iter()
            .map(|(f, _)| format!("{}:{}", f.id.as_str(), f.data_hash))
            .collect();
        let refs = chain.into_iter().collect();
        Some(ResolvedFontChain {
            refs,
            chain_hashes,
            version: 0,
            is_substitute: false,
        })
    }
}

/// The fallback id only counts when it actually reorders the chain; ids that leave the order
/// unchanged share one cache entry with the default.
fn effective_fallback_id(
    chain: &[(FontFace, &[u8])],
    fallback_font_id: Option<&str>,
) -> Option<String> {
    let ordered = order_chain(chain, fallback_font_id);
    let same = ordered.iter().zip(chain).all(|(a, b)| a.0.id == b.0.id);
    if same {
        None
    } else {
        fallback_font_id.map(str::to_string)
    }
}

fn canonical_f32_bits(value: f32) -> u32 {
    if value.is_nan() {
        f32::NAN.to_bits()
    } else if value == 0.0 {
        0.0_f32.to_bits()
    } else {
        value.to_bits()
    }
}

fn normalize_axes_key(
    face_axes: &[(String, f32)],
    style_axes: &[(String, f32)],
) -> Vec<(String, u32)> {
    let mut map = BTreeMap::new();
    for (tag, val) in face_axes {
        map.insert(tag.clone(), canonical_f32_bits(*val));
    }
    for (tag, val) in style_axes {
        map.insert(tag.clone(), canonical_f32_bits(*val));
    }
    map.into_iter().collect()
}

fn normalize_language(language: Option<&str>) -> Option<String> {
    language
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_ascii_lowercase)
}

/// Complete key identifying one cached paragraph measurement.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct TextCacheKey {
    pub font_id: String,
    pub font_version: u64,
    pub is_substitute: bool,
    pub chain_hashes: Vec<String>,
    pub variation_axes: Vec<(String, u32)>,
    pub language: Option<String>,
    pub direction: TextDirection,
    pub ligatures: bool,
    /// Effective fallback order: the chosen face id when it reorders the chain, else `None`.
    pub fallback_font_id: Option<String>,
    pub line_height_bits: Option<u32>,
    /// Emoji are drawn with the emoji font: asked for, and the font is there.
    pub emoji: bool,
    pub cjk: Option<crate::CjkStyle>,
    pub letter_spacing_bits: Option<u32>,
    pub font_size_bits: u32,
    pub max_width_bits: u32,
    pub text: String,
    spans: Vec<crate::spans::SpanKey>,
    /// What of the paragraph options changes a measure: blocks, trim, spacing and indent.
    paragraph: (bool, bool, u32, u32),
    /// The line limit and the way lines wrap.
    lines: (Option<u32>, Option<TextWrap>),
    /// The list items with their indents, and the space between items.
    list: (Vec<Option<(String, u32)>>, Option<u32>),
}

#[derive(Debug, Clone, PartialEq, Eq, Hash)]
struct ShapeCacheKey {
    base: TextCacheKey,
    origin_x_bits: u32,
    origin_y_bits: u32,
    align: Option<TextAlign>,
    justify: bool,
    vertical: Option<(TextVerticalAlign, u32)>,
}

/// Counters tracking cache efficiency and invalidation behavior (PF09 evidence).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
pub struct TextCacheStats {
    pub measure_hits: u64,
    pub measure_misses: u64,
    pub measure_entries: usize,
    pub shape_hits: u64,
    pub shape_misses: u64,
    pub shape_entries: usize,
    pub invalidations: u64,
    pub evictions: u64,
    pub max_entries: usize,
}

#[derive(Debug, Clone)]
struct LruEntry<V> {
    last_used: u64,
    value: V,
}

#[derive(Debug, Clone)]
struct LruMap<K: Eq + std::hash::Hash, V> {
    max_entries: usize,
    tick: u64,
    map: HashMap<K, LruEntry<V>>,
}

impl<K: Eq + std::hash::Hash, V> LruMap<K, V> {
    fn new(max_entries: usize) -> Self {
        Self {
            max_entries,
            tick: 0,
            map: HashMap::new(),
        }
    }

    fn get(&mut self, key: &K) -> Option<&V> {
        self.tick = self.tick.wrapping_add(1);
        let tick = self.tick;
        let entry = self.map.get_mut(key)?;
        entry.last_used = tick;
        Some(&entry.value)
    }

    fn retain<F: FnMut(&K) -> bool>(&mut self, mut keep: F) -> usize {
        let before = self.map.len();
        self.map.retain(|k, _| keep(k));
        before.saturating_sub(self.map.len())
    }

    fn clear_and_shrink(&mut self) {
        self.map.clear();
        self.map.shrink_to_fit();
        self.tick = 0;
    }

    fn len(&self) -> usize {
        self.map.len()
    }
}

impl<K: Eq + std::hash::Hash + Clone, V> LruMap<K, V> {
    fn insert_bounded(&mut self, key: K, value: V) -> u64 {
        if self.max_entries == 0 {
            return 0;
        }
        self.tick = self.tick.wrapping_add(1);
        let tick = self.tick;
        if let Some(existing) = self.map.get_mut(&key) {
            existing.last_used = tick;
            existing.value = value;
            return 0;
        }
        let mut evicted = 0u64;
        while self.map.len() >= self.max_entries {
            let victim = self
                .map
                .iter()
                .min_by_key(|(_, entry)| entry.last_used)
                .map(|(k, _)| k.clone());
            let Some(victim_key) = victim else {
                break;
            };
            self.map.remove(&victim_key);
            evicted += 1;
        }
        self.map.insert(
            key,
            LruEntry {
                last_used: tick,
                value,
            },
        );
        evicted
    }
}

/// Bounded LRU cache for paragraph metrics and shaped glyph ink contours.
#[derive(Debug, Clone)]
pub struct TextCache {
    max_entries: usize,
    measures: LruMap<TextCacheKey, ParagraphMetrics>,
    shapes: LruMap<ShapeCacheKey, ShapedInkReport>,
    stats: TextCacheStats,
}

impl Default for TextCache {
    fn default() -> Self {
        Self::new(1024)
    }
}

impl TextCache {
    #[must_use]
    pub fn new(max_entries: usize) -> Self {
        let mut cache = Self {
            max_entries,
            measures: LruMap::new(max_entries),
            shapes: LruMap::new(max_entries),
            stats: TextCacheStats::default(),
        };
        cache.stats.max_entries = max_entries;
        cache
    }

    #[must_use]
    pub fn stats(&self) -> TextCacheStats {
        let mut out = self.stats;
        out.measure_entries = self.measures.len();
        out.shape_entries = self.shapes.len();
        out.max_entries = self.max_entries;
        out
    }

    pub fn reset_stats(&mut self) {
        self.stats = TextCacheStats {
            measure_entries: self.measures.len(),
            shape_entries: self.shapes.len(),
            max_entries: self.max_entries,
            ..TextCacheStats::default()
        };
    }

    pub fn clear(&mut self) {
        let removed = self.measures.len() + self.shapes.len();
        self.measures.clear_and_shrink();
        self.shapes.clear_and_shrink();
        self.stats.invalidations += removed as u64;
    }

    /// Invalidate all cached entries associated with `font_id`.
    pub fn invalidate_font(&mut self, font_id: &str) -> usize {
        let m = self.measures.retain(|k| k.font_id != font_id);
        let s = self.shapes.retain(|k| k.base.font_id != font_id);
        let total = m + s;
        self.stats.invalidations += total as u64;
        total
    }

    fn purge_stale_font_versions(&mut self, font_id: &str, current_version: u64) {
        let m = self
            .measures
            .retain(|k| k.font_id != font_id || k.font_version == current_version);
        let s = self
            .shapes
            .retain(|k| k.base.font_id != font_id || k.base.font_version == current_version);
        self.stats.invalidations += (m + s) as u64;
    }

    fn resolve_key<'a>(
        catalog: &'a FontCatalog,
        font_id: &str,
        text: &str,
        font_size: f32,
        max_width: f32,
        style: &TextStyleOptions,
    ) -> Result<(ResolvedFontChain<'a>, TextCacheKey), TextError> {
        let text = style.shown.as_deref().unwrap_or(text);
        let resolved = catalog.resolve(font_id).ok_or_else(|| {
            let id = Id::parse(font_id)
                .unwrap_or_else(|_| Id::parse("unknown-font").expect("static font id"));
            TextError::MissingFont(id)
        })?;
        let primary_axes = resolved
            .refs
            .first()
            .map(|(f, _)| f.variation_axes.as_slice())
            .unwrap_or(&[]);
        // Named one by one: a new option does not compile until it is in the key or known not to measure.
        let ParagraphOptions {
            blocks,
            spacing,
            indent,
            trim,
            ref items,
            list_spacing,
            line_limit,
            wrap,
            // These place what is measured, and are part of the key of the shapes.
            justify: _,
            vertical_align: _,
            box_height: _,
        } = style.paragraph;
        let key = TextCacheKey {
            font_id: font_id.to_string(),
            font_version: resolved.version,
            is_substitute: resolved.is_substitute,
            chain_hashes: resolved.chain_hashes.clone(),
            variation_axes: normalize_axes_key(primary_axes, &style.variation_axes),
            language: normalize_language(style.language.as_deref()),
            direction: style.direction,
            ligatures: style.ligatures,
            fallback_font_id: effective_fallback_id(
                &resolved.refs,
                style.fallback_font_id.as_deref(),
            ),
            line_height_bits: style.line_height.map(canonical_f32_bits),
            emoji: style.emoji && crate::has_emoji_font(),
            cjk: style.cjk,
            letter_spacing_bits: style.letter_spacing.map(canonical_f32_bits),
            font_size_bits: canonical_f32_bits(font_size),
            max_width_bits: canonical_f32_bits(max_width),
            text: text.to_string(),
            spans: crate::spans::span_keys(&style.spans),
            paragraph: (
                blocks,
                trim,
                canonical_f32_bits(spacing),
                canonical_f32_bits(indent),
            ),
            lines: (line_limit, wrap),
            list: (
                items
                    .iter()
                    .map(|item| {
                        item.as_ref()
                            .map(|item| (item.marker.clone(), canonical_f32_bits(item.indent)))
                    })
                    .collect(),
                list_spacing.map(canonical_f32_bits),
            ),
        };
        Ok((resolved, key))
    }

    /// Build the normalized cache key for the requested font/text/style tuple.
    ///
    /// # Errors
    /// Returns [`TextError::MissingFont`] when `font_id` is absent from `catalog` and pinned chains.
    pub fn key_for(
        &self,
        catalog: &FontCatalog,
        font_id: &str,
        text: &str,
        font_size: f32,
        max_width: f32,
        style: &TextStyleOptions,
    ) -> Result<TextCacheKey, TextError> {
        let (_, key) = Self::resolve_key(catalog, font_id, text, font_size, max_width, style)?;
        Ok(key)
    }

    /// Measure a paragraph using cached results when all key components match.
    ///
    /// # Errors
    /// Returns [`TextError::MissingFont`] or shaping errors on cache miss.
    pub fn measure_paragraph(
        &mut self,
        catalog: &FontCatalog,
        font_id: &str,
        text: &str,
        font_size: f32,
        max_width: f32,
        style: &TextStyleOptions,
    ) -> Result<ParagraphMetrics, TextError> {
        let (resolved, key) =
            Self::resolve_key(catalog, font_id, text, font_size, max_width, style)?;
        self.purge_stale_font_versions(font_id, resolved.version);
        if let Some(hit) = self.measures.get(&key) {
            self.stats.measure_hits += 1;
            return Ok(hit.clone());
        }
        self.stats.measure_misses += 1;
        let measured = measure_paragraph_with_chain_opts(
            &resolved.refs,
            font_id,
            text,
            font_size,
            max_width,
            style,
        )?;
        self.stats.evictions += self.measures.insert_bounded(key, measured.clone());
        Ok(measured)
    }

    /// Shape text contours using cached results when all key components and origin match.
    ///
    /// # Errors
    /// Returns [`TextError::MissingFont`] or shaping errors on cache miss.
    #[allow(clippy::too_many_arguments)]
    pub fn shape_ink(
        &mut self,
        catalog: &FontCatalog,
        font_id: &str,
        text: &str,
        font_size: f32,
        max_width: f32,
        origin_x: f32,
        origin_y: f32,
        style: &TextStyleOptions,
    ) -> Result<ShapedInkReport, TextError> {
        let (resolved, base) =
            Self::resolve_key(catalog, font_id, text, font_size, max_width, style)?;
        self.purge_stale_font_versions(font_id, resolved.version);
        let key = ShapeCacheKey {
            base,
            origin_x_bits: canonical_f32_bits(origin_x),
            origin_y_bits: canonical_f32_bits(origin_y),
            align: style.align,
            justify: style.paragraph.justify,
            vertical: style.paragraph.vertical_align.map(|align| {
                let height = style.paragraph.box_height.unwrap_or(0.0);
                (align, canonical_f32_bits(height))
            }),
        };
        if let Some(hit) = self.shapes.get(&key) {
            self.stats.shape_hits += 1;
            return Ok(hit.clone());
        }
        self.stats.shape_misses += 1;
        let shaped = shape_ink_with_chain_opts(
            &resolved.refs,
            text,
            font_size,
            max_width,
            origin_x,
            origin_y,
            style,
        )?;
        self.stats.evictions += self.shapes.insert_bounded(key, shaped.clone());
        Ok(shaped)
    }
}
