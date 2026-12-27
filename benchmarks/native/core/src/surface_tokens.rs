//! V5-F05 (0.3.1): token references on the items of a surface: the color of a solid fill, of a
//! gradient stop, of a stroke and of a shadow, and the width of a stroke. Mirrors `surfaceTokens.ts`.

use serde::{Deserialize, Serialize};

use crate::surface::{FillPaint, Gradient, GradientStop, NodeSurface, Rgba};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ItemList {
    Fills,
    Strokes,
    Shadows,
}

impl ItemList {
    #[must_use]
    pub const fn one(self) -> &'static str {
        match self {
            Self::Fills => "fill",
            Self::Strokes => "stroke",
            Self::Shadows => "shadow",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ItemTokenProperty {
    Color,
    Width,
}

impl ItemTokenProperty {
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Color => "color",
            Self::Width => "width",
        }
    }
}

/// Which item: a fill, a stroke or a shadow by its id; `stop` names one stop of its gradient.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SurfaceItemRef {
    pub list: ItemList,
    pub item: String,
    pub stop: Option<String>,
}

impl SurfaceItemRef {
    /// The name of a place in a message: `stroke 'stroke-2'`, `stop 'stop-1' of fill 'fill-1'`.
    #[must_use]
    pub fn describe(&self) -> String {
        let item = format!("{} '{}'", self.list.one(), self.item);
        self.stop
            .as_ref()
            .map_or_else(|| item.clone(), |stop| format!("stop '{stop}' of {item}"))
    }
}

/// One reference a surface holds.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ItemTokenUse {
    pub at: SurfaceItemRef,
    pub property: ItemTokenProperty,
    pub scope: &'static str,
    pub token_id: String,
}

/// The value and the reference at one place.
pub enum Slot<'a> {
    Color {
        color: &'a mut Rgba,
        token: &'a mut Option<String>,
        factor: &'a mut Option<f64>,
    },
    Width {
        thickness: &'a mut f32,
        token: &'a mut Option<String>,
    },
}

impl Slot<'_> {
    pub fn token(&mut self) -> &mut Option<String> {
        match self {
            Self::Color { token, .. } | Self::Width { token, .. } => token,
        }
    }
}

fn stops(gradient: &Gradient) -> &[GradientStop] {
    match gradient {
        Gradient::Linear { stops, .. }
        | Gradient::Radial { stops, .. }
        | Gradient::Angular { stops, .. } => stops,
    }
}

fn stops_mut(gradient: &mut Gradient) -> &mut Vec<GradientStop> {
    match gradient {
        Gradient::Linear { stops, .. }
        | Gradient::Radial { stops, .. }
        | Gradient::Angular { stops, .. } => stops,
    }
}

/// The references, in the order fills, strokes, shadows.
#[must_use]
pub fn item_token_uses(surface: &NodeSurface) -> Vec<ItemTokenUse> {
    let mut uses = Vec::new();
    let mut add =
        |list, item: &str, stop: Option<&str>, property, scope, token: Option<&String>| {
            if let Some(token) = token {
                uses.push(ItemTokenUse {
                    at: SurfaceItemRef {
                        list,
                        item: item.to_string(),
                        stop: stop.map(str::to_string),
                    },
                    property,
                    scope,
                    token_id: token.clone(),
                });
            }
        };
    let color = ItemTokenProperty::Color;
    for fill in surface.fills.iter().flatten() {
        match &fill.paint {
            FillPaint::Solid { color_token, .. } => add(
                ItemList::Fills,
                &fill.id,
                None,
                color,
                "fill",
                color_token.as_ref(),
            ),
            FillPaint::Gradient { gradient } => {
                for stop in stops(gradient) {
                    add(
                        ItemList::Fills,
                        &fill.id,
                        Some(&stop.id),
                        color,
                        "gradient",
                        stop.color_token.as_ref(),
                    );
                }
            }
            FillPaint::Image { .. } => {}
        }
    }
    for stroke in surface.strokes.iter().flatten() {
        add(
            ItemList::Strokes,
            &stroke.id,
            None,
            color,
            "stroke",
            stroke.color_token.as_ref(),
        );
        add(
            ItemList::Strokes,
            &stroke.id,
            None,
            ItemTokenProperty::Width,
            "stroke_width",
            stroke.width_token.as_ref(),
        );
        if let Some(FillPaint::Gradient { gradient }) = &stroke.paint {
            for stop in stops(gradient) {
                add(
                    ItemList::Strokes,
                    &stroke.id,
                    Some(&stop.id),
                    color,
                    "gradient",
                    stop.color_token.as_ref(),
                );
            }
        }
    }
    for shadow in surface.shadows.iter().flatten() {
        add(
            ItemList::Shadows,
            &shadow.id,
            None,
            color,
            "shadow",
            shadow.color_token.as_ref(),
        );
    }
    uses
}

fn stop_slot<'a>(gradient: &'a mut Gradient, id: &str) -> Option<Slot<'a>> {
    let stop = stops_mut(gradient).iter_mut().find(|stop| stop.id == id)?;
    Some(Slot::Color {
        color: &mut stop.color,
        token: &mut stop.color_token,
        factor: &mut stop.color_opacity,
    })
}

