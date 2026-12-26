//! Proper-noun glossary extraction from book reference notes (`notes`) for silent
//! voice ASR vocabulary injection (e.g. `gemini-transcribe-1` `custom_vocabulary`
//! or OpenAI transcription prompt hints).

use std::collections::HashSet;

use rusqlite::Connection;
use serde::{Deserialize, Serialize};

use crate::db::{list_notes, DbError, NoteRecord};

/// Maximum custom vocabulary terms supported by `gemini-transcribe-1`.
pub const DEFAULT_MAX_GLOSSARY_TERMS: usize = 1000;

const MIN_TERM_CHARS: usize = 2;
const MAX_TERM_CHARS: usize = 32;
const MAX_BRACKET_TERM_CHARS: usize = 18;

fn default_true() -> bool {
    true
}

/// Lightweight note payload accepted by [`extract_glossary_terms`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GlossaryNoteInput {
    pub category: String,
    pub title: String,
    #[serde(default)]
    pub body: String,
    #[serde(default = "default_true")]
    pub include_in_glossary: bool,
    #[serde(default)]
    pub deleted_at: Option<i64>,
}

impl From<&NoteRecord> for GlossaryNoteInput {
    fn from(note: &NoteRecord) -> Self {
        Self {
            category: note.category.clone(),
            title: note.title.clone(),
            body: note.body.clone(),
            include_in_glossary: note.include_in_glossary,
            deleted_at: note.deleted_at,
        }
    }
}

fn category_priority(category: &str) -> u8 {
    match category {
        "character" => 0,
        "world" => 1,
        "research" => 2,
        _ => 3,
    }
}

fn strip_alias_prefix(raw: &str) -> &str {
    let trimmed = raw.trim();
    const PREFIXES: &[&str] = &[
        "别名：",
        "别名:",
        "又称：",
        "又称:",
        "原名：",
        "原名:",
        "简称：",
        "简称:",
        "外号：",
        "外号:",
        "称呼：",
        "称呼:",
        "英文名：",
        "英文名:",
        "aka ",
        "AKA ",
        "字：",
        "字:",
        "号：",
        "号:",
    ];
    for prefix in PREFIXES {
        if let Some(rest) = trimmed.strip_prefix(prefix) {
            return rest.trim();
        }
    }
    // Handle classical Chinese courtesy/art name like "字清秋" or "号砚斋" when concise.
    if (trimmed.starts_with('字') || trimmed.starts_with('号')) && trimmed.chars().count() >= 3 {
        let mut chars = trimmed.chars();
        chars.next();
        let rest = chars.as_str().trim();
        if rest.chars().count() <= 4 {
            return rest;
        }
    }
    trimmed
}

fn normalize_term(raw: &str, max_chars: usize) -> Option<String> {
    let stripped = strip_alias_prefix(raw)
        .trim_matches(|c: char| {
            c.is_whitespace()
                || matches!(
                    c,
                    '《' | '》'
                        | '「'
                        | '」'
                        | '『'
                        | '』'
                        | '【'
                        | '】'
                        | '（'
                        | '）'
                        | '('
                        | ')'
                        | '"'
                        | '\''
                        | '“'
                        | '”'
                        | '‘'
                        | '’'
                        | '·'
                        | '•'
                        | '-'
                        | '—'
                        | ':'
                        | '：'
                        | ','
                        | '，'
                        | '、'
                        | ';'
                        | '；'
                        | '.'
                        | '。'
                )
        })
        .trim();

    let char_count = stripped.chars().count();
    if char_count < MIN_TERM_CHARS || char_count > max_chars {
        return None;
    }

    // Reject multi-line fragments, sentence prose, or purely numeric tokens.
    if stripped.chars().any(|c| {
        matches!(c, '\n' | '\r' | '。' | '！' | '？' | '!' | '?')
    }) {
        return None;
    }
    if stripped.chars().all(|c| c.is_ascii_digit() || c.is_whitespace()) {
        return None;
    }

    Some(stripped.to_string())
}

fn split_delimiters(text: &str) -> impl Iterator<Item = &str> {
    text.split(|c: char| matches!(c, '/' | '、' | '|' | '｜' | ',' | '，' | ';' | '；'))
}

