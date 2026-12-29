//! Track sizing of a grid with sizes of its own (`layout.grid-tracks.1`), one axis at a time.
//!
//! The steps are those of CSS Grid ("Grid Layout Algorithm", track sizing), for the tracks the
//! exported page can say: `Npx`, `auto`, `max-content` (hug) and `minmax(0, Nfr)`, with the tracks
//! aligned to the start. Where this and a browser differ, the browser is right: the web test
//! `gridTracksExport.browser.test.ts` compares the two.

/// How a track is sized.
#[derive(Debug, Clone, Copy, PartialEq)]
pub(super) enum Track {
    /// A share of what is left; nothing when nothing is left.
    Fr(f32),
    Px(f32),
    /// By its content, down to what its items can shrink to.
    Auto,
    /// As large as its largest item.
    Hug,
}

impl Track {
    /// Whether the size comes from the content.
    fn intrinsic(self) -> bool {
        matches!(self, Self::Auto | Self::Hug)
    }
}

/// What an item asks of the tracks it stands in, measured along the axis. All are outer sizes.
#[derive(Debug, Clone, Copy)]
pub(super) struct Contribution {
    pub start: usize,
    pub span: usize,
    /// The smallest the item can be.
    pub minimum: f32,
    pub min_content: f32,
    pub max_content: f32,
}

/// The room of the axis.
#[derive(Debug, Clone, Copy)]
pub(super) enum Space {
    /// The smallest size of the whole grid.
    MinContent,
    /// As much as the content asks for: a hug grid.
    MaxContent,
    /// So many pixels between the paddings.
    Definite(f32),
}

const EPSILON: f32 = 0.001;

/// Extra room for the `affected` tracks, shared equally; a track stops at its limit while another
/// still has room, and what no track has room for is shared equally by all.
fn spread(mut space: f32, affected: &[usize], size: &[f32], limit: &[f32], out: &mut [f32]) {
    let mut open: Vec<usize> = affected.to_vec();
    while space > EPSILON && !open.is_empty() {
        let share = space / open.len() as f32;
        open.retain(|&track| {
            let room = (limit[track] - size[track] - out[track]).max(0.0);
            let add = share.min(room);
            out[track] += add;
            space -= add;
            room > share + EPSILON
        });
    }
    if space > EPSILON && !affected.is_empty() {
        let share = space / affected.len() as f32;
        for &track in affected {
            out[track] += share;
        }
    }
}

struct Sizes {
    base: Vec<f32>,
    /// Infinite until a step gives the track a limit.
    limit: Vec<f32>,
}

impl Sizes {
    /// One step for the items of one span: each asks for what its contribution exceeds its tracks
    /// by, and a track takes the largest of what is asked of it.
    fn grow(
        &mut self,
        tracks: &[Track],
        items: &[&Contribution],
        gap: f32,
        takes: impl Fn(Track) -> bool,
        wanted: impl Fn(&Contribution) -> f32,
        // Raise the limits of the tracks, noting those that had none; without it, their sizes.
        mut growable: Option<&mut [bool]>,
    ) {
        let limits = growable.is_some();
        let count = tracks.len();
        let size: Vec<f32> = (0..count)
            .map(|index| {
                if limits && self.limit[index].is_finite() {
                    self.limit[index]
                } else {
                    self.base[index]
                }
            })
            .collect();
        // A limit is raised past what it is only when nothing else can take the room, unless the
        // step before has only just set it.
        let ceiling: Vec<f32> = (0..count)
            .map(|index| {
                if !limits {
                    self.limit[index]
                } else if growable.as_ref().is_some_and(|set| set[index])
                    || !self.limit[index].is_finite()
                {
                    f32::INFINITY
                } else {
                    self.limit[index]
                }
            })
            .collect();
        let mut planned: Vec<Option<f32>> = vec![None; count];
        for item in items {
            let spanned = item.start..(item.start + item.span).min(count);
            let affected: Vec<usize> = spanned
                .clone()
                .filter(|&index| takes(tracks[index]))
                .collect();
            if affected.is_empty() {
                continue;
            }
            let taken: f32 = spanned.map(|index| size[index]).sum::<f32>()
                + gap * item.span.saturating_sub(1) as f32;
            let mut add = vec![0.0_f32; count];
            spread(
                (wanted(item) - taken).max(0.0),
                &affected,
                &size,
                &ceiling,
                &mut add,
            );
            for index in affected {
                planned[index] = Some(planned[index].unwrap_or(0.0).max(add[index]));
            }
        }
        for (index, add) in planned.into_iter().enumerate() {
            let Some(add) = add else { continue };
            if !limits {
                self.base[index] += add;
            } else if self.limit[index].is_finite() {
                self.limit[index] += add;
            } else {
                self.limit[index] = self.base[index] + add;
                if let Some(set) = growable.as_deref_mut() {
                    set[index] = true;
                }
            }
        }
    }

    fn keep_limits_above_bases(&mut self) {
        for (limit, base) in self.limit.iter_mut().zip(&self.base) {
            if *limit < *base {
                *limit = *base;
            }
        }
    }
}

