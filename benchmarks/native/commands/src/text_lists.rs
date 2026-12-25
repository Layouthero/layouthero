//! The command of `text.lists.1`. Mirrors `applyFormatList` of `commands.ts`.

use lh_core::{
    MAX_LIST_ITEMS_PER_TEXT, Node, close_blocks, format_list, paragraph_count, parse_list_format,
};
use serde_json::Value;

pub(crate) fn apply(node: &mut Node, from: usize, to: usize, list: &Value) -> Result<(), String> {
    let before = node.text.clone();
    let Some(body) = node
        .text
        .as_mut()
        .filter(|_| node.kind == lh_core::NodeKind::Text)
    else {
        return Err("only a text layer has lists".to_string());
    };
    let paragraphs = paragraph_count(&body.characters);
    if to <= from || to > paragraphs {
        return Err(format!(
            "from and to must name paragraphs of the text, which has {paragraphs}"
        ));
    }
    let format = parse_list_format(list)?;
    let items = format_list(
        &body.characters,
        &body.list_items,
        from,
        to,
        format.as_ref(),
    );
    if items.len() > MAX_LIST_ITEMS_PER_TEXT {
        return Err(format!(
            "a text has at most {MAX_LIST_ITEMS_PER_TEXT} list items"
        ));
    }
    body.list_items = items;
    body.extra.remove("list_items");
    close_blocks(before.as_ref(), node);
    Ok(())
}