fn extract_from_title(title: &str) -> Vec<String> {
    let mut candidates = Vec::new();
    let mut outside = String::new();
    let mut inside = String::new();
    let mut depth = 0usize;

    for ch in title.chars() {
        match ch {
            '(' | '（' => {
                if depth == 0 && !outside.trim().is_empty() {
                    for part in split_delimiters(&outside) {
                        if let Some(term) = normalize_term(part, MAX_TERM_CHARS) {
                            candidates.push(term);
                        }
                    }
                    outside.clear();
                }
                depth += 1;
            }
            ')' | '）' if depth > 0 => {
                depth -= 1;
                if depth == 0 {
                    for part in split_delimiters(&inside) {
                        if let Some(term) = normalize_term(part, MAX_TERM_CHARS) {
                            candidates.push(term);
                        }
                    }
                    inside.clear();
                }
            }
            _ => {
                if depth > 0 {
                    inside.push(ch);
                } else {
                    outside.push(ch);
                }
            }
        }
    }

    if !outside.trim().is_empty() {
        for part in split_delimiters(&outside) {
            if let Some(term) = normalize_term(part, MAX_TERM_CHARS) {
                candidates.push(term);
            }
        }
    }
    if !inside.trim().is_empty() {
        for part in split_delimiters(&inside) {
            if let Some(term) = normalize_term(part, MAX_TERM_CHARS) {
                candidates.push(term);
            }
        }
    }

    candidates
}

fn extract_bracketed_terms(body: &str, open: char, close: char) -> Vec<String> {
    let mut results = Vec::new();
    let mut rest = body;
    while let Some(start_idx) = rest.find(open) {
        let after_open = &rest[start_idx + open.len_utf8()..];
        let Some(end_idx) = after_open.find(close) else {
            break;
        };
        let inner = &after_open[..end_idx];
        if let Some(term) = normalize_term(inner, MAX_BRACKET_TERM_CHARS) {
            results.push(term);
        }
        rest = &after_open[end_idx + close.len_utf8()..];
    }
    results
}

fn extract_from_body(body: &str) -> Vec<String> {
    let mut candidates = Vec::new();

    const LINE_HEADERS: &[&str] = &[
        "别名",
        "又称",
        "原名",
        "称呼",
        "外号",
        "简称",
        "关键词",
        "术语",
        "专有名词",
        "人名",
        "地名",
        "alias",
        "aliases",
        "keywords",
        "terms",
    ];

    for line in body.lines() {
        let trimmed = line.trim().trim_start_matches(['-', '*', '•', '·', ' ']);
        let sep_idx = trimmed.find('：').or_else(|| trimmed.find(':'));
        if let Some(idx) = sep_idx {
            let header = trimmed[..idx].trim().to_ascii_lowercase();
            if LINE_HEADERS.iter().any(|h| *h == header) {
                let sep_len = if trimmed[idx..].starts_with('：') {
                    '：'.len_utf8()
                } else {
                    1
                };
                let value = &trimmed[idx + sep_len..];
                for part in split_delimiters(value) {
                    if let Some(term) = normalize_term(part, MAX_TERM_CHARS) {
                        candidates.push(term);
                    }
                }
            }
        }
    }

    for (open, close) in [('《', '》'), ('「', '」'), ('『', '』'), ('【', '】')] {
        candidates.extend(extract_bracketed_terms(body, open, close));
    }

    candidates
}

/// Extracts deduplicated proper-noun glossary hints from reference notes.
///
/// - Prioritizes `character` -> `world` -> `research` notes.
/// - Skips soft-deleted notes (`deleted_at.is_some()`) and notes with `include_in_glossary == false`.
/// - Deduplicates case-insensitively while preserving first-seen casing and stable order.
/// - Enforces `max_terms` cap (use [`DEFAULT_MAX_GLOSSARY_TERMS`] for `gemini-transcribe-1`).
pub fn extract_glossary_terms(notes: &[GlossaryNoteInput], max_terms: usize) -> Vec<String> {
    if max_terms == 0 {
        return Vec::new();
    }

    let mut ordered: Vec<&GlossaryNoteInput> = notes
        .iter()
        .filter(|n| n.deleted_at.is_none() && n.include_in_glossary)
        .collect();
    ordered.sort_by_key(|n| category_priority(&n.category));

    let mut seen: HashSet<String> = HashSet::new();
    let mut terms: Vec<String> = Vec::new();

    for note in ordered {
        let mut extracted = extract_from_title(&note.title);
        extracted.extend(extract_from_body(&note.body));

        for term in extracted {
            let dedup_key = term.to_lowercase();
            if seen.insert(dedup_key) {
                terms.push(term);
                if terms.len() >= max_terms {
                    return terms;
                }
            }
        }
    }

    terms
}