/// The size of one `fr` when `space` is shared by the flexible tracks of `range`.
fn flex_fraction(tracks: &[Track], base: &[f32], space: f32) -> f32 {
    let mut left = space;
    let mut shares = 0.0_f32;
    for (track, base) in tracks.iter().zip(base) {
        match track {
            Track::Fr(share) => shares += share,
            _ => left -= base,
        }
    }
    // Shares below 1 in all take only their part of the room.
    (left / shares.max(1.0)).max(0.0)
}

/// The rows of a grid without a height, and the height it takes: as high as its content asks,
/// within `min` and `max`. A browser then sizes `fr` rows again in that height, so that shares
/// below 1 in all fill only their part of it, and an `auto` row gives way to a `max`.
pub(super) fn size_open_tracks(
    tracks: &[Track],
    items: &[Contribution],
    gap: f32,
    (min, max): (f32, f32),
) -> (Vec<f32>, f32) {
    let mut sizes = size_tracks(tracks, items, gap, Space::MaxContent);
    let gaps = gap * tracks.len().saturating_sub(1) as f32;
    let room = (sizes.iter().sum::<f32>() + gaps)
        .max(min)
        .min(max.max(min));
    if tracks.iter().any(|track| matches!(track, Track::Fr(_))) {
        sizes = size_tracks(tracks, items, gap, Space::Definite(room));
    }
    (sizes, room)
}

/// The sizes of `tracks` for `items`, the gaps between them being `gap`.
pub(super) fn size_tracks(
    tracks: &[Track],
    items: &[Contribution],
    gap: f32,
    space: Space,
) -> Vec<f32> {
    let count = tracks.len();
    if count == 0 {
        return Vec::new();
    }
    let mut sizes = Sizes {
        base: tracks
            .iter()
            .map(|track| match track {
                Track::Px(px) => *px,
                _ => 0.0,
            })
            .collect(),
        limit: tracks
            .iter()
            .map(|track| match track {
                Track::Px(px) => *px,
                // A flexible track takes no part until the end.
                Track::Fr(_) => 0.0,
                Track::Auto | Track::Hug => f32::INFINITY,
            })
            .collect(),
    };
    // Asked for its smallest size, the grid takes the smallest content of an item for its minimum.
    // Asked for its largest, browsers keep the minimum, so that a spanning item still has room to
    // give to `hug` tracks.
    let smallest = |item: &Contribution| {
        if matches!(space, Space::MinContent) {
            item.min_content.max(item.minimum)
        } else {
            item.minimum
        }
    };

    // Items in one track.
    for item in items.iter().filter(|item| item.span == 1) {
        let Some(&track) = tracks.get(item.start) else {
            continue;
        };
        if !track.intrinsic() {
            continue;
        }
        let base = if track == Track::Hug {
            item.max_content
        } else {
            smallest(item)
        };
        let index = item.start;
        sizes.base[index] = sizes.base[index].max(base);
        let limit = if sizes.limit[index].is_finite() {
            sizes.limit[index]
        } else {
            0.0
        };
        sizes.limit[index] = limit.max(item.max_content);
    }
    sizes.keep_limits_above_bases();

    // Items across several tracks, the shorter spans first. One that crosses a flexible track asks
    // nothing of the others.
    let crosses_flexible = |item: &Contribution| {
        tracks[item.start.min(count - 1)..(item.start + item.span).min(count)]
            .iter()
            .any(|track| matches!(track, Track::Fr(_)))
    };
    let mut spans: Vec<usize> = items
        .iter()
        .filter(|item| item.span > 1 && !crosses_flexible(item))
        .map(|item| item.span)
        .collect();
    spans.sort_unstable();
    spans.dedup();
    let mut growable = vec![false; count];
    for span in spans {
        let group: Vec<&Contribution> = items
            .iter()
            .filter(|item| item.span == span && !crosses_flexible(item))
            .collect();
        let hug: fn(Track) -> bool = |track| track == Track::Hug;
        let intrinsic: fn(Track) -> bool = Track::intrinsic;
        growable.fill(false);
        // Sizes first: by the smallest each item can be, then by its content.
        sizes.grow(tracks, &group, gap, intrinsic, smallest, None);
        sizes.grow(tracks, &group, gap, hug, |item| item.min_content, None);
        sizes.grow(tracks, &group, gap, hug, |item| item.max_content, None);
        sizes.keep_limits_above_bases();
        // Then the limits, up to which room that is left grows the tracks.
        sizes.grow(
            tracks,
            &group,
            gap,
            intrinsic,
            |item| item.min_content,
            Some(&mut growable),
        );
        sizes.grow(
            tracks,
            &group,
            gap,
            intrinsic,
            |item| item.max_content,
            Some(&mut growable),
        );
    }
    for (limit, base) in sizes.limit.iter_mut().zip(&sizes.base) {
        if !limit.is_finite() {
            *limit = *base;
        }
    }
    sizes.keep_limits_above_bases();

    let gaps = gap * (count - 1) as f32;
    let flexible: Vec<usize> = (0..count)
        .filter(|&index| matches!(tracks[index], Track::Fr(_)))
        .collect();
    // Room that is left grows the content tracks towards their limits.
    match space {
        Space::MinContent => {}
        Space::MaxContent => {
            for index in 0..count {
                if tracks[index].intrinsic() {
                    sizes.base[index] = sizes.limit[index];
                }
            }
        }
        Space::Definite(room) => {
            let mut free = room - gaps - sizes.base.iter().sum::<f32>();
            let mut open: Vec<usize> = (0..count)
                .filter(|&index| sizes.limit[index] > sizes.base[index] + EPSILON)
                .collect();
            while free > EPSILON && !open.is_empty() {
                let share = free / open.len() as f32;
                open.retain(|&index| {
                    let room = sizes.limit[index] - sizes.base[index];
                    let add = share.min(room);
                    sizes.base[index] += add;
                    free -= add;
                    room > share + EPSILON
                });
            }
        }
    }
    if flexible.is_empty() {
        return sizes.base;
    }
    let fraction = match space {
        Space::MinContent => 0.0,
        Space::Definite(room) => flex_fraction(tracks, &sizes.base, room - gaps),
        Space::MaxContent => items
            .iter()
            .filter(|item| crosses_flexible(item))
            .map(|item| {
                let range = item.start..(item.start + item.span).min(count);
                flex_fraction(
                    &tracks[range.clone()],
                    &sizes.base[range.clone()],
                    item.max_content - gap * range.len().saturating_sub(1) as f32,
                )
            })
            .fold(0.0, f32::max),
    };
    for index in flexible {
        if let Track::Fr(share) = tracks[index] {
            sizes.base[index] = sizes.base[index].max(fraction * share);
        }
    }
    sizes.base
}

