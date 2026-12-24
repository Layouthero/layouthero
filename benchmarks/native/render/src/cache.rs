use crate::Transform;
use lh_core::Geometry;
use std::collections::HashMap;
use std::hash::{Hash, Hasher};
use std::sync::Arc;

pub const DEFAULT_GEOMETRY_CACHE_CAPACITY: usize = 256;

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum PathCommand {
    MoveTo {
        x: f32,
        y: f32,
    },
    LineTo {
        x: f32,
        y: f32,
    },
    QuadTo {
        cx: f32,
        cy: f32,
        x: f32,
        y: f32,
    },
    CubicTo {
        c1x: f32,
        c1y: f32,
        c2x: f32,
        c2y: f32,
        x: f32,
        y: f32,
    },
    Close,
}

#[inline]
fn canonical_f32_bits(value: f32) -> u32 {
    if value == 0.0 {
        0.0f32.to_bits()
    } else if value.is_nan() {
        f32::NAN.to_bits()
    } else {
        value.to_bits()
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Hash)]
enum CanonicalPathCommand {
    MoveTo(u32, u32),
    LineTo(u32, u32),
    QuadTo(u32, u32, u32, u32),
    CubicTo(u32, u32, u32, u32, u32, u32),
    Close,
}

impl From<&PathCommand> for CanonicalPathCommand {
    fn from(cmd: &PathCommand) -> Self {
        match *cmd {
            PathCommand::MoveTo { x, y } => {
                Self::MoveTo(canonical_f32_bits(x), canonical_f32_bits(y))
            }
            PathCommand::LineTo { x, y } => {
                Self::LineTo(canonical_f32_bits(x), canonical_f32_bits(y))
            }
            PathCommand::QuadTo { cx, cy, x, y } => Self::QuadTo(
                canonical_f32_bits(cx),
                canonical_f32_bits(cy),
                canonical_f32_bits(x),
                canonical_f32_bits(y),
            ),
            PathCommand::CubicTo {
                c1x,
                c1y,
                c2x,
                c2y,
                x,
                y,
            } => Self::CubicTo(
                canonical_f32_bits(c1x),
                canonical_f32_bits(c1y),
                canonical_f32_bits(c2x),
                canonical_f32_bits(c2y),
                canonical_f32_bits(x),
                canonical_f32_bits(y),
            ),
            PathCommand::Close => Self::Close,
        }
    }
}

fn empty_geometry() -> Geometry {
    Geometry {
        x: 0.0,
        y: 0.0,
        width: 0.0,
        height: 0.0,
        rotation: 0.0,
    }
}

/// Local vector shape independent of node world/parent `Transform` (PF10).
#[derive(Debug, Clone, PartialEq)]
pub struct LocalVectorShape {
    pub commands: Vec<PathCommand>,
    pub flatten_steps: u32,
}

impl LocalVectorShape {
    pub fn new(commands: Vec<PathCommand>) -> Self {
        Self {
            commands,
            flatten_steps: 8,
        }
    }

    pub fn with_flatten_steps(commands: Vec<PathCommand>, flatten_steps: u32) -> Self {
        Self {
            commands,
            flatten_steps: flatten_steps.max(1),
        }
    }

    #[must_use]
    pub fn cache_key(&self) -> GeometryCacheKey {
        GeometryCacheKey::from_shape(self)
    }

    #[must_use]
    pub fn local_bounds(&self) -> Geometry {
        let mut min_x = f32::INFINITY;
        let mut min_y = f32::INFINITY;
        let mut max_x = f32::NEG_INFINITY;
        let mut max_y = f32::NEG_INFINITY;

        let mut include = |x: f32, y: f32| {
            if x.is_finite() && y.is_finite() {
                min_x = min_x.min(x);
                min_y = min_y.min(y);
                max_x = max_x.max(x);
                max_y = max_y.max(y);
            }
        };

        for cmd in &self.commands {
            match *cmd {
                PathCommand::MoveTo { x, y } | PathCommand::LineTo { x, y } => include(x, y),
                PathCommand::QuadTo { cx, cy, x, y } => {
                    include(cx, cy);
                    include(x, y);
                }
                PathCommand::CubicTo {
                    c1x,
                    c1y,
                    c2x,
                    c2y,
                    x,
                    y,
                } => {
                    include(c1x, c1y);
                    include(c2x, c2y);
                    include(x, y);
                }
                PathCommand::Close => {}
            }
        }

        if !min_x.is_finite() || !min_y.is_finite() || !max_x.is_finite() || !max_y.is_finite() {
            return empty_geometry();
        }
        Geometry {
            x: min_x,
            y: min_y,
            width: (max_x - min_x).max(0.0),
            height: (max_y - min_y).max(0.0),
            rotation: 0.0,
        }
    }
}

