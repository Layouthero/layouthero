//! Where a line of Japanese or Korean may end, and where a justified one takes its free width (`text.cjk.1`).
//!
//! The rules are what Chromium, WebKit and Firefox did with `line-break: strict` and `word-break: normal`
//! (`scripts/v5-e03/measure-cjk-breaks.mjs`), which are those of Unicode's line breaking algorithm (UAX 14).
//! They speak only of a place with such a letter on one side: everywhere else a line ends at a space, as before.

use lh_core::is_cjk;

/// What a letter lets a line do beside it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Class {
    /// A letter like any other.
    Letter,
    /// Ends no line: an opening bracket.
    Open,
    /// Begins no line and ends none: a quotation mark, a no-break space, a joiner.
    Glue,
    /// Begins no line: a closing bracket or a full stop.
    Close,
    /// Begins no line: a small kana, a mark of length or repetition, a middle dot.
    Small,
    /// Begins no line: a hyphen, a dash, a solidus, an ellipsis.
    Trailing,
    /// Ends no line before a letter: a currency sign that stands before its number.
    Before,
    /// Begins no line after a letter: a percent or degree sign.
    After,
    /// The long dash: not split from another one.
    Dash,
}

fn class(ch: char) -> Class {
    match ch {
        '(' | '[' | '{' | '｢' | '「' | '『' | '（' | '【' | '〈' | '《' | '〔' | '［' | '｛'
        | '〘' | '〖' | '〝' | '｟' => Class::Open,
        '"' | '\'' | '«' | '»' | '‘' | '’' | '“' | '”' | '\u{a0}' | '\u{200d}' | '\u{2011}'
        | '\u{202f}' | '\u{2060}' | '\u{feff}' => Class::Glue,
        ')' | ']' | '}' | '｣' | '」' | '』' | '）' | '】' | '〉' | '》' | '〕' | '］' | '｝'
        | '〙' | '〗' | '〟' | '｠' | '、' | '。' | '，' | '．' | '､' | '｡' | '.' | ',' | ':'
        | ';' | '!' | '?' | '！' | '？' | '：' | '；' => Class::Close,
        'ぁ'
        | 'ぃ'
        | 'ぅ'
        | 'ぇ'
        | 'ぉ'
        | 'っ'
        | 'ゃ'
        | 'ゅ'
        | 'ょ'
        | 'ゎ'
        | 'ゕ'
        | 'ゖ'
        | 'ァ'
        | 'ィ'
        | 'ゥ'
        | 'ェ'
        | 'ォ'
        | 'ッ'
        | 'ャ'
        | 'ュ'
        | 'ョ'
        | 'ヮ'
        | 'ヵ'
        | 'ヶ'
        | '\u{31f0}'..='\u{31ff}'
        | '\u{ff67}'..='\u{ff70}'
        | 'ー'
        | '々'
        | '〻'
        | 'ゝ'
        | 'ゞ'
        | 'ヽ'
        | 'ヾ'
        | '゛'
        | '゜'
        | 'ﾞ'
        | 'ﾟ'
        | '・'
        | '･'
        | '〜'
        | '゠'
        | '‼'
        | '⁇'
        | '⁈'
        | '⁉' => Class::Small,
        '-' | '/' | '|' | '‐' | '–' | '…' | '‥' => Class::Trailing,
        '$' | '£' | '¥' | '€' | '₩' | '＄' | '￡' | '￥' | '￦' | '№' | '−' | '\\' => {
            Class::Before
        }
        '%' | '％' | '‰' | '°' | '′' | '″' | '℃' | '℉' | '¢' | '￠' => Class::After,
        '—' => Class::Dash,
        _ => Class::Letter,
    }
}

/// Han, kana, Hangul and their punctuation: a letter beside which a line may end without a space.
fn takes_a_break(ch: char) -> bool {
    // The full-width money and percent signs stay with what they count.
    is_cjk(ch) && !matches!(class(ch), Class::Before | Class::After)
}