/// Convenience helper that reads active reference notes for `book_id` directly from SQLite
/// and returns deduplicated ASR glossary terms.
pub fn extract_glossary_from_db(
    conn: &Connection,
    book_id: &str,
    max_terms: usize,
) -> Result<Vec<String>, DbError> {
    let notes = list_notes(conn, book_id)?;
    let inputs: Vec<GlossaryNoteInput> = notes.iter().map(GlossaryNoteInput::from).collect();
    Ok(extract_glossary_terms(&inputs, max_terms))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::{open_memory, upsert_book, upsert_note, BookRecord, NoteRecord};

    fn make_note(category: &str, title: &str, body: &str) -> GlossaryNoteInput {
        GlossaryNoteInput {
            category: category.to_string(),
            title: title.to_string(),
            body: body.to_string(),
            include_in_glossary: true,
            deleted_at: None,
        }
    }

    #[test]
    fn extracts_and_deduplicates_proper_nouns_across_titles_aliases_and_brackets() {
        let notes = vec![
            make_note(
                "research",
                "法租界巡捕房 / 霞飞路总巡捕房",
                "据《申报》1937年记载，常与「工部局」交涉。别名：霞飞路总巡捕房",
            ),
            make_note(
                "character",
                "沈砚（字清秋）",
                "前档案员。\n别名：沈三爷、清秋\n常驻「礼查饭店」查案。",
            ),
            make_note(
                "world",
                "礼查饭店 (Astor House)",
                "关键词：astor house、法租界巡捕房、外白渡桥",
            ),
        ];

        let terms = extract_glossary_terms(&notes, DEFAULT_MAX_GLOSSARY_TERMS);

        // Character notes come first, then world, then research, all deduplicated!
        assert_eq!(
            terms,
            vec![
                "沈砚",
                "清秋",
                "沈三爷",
                "礼查饭店",
                "Astor House",
                "法租界巡捕房",
                "外白渡桥",
                "霞飞路总巡捕房",
                "申报",
                "工部局",
            ]
        );
    }

    #[test]
    fn filters_deleted_excluded_numeric_and_overlong_entries() {
        let mut deleted = make_note("character", "已删角色", "");
        deleted.deleted_at = Some(1_700_000_000_000);

        let mut excluded = make_note("world", "不入词表", "");
        excluded.include_in_glossary = false;

        let noisy = make_note(
            "research",
            "1937",
            "「这是一句非常非常长的普通旁白句子，不应该进入语音识别专有名词词表。」\n术语：A、静安寺",
        );

        let terms = extract_glossary_terms(&[deleted, excluded, noisy], DEFAULT_MAX_GLOSSARY_TERMS);
        assert_eq!(terms, vec!["静安寺"]);
    }

    #[test]
    fn enforces_max_terms_cap_by_category_priority() {
        let notes = vec![
            make_note("research", "史料考据条目", ""),
            make_note("character", "沈砚", ""),
            make_note("world", "霞飞路", ""),
        ];

        let top_two = extract_glossary_terms(&notes, 2);
        assert_eq!(top_two, vec!["沈砚", "霞飞路"]);
    }

    #[test]
    fn extracts_glossary_directly_from_sqlite() {
        let conn = open_memory().unwrap();
        upsert_book(
            &conn,
            &BookRecord {
                id: "b1".to_string(),
                title: "测试书目".to_string(),
                subtitle: String::new(),
                master_outline: String::new(),
                master_beats_json: "[]".to_string(),
                status: "active".to_string(),
                created_at: 1,
                updated_at: 1,
                deleted_at: None,
            },
        )
        .unwrap();

        upsert_note(
            &conn,
            &NoteRecord {
                id: "n1".to_string(),
                book_id: "b1".to_string(),
                category: "character".to_string(),
                title: "林曼卿".to_string(),
                body: "别名：曼卿、林小姐".to_string(),
                source_url: None,
                source_label: None,
                include_in_glossary: true,
                include_in_context: true,
                created_at: 1,
                updated_at: 1,
                deleted_at: None,
            },
        )
        .unwrap();

        let terms = extract_glossary_from_db(&conn, "b1", DEFAULT_MAX_GLOSSARY_TERMS).unwrap();
        assert_eq!(terms, vec!["林曼卿", "曼卿", "林小姐"]);
    }
}
