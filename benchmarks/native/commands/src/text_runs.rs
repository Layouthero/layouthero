//! The commands of `text.runs.1`. Mirrors the cases of `commands.ts`.

use lh_core::{
    Document, Node, StyledRange, TextBody, base_face, effective_artwork_theme, format_runs,
    parse_text_format, reconcile_runs, replaced_runs, resolve_node_typography, run_face_issue,
};

use crate::Operation;

const NOT_TEXT: &str = "only a text layer has styles for a part of its text";

/// The list of ranges `node` gets from `op`, or why it is refused.
pub(crate) fn next(
    doc: &Document,
    node: &Node,
    op: &Operation,
) -> Result<Vec<StyledRange>, String> {
    let Some(body) = node
        .text
        .as_ref()
        .filter(|_| node.kind == lh_core::NodeKind::Text)
    else {
        return Err(NOT_TEXT.to_string());
    };
    let next = match op {
        Operation::FormatText {
            start, end, format, ..
        } => {
            if end <= start || *end > body.characters.chars().count() {
                return Err("the selection must be a range inside the text".to_string());
            }
            let format = parse_text_format(format)?;
            format_runs(&body.characters, &body.runs, *start, *end, &format)
        }
        Operation::SetTextRuns { runs, .. } => replaced_runs(runs, &body.characters)?,
        _ => return Ok(body.runs.clone()),
    };
    // A style new to the text must not ask for an italic or a typeface that is not there.
    let typography = resolve_node_typography(doc, node, effective_artwork_theme(doc));
    let base = base_face(
        &body.font_id,
        typography
            .as_ref()
            .map(|style| (style.font_family.as_str(), style.font_weight)),
        &doc.fonts,
    );
    let new = next
        .iter()
        .filter(|run| body.runs.iter().all(|old| old.style != run.style));
    for run in new {
        if let Some(issue) = run_face_issue(&run.style, &base, &doc.fonts) {
            return Err(issue);
        }
    }
    Ok(next)
}

/// The ranges after an edit that replaced a text body. An edit that changes the characters and brings
/// no ranges of its own moves those of the layer with it; `runs: []` removes them.
pub(crate) fn carry(before: Option<&TextBody>, node: &mut Node) {
    let Some(next) = node.text.as_mut() else {
        return;
    };
    if next
        .extra
        .get("runs")
        .and_then(serde_json::Value::as_array)
        .is_some_and(Vec::is_empty)
    {
        next.extra.remove("runs");
        return;
    }
    let Some(before) = before.filter(|body| !body.runs.is_empty()) else {
        return;
    };
    if next.extra.contains_key("runs") || (!next.runs.is_empty() && next.runs != before.runs) {
        return;
    }
    next.runs = reconcile_runs(&before.characters, &next.characters, &before.runs);
}