/// Whether a line may end between `before` and `after`, the letters on both sides of a place in a word.
pub(crate) fn may_break(before: char, after: char) -> bool {
    if before.is_whitespace()
        || after.is_whitespace()
        || !(takes_a_break(before) || takes_a_break(after))
    {
        return false;
    }
    // The first letter of a syllable written letter by letter stays with the rest of it.
    let hangul = |ch: char| matches!(ch, '\u{1100}'..='\u{11ff}' | '\u{a960}'..='\u{a97f}' | '\u{ac00}'..='\u{d7ff}');
    if matches!(before, '\u{1100}'..='\u{115f}' | '\u{a960}'..='\u{a97f}') && hangul(after) {
        return false;
    }
    let (left, right) = (class(before), class(after));
    if matches!(left, Class::Open | Class::Glue) {
        return false;
    }
    match right {
        Class::Glue | Class::Close | Class::Small | Class::Trailing => false,
        // A browser ends a line before a percent sign that follows a small kana or a full stop.
        Class::After => matches!(left, Class::Small | Class::Close),
        Class::Before => !matches!(left, Class::Before),
        Class::Dash => left != Class::Dash,
        // A sign of money stays with what it counts, but not with a bracket.
        Class::Letter => left != Class::Before,
        Class::Open => true,
    }
}

/// Whether a justified line grows after this letter, as it does after a space: after Han, kana and their
/// punctuation, and not after Hangul.
pub(crate) fn grows_after(ch: char) -> bool {
    is_cjk(ch)
        && !matches!(u32::from(ch),
            0x1100..=0x11FF | 0x3130..=0x318F | 0xA960..=0xA97F | 0xAC00..=0xD7FF | 0xFFA0..=0xFFDC)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Pairs of letters as all three browsers treat them in a Japanese text.
    #[test]
    fn the_places_where_a_line_may_end() {
        for pair in [
            "漢字", "かな", "한글", "漢A", "A漢", "1漢", "漢1", "한A", "A한", "。「", "」「",
            "、（", "漢（", "漢「", "A「", "」A", ")漢", "!漢", "?漢", "-漢", "/漢", "～漢",
            "〜漢", "–漢", "—漢", "漢—", "漢￥", "々漢", "ー漢", "・漢", "…漢", "漢#", "#漢",
            "漢&", "漢@", "_漢", "~漢", "漢~", "%漢", "漢😀", "😀漢", "Ａ１", "漢Ａ", "漢〇",
            "〇漢", "ﾞｱ", "っ％", "。％", "漢ᄒ", "ㄱㅏ", "한「",
        ] {
            let mut letters = pair.chars();
            let (before, after) = (letters.next().unwrap(), letters.next().unwrap());
            assert!(may_break(before, after), "{pair}");
        }
        for pair in [
            "漢。",
            "漢、",
            "漢」",
            "漢）",
            "漢)",
            "漢.",
            "漢,",
            "漢!",
            "漢?",
            "漢-",
            "漢/",
            "漢ー",
            "漢っ",
            "かっ",
            "漢ャ",
            "々々",
            "漢々",
            "漢ゝ",
            "漢・",
            "漢：",
            "漢…",
            "漢‥",
            "漢–",
            "漢〜",
            "漢％",
            "あ％",
            "한％",
            "（漢",
            "「漢",
            "(漢",
            "“漢",
            "漢“",
            "漢”",
            "”漢",
            "——",
            "……",
            "。”",
            "￥１",
            "￥1",
            "$漢",
            "　。",
            "漢　",
            "。　",
            "ab",
            "a-",
            "-a",
            "A~",
            "１%",
            "％A",
            "ᄒ한",
            "😀😀",
            "漢\u{a0}",
            "\u{a0}漢",
        ] {
            let mut letters = pair.chars();
            let (before, after) = (letters.next().unwrap(), letters.next().unwrap());
            assert!(!may_break(before, after), "{pair}");
        }
    }

    #[test]
    fn the_marks_of_chinese_begin_and_end_no_line() {
        for after in "、。，；：？！）》」』".chars() {
            assert!(!may_break('汉', after), "{after}");
        }
        for before in "（《「『".chars() {
            assert!(!may_break(before, '汉'), "{before}");
        }
        assert!(may_break('汉', '字') && may_break('繁', '體'));
        assert!(!may_break('—', '—') && !may_break('…', '…'));
    }

    #[test]
    fn a_justified_line_grows_after_japanese_letters_only() {
        for ch in ['漢', 'か', 'カ', '。', '「', '\u{3000}', 'Ａ', 'ｱ'] {
            assert!(grows_after(ch), "{ch}");
        }
        for ch in ['한', 'ㄱ', 'A', ' ', '.', '“', '—', '…'] {
            assert!(!grows_after(ch), "{ch}");
        }
    }
}