#[cfg(test)]
mod tests {
    use super::*;

    fn item(start: usize, span: usize, minimum: f32, content: f32) -> Contribution {
        Contribution {
            start,
            span,
            minimum,
            min_content: minimum,
            max_content: content,
        }
    }

    fn sized_by(tracks: &[Track], items: &[Contribution], space: Space) -> Vec<f32> {
        size_tracks(tracks, items, 10.0, space)
    }

    #[test]
    fn pixels_are_fixed_and_shares_take_what_is_left() {
        let tracks = [Track::Px(100.0), Track::Fr(1.0), Track::Fr(2.0)];
        assert_eq!(
            sized_by(&tracks, &[], Space::Definite(420.0)),
            [100.0, 100.0, 200.0]
        );
        // Nothing left: a share is nothing, whatever stands in it.
        assert_eq!(
            sized_by(&tracks, &[item(1, 1, 50.0, 50.0)], Space::Definite(80.0)),
            [100.0, 0.0, 0.0]
        );
    }

    #[test]
    fn a_hug_track_keeps_its_content_and_an_auto_track_gives_way() {
        let tracks = [Track::Hug, Track::Auto];
        let items = [item(0, 1, 120.0, 120.0), item(1, 1, 30.0, 200.0)];
        assert_eq!(
            sized_by(&tracks, &items, Space::Definite(500.0)),
            [120.0, 200.0]
        );
        assert_eq!(
            sized_by(&tracks, &items, Space::Definite(230.0)),
            [120.0, 100.0]
        );
        assert_eq!(
            sized_by(&tracks, &items, Space::Definite(100.0)),
            [120.0, 30.0]
        );
    }

    #[test]
    fn a_spanning_item_adds_what_its_tracks_lack() {
        let tracks = [Track::Hug, Track::Hug];
        let items = [item(0, 1, 40.0, 40.0), item(0, 2, 150.0, 150.0)];
        // The first track is full, so the other takes it all.
        assert_eq!(sized_by(&tracks, &items, Space::MaxContent), [40.0, 100.0]);
        // Across a share it asks nothing of the content tracks.
        let tracks = [Track::Hug, Track::Fr(1.0)];
        assert_eq!(
            sized_by(&tracks, &items, Space::Definite(300.0)),
            [40.0, 250.0]
        );
    }

    #[test]
    fn a_hug_grid_gives_every_share_the_largest_content_per_share() {
        let tracks = [Track::Fr(1.0), Track::Fr(2.0)];
        let items = [item(0, 1, 60.0, 60.0), item(1, 1, 60.0, 60.0)];
        assert_eq!(sized_by(&tracks, &items, Space::MaxContent), [60.0, 120.0]);
    }

    #[test]
    fn a_grid_without_a_height_shares_what_it_takes_among_its_shares() {
        let items = [item(0, 1, 0.0, 26.0), item(1, 1, 0.0, 26.0)];
        let open = |share: f32, limits| {
            size_open_tracks(&[Track::Auto, Track::Fr(share)], &items, 10.0, limits)
        };
        // Over its max: the content row stays as high as its item, the share gives way.
        assert_eq!(open(1.0, (0.0, 40.0)), (vec![26.0, 4.0], 40.0));
        // Under its min: the share takes what is left.
        assert_eq!(open(1.0, (100.0, 4000.0)), (vec![26.0, 64.0], 100.0));
        // Half a share: as high as if it were whole, and then half of that.
        assert_eq!(open(0.5, (0.0, 4000.0)), (vec![26.0, 6.5], 49.0));
    }
}