/// Canonical cache key over local vector shape geometry only.
/// Excludes `Transform` (translation/rotation/scale) so transform updates reuse tessellation.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub struct GeometryCacheKey {
    commands: Vec<CanonicalPathCommand>,
    flatten_steps: u32,
}

impl GeometryCacheKey {
    pub fn from_shape(shape: &LocalVectorShape) -> Self {
        Self {
            commands: shape
                .commands
                .iter()
                .map(CanonicalPathCommand::from)
                .collect(),
            flatten_steps: shape.flatten_steps.max(1),
        }
    }

    pub fn fingerprint(&self) -> u64 {
        let mut hasher = std::collections::hash_map::DefaultHasher::new();
        self.hash(&mut hasher);
        hasher.finish()
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct TessellatedGeometry {
    pub contours: Vec<Vec<(f32, f32)>>,
    pub local_bounds: Geometry,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct GeometryCacheStats {
    pub hits: u64,
    pub misses: u64,
    pub tessellations: u64,
    pub evictions: u64,
    pub entries: usize,
    pub max_entries: usize,
}

#[derive(Debug)]
struct CachedEntry {
    geometry: Arc<TessellatedGeometry>,
    last_used: u64,
}

/// Bounded LRU cache mapping local vector geometry (without `Transform`) to tessellated contours.
#[derive(Debug)]
pub struct GeometryCache {
    max_entries: usize,
    entries: HashMap<GeometryCacheKey, CachedEntry>,
    clock: u64,
    hits: u64,
    misses: u64,
    tessellations: u64,
    evictions: u64,
}

impl Default for GeometryCache {
    fn default() -> Self {
        Self::new(DEFAULT_GEOMETRY_CACHE_CAPACITY)
    }
}

impl GeometryCache {
    pub fn new(max_entries: usize) -> Self {
        Self {
            max_entries: max_entries.max(1),
            entries: HashMap::new(),
            clock: 0,
            hits: 0,
            misses: 0,
            tessellations: 0,
            evictions: 0,
        }
    }

    pub fn get_or_tessellate(&mut self, shape: &LocalVectorShape) -> Arc<TessellatedGeometry> {
        let key = shape.cache_key();
        self.clock = self.clock.saturating_add(1);
        let tick = self.clock;

        if let Some(entry) = self.entries.get_mut(&key) {
            entry.last_used = tick;
            self.hits += 1;
            return Arc::clone(&entry.geometry);
        }

        self.misses += 1;
        if self.entries.len() >= self.max_entries {
            if let Some(lru_key) = self
                .entries
                .iter()
                .min_by_key(|(_, entry)| entry.last_used)
                .map(|(k, _)| k.clone())
            {
                self.entries.remove(&lru_key);
                self.evictions += 1;
            }
        }

        let geometry = Arc::new(tessellate_local_shape(shape));
        self.tessellations += 1;
        self.entries.insert(
            key,
            CachedEntry {
                geometry: Arc::clone(&geometry),
                last_used: tick,
            },
        );
        geometry
    }

    pub fn invalidate(&mut self, shape: &LocalVectorShape) -> bool {
        let key = shape.cache_key();
        self.entries.remove(&key).is_some()
    }

    pub fn clear(&mut self) {
        self.entries.clear();
        self.clock = 0;
        self.hits = 0;
        self.misses = 0;
        self.tessellations = 0;
        self.evictions = 0;
    }

    pub fn reset_counters(&mut self) {
        self.hits = 0;
        self.misses = 0;
        self.tessellations = 0;
        self.evictions = 0;
    }

    #[must_use]
    pub fn stats(&self) -> GeometryCacheStats {
        GeometryCacheStats {
            hits: self.hits,
            misses: self.misses,
            tessellations: self.tessellations,
            evictions: self.evictions,
            entries: self.entries.len(),
            max_entries: self.max_entries,
        }
    }
}

pub fn tessellate_local_shape(shape: &LocalVectorShape) -> TessellatedGeometry {
    let steps = shape.flatten_steps.max(1);
    let mut contours: Vec<Vec<(f32, f32)>> = Vec::new();
    let mut current: Vec<(f32, f32)> = Vec::new();
    let mut cursor = (0.0f32, 0.0f32);
    let mut contour_start = (0.0f32, 0.0f32);

    for cmd in &shape.commands {
        match *cmd {
            PathCommand::MoveTo { x, y } => {
                if current.len() >= 2 {
                    contours.push(std::mem::take(&mut current));
                } else {
                    current.clear();
                }
                cursor = (x, y);
                contour_start = (x, y);
                current.push(cursor);
            }
            PathCommand::LineTo { x, y } => {
                if current.is_empty() {
                    current.push(cursor);
                }
                cursor = (x, y);
                current.push(cursor);
            }
            PathCommand::QuadTo { cx, cy, x, y } => {
                if current.is_empty() {
                    current.push(cursor);
                }
                let p0 = cursor;
                let p1 = (cx, cy);
                let p2 = (x, y);
                for i in 1..=steps {
                    let t = i as f32 / steps as f32;
                    let mt = 1.0 - t;
                    let px = mt * mt * p0.0 + 2.0 * mt * t * p1.0 + t * t * p2.0;
                    let py = mt * mt * p0.1 + 2.0 * mt * t * p1.1 + t * t * p2.1;
                    current.push((px, py));
                }
                cursor = p2;
            }
            PathCommand::CubicTo {
                c1x,
                c1y,
                c2x,
                c2y,
                x,
                y,
            } => {
                if current.is_empty() {
                    current.push(cursor);
                }
                let p0 = cursor;
                let p1 = (c1x, c1y);
                let p2 = (c2x, c2y);
                let p3 = (x, y);
                for i in 1..=steps {
                    let t = i as f32 / steps as f32;
                    let mt = 1.0 - t;
                    let mt2 = mt * mt;
                    let t2 = t * t;
                    let px = mt2 * mt * p0.0
                        + 3.0 * mt2 * t * p1.0
                        + 3.0 * mt * t2 * p2.0
                        + t2 * t * p3.0;
                    let py = mt2 * mt * p0.1
                        + 3.0 * mt2 * t * p1.1
                        + 3.0 * mt * t2 * p2.1
                        + t2 * t * p3.1;
                    current.push((px, py));
                }
                cursor = p3;
            }
            PathCommand::Close => {
                if !current.is_empty() {
                    cursor = contour_start;
                    if let Some(&last) = current.last() {
                        if (last.0 - contour_start.0).abs() > 1e-6
                            || (last.1 - contour_start.1).abs() > 1e-6
                        {
                            current.push(contour_start);
                        }
                    }
                    if current.len() >= 2 {
                        contours.push(std::mem::take(&mut current));
                    } else {
                        current.clear();
                    }
                }
            }
        }
    }

    if current.len() >= 2 {
        contours.push(current);
    }

    let mut min_x = f32::INFINITY;
    let mut min_y = f32::INFINITY;
    let mut max_x = f32::NEG_INFINITY;
    let mut max_y = f32::NEG_INFINITY;
    for contour in &contours {
        for &(x, y) in contour {
            if x.is_finite() && y.is_finite() {
                min_x = min_x.min(x);
                min_y = min_y.min(y);
                max_x = max_x.max(x);
                max_y = max_y.max(y);
            }
        }
    }

    let local_bounds = if min_x.is_finite() && min_y.is_finite() {
        Geometry {
            x: min_x,
            y: min_y,
            width: (max_x - min_x).max(0.0),
            height: (max_y - min_y).max(0.0),
            rotation: 0.0,
        }
    } else {
        empty_geometry()
    };

    TessellatedGeometry {
        contours,
        local_bounds,
    }
}

pub fn transform_contours(
    contours: &[Vec<(f32, f32)>],
    transform: &Transform,
) -> Vec<Vec<(f32, f32)>> {
    contours
        .iter()
        .map(|contour| {
            contour
                .iter()
                .map(|&(x, y)| transform.point(x, y))
                .collect()
        })
        .collect()
}

pub fn contours_hit_test(contours: &[Vec<(f32, f32)>], px: f32, py: f32) -> bool {
    let mut winding: i32 = 0;
    for contour in contours {
        if contour.len() < 2 {
            continue;
        }
        let n = contour.len();
        for i in 0..n {
            let (x0, y0) = contour[i];
            let (x1, y1) = contour[(i + 1) % n];
            if y0 <= py {
                if y1 > py {
                    let cross = (x1 - x0) * (py - y0) - (px - x0) * (y1 - y0);
                    if cross > 0.0 {
                        winding += 1;
                    }
                }
            } else if y1 <= py {
                let cross = (x1 - x0) * (py - y0) - (px - x0) * (y1 - y0);
                if cross < 0.0 {
                    winding -= 1;
                }
            }
        }
    }
    winding != 0
}