/// The place, when the surface has it.
pub fn slot_mut<'a>(
    surface: &'a mut NodeSurface,
    at: &SurfaceItemRef,
    property: ItemTokenProperty,
) -> Option<Slot<'a>> {
    match at.list {
        ItemList::Fills => {
            let fill = surface
                .fills
                .as_mut()?
                .iter_mut()
                .find(|f| f.id == at.item)?;
            if property == ItemTokenProperty::Width {
                return None;
            }
            match (&mut fill.paint, &at.stop) {
                (
                    FillPaint::Solid {
                        color,
                        color_token,
                        color_opacity,
                    },
                    None,
                ) => Some(Slot::Color {
                    color,
                    token: color_token,
                    factor: color_opacity,
                }),
                (FillPaint::Gradient { gradient }, Some(stop)) => stop_slot(gradient, stop),
                _ => None,
            }
        }
        ItemList::Strokes => {
            let stroke = surface
                .strokes
                .as_mut()?
                .iter_mut()
                .find(|s| s.id == at.item)?;
            match (&at.stop, property) {
                (None, ItemTokenProperty::Color) => Some(Slot::Color {
                    color: &mut stroke.color,
                    token: &mut stroke.color_token,
                    factor: &mut stroke.color_opacity,
                }),
                (None, ItemTokenProperty::Width) => Some(Slot::Width {
                    thickness: &mut stroke.thickness,
                    token: &mut stroke.width_token,
                }),
                (Some(stop), ItemTokenProperty::Color) => match &mut stroke.paint {
                    Some(FillPaint::Gradient { gradient }) => stop_slot(gradient, stop),
                    _ => None,
                },
                _ => None,
            }
        }
        ItemList::Shadows => {
            let shadow = surface
                .shadows
                .as_mut()?
                .iter_mut()
                .find(|s| s.id == at.item)?;
            (at.stop.is_none() && property == ItemTokenProperty::Color).then_some(Slot::Color {
                color: &mut shadow.color,
                token: &mut shadow.color_token,
                factor: &mut shadow.color_opacity,
            })
        }
    }
}

/// The color a token gives at a place, with the factor of the place.
#[must_use]
pub fn color_with_factor(color: Rgba, factor: Option<f64>) -> Rgba {
    let a = factor.map_or(color.a, |factor| {
        #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
        let a = (f64::from(color.a) * factor).round() as u8;
        a
    });
    Rgba { a, ..color }
}

/// A copy of `surface` with the token set at a place, or the reference removed (`token_id` `None`:
/// the factor goes too). `None` when the surface has no such place.
#[must_use]
pub fn with_item_token(
    surface: &NodeSurface,
    at: &SurfaceItemRef,
    property: ItemTokenProperty,
    token_id: Option<&str>,
) -> Option<NodeSurface> {
    let mut out = surface.clone();
    let mut slot = slot_mut(&mut out, at, property)?;
    *slot.token() = token_id.map(str::to_string);
    if token_id.is_none()
        && let Slot::Color { factor, .. } = slot
    {
        *factor = None;
    }
    Some(out)
}

/// Why the factors of a surface are not usable; `None` when they are.
#[must_use]
pub fn item_factor_error(surface: &NodeSurface) -> Option<String> {
    let fills = surface
        .fills
        .iter()
        .flatten()
        .filter_map(|fill| match &fill.paint {
            FillPaint::Solid {
                color_token,
                color_opacity,
                ..
            } => Some(("fills", &fill.id, color_token, color_opacity)),
            _ => None,
        });
    let gradients = surface
        .fills
        .iter()
        .flatten()
        .map(|fill| ("fills", &fill.id, Some(&fill.paint)))
        .chain(
            surface
                .strokes
                .iter()
                .flatten()
                .map(|stroke| ("strokes", &stroke.id, stroke.paint.as_ref())),
        )
        .flat_map(|(list, id, paint)| {
            let found = match paint {
                Some(FillPaint::Gradient { gradient }) => stops(gradient),
                _ => &[],
            };
            found
                .iter()
                .map(move |stop| (list, id, &stop.color_token, &stop.color_opacity))
        });
    let strokes = surface
        .strokes
        .iter()
        .flatten()
        .map(|s| ("strokes", &s.id, &s.color_token, &s.color_opacity));
    let shadows = surface
        .shadows
        .iter()
        .flatten()
        .map(|s| ("shadows", &s.id, &s.color_token, &s.color_opacity));
    for (list, id, token, factor) in fills.chain(gradients).chain(strokes).chain(shadows) {
        let Some(factor) = factor else { continue };
        if token.is_none() {
            return Some(format!(
                "{list} item {id}: color_opacity stands only beside color_token"
            ));
        }
        if !(0.0..=1.0).contains(factor) {
            return Some(format!(
                "{list} item {id}: color_opacity must be a number from 0 to 1"
            ));
        }
    }
    None
}

/// A factor on any item: it needs `tokens.types.2`.
#[must_use]
pub fn has_color_factor(surface: &NodeSurface) -> bool {
    let stop_factor = |paint: Option<&FillPaint>| matches!(paint, Some(FillPaint::Gradient { gradient }) if stops(gradient).iter().any(|s| s.color_opacity.is_some()));
    surface.fills.iter().flatten().any(|fill| {
        matches!(
            &fill.paint,
            FillPaint::Solid {
                color_opacity: Some(_),
                ..
            }
        ) || stop_factor(Some(&fill.paint))
    }) || surface
        .strokes
        .iter()
        .flatten()
        .any(|s| s.color_opacity.is_some() || stop_factor(s.paint.as_ref()))
        || surface
            .shadows
            .iter()
            .flatten()
            .any(|s| s.color_opacity.is_some())
}
