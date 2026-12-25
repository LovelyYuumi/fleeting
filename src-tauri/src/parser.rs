use regex::Regex;
use sha2::{Digest, Sha256};
use std::collections::HashSet;
use std::sync::LazyLock;

// Tiptap historically emitted unescaped brackets in image names. Stop at
// the first destination on this line, including for existing photo[1].png.
pub(crate) static IMAGE_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"!\[[^\r\n]*?\]\(([^)\s]+)(?:[ \t]+[^)\n]*)?\)").unwrap());

#[derive(Default)]
struct MarkdownLines {
    fence: Option<(u8, usize, usize)>,
}

enum Line<'a> {
    Delimiter,
    Code,
    Text(&'a str),
}

impl MarkdownLines {
    fn next<'a>(&mut self, line: &'a str) -> Line<'a> {
        let mut text = line.trim_start();
        let mut depth = 0;
        while let Some(rest) = text.strip_prefix('>') {
            depth += 1;
            text = rest.trim_start();
        }
        // A fenced example nested in a quote cannot extend past that quote.
        if self.fence.is_some_and(|(_, _, level)| depth < level) {
            self.fence = None;
        }
        if let Some(&marker @ (b'`' | b'~')) = text.as_bytes().first() {
            let len = text.bytes().take_while(|&b| b == marker).count();
            match self.fence {
                None if len >= 3 && (marker != b'`' || !text[len..].contains('`')) => {
                    self.fence = Some((marker, len, depth));
                    return Line::Delimiter;
                }
                Some((ch, size, level))
                    if marker == ch
                        && len >= size
                        && depth == level
                        && text[len..].trim().is_empty() =>
                {
                    self.fence = None;
                    return Line::Delimiter;
                }
                _ => {}
            }
        }
        if self.fence.is_some() {
            Line::Code
        } else {
            Line::Text(text)
        }
    }
}

static LINK_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\[([^\]]+)\]\(([^)]+)\)").unwrap());
static NOTE_LINK: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"\]\(\./note-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.md\)")
        .unwrap()
});

/// Byte ranges refer to the original Markdown so remapping never reflows a document.
pub fn note_links(md: &str) -> Vec<std::ops::Range<usize>> {
    let mut links = Vec::new();
    let mut lines = MarkdownLines::default();
    let mut offset = 0;
    for line in md.split_inclusive('\n') {
        if matches!(lines.next(line), Line::Text(_)) && line.contains("](./note-") {
            for caps in NOTE_LINK.captures_iter(line) {
                let range = caps.get(1).unwrap().range();
                if !INLINE_CODE_RE
                    .find_iter(line)
                    .any(|span| span.range().contains(&range.start))
                {
                    links.push(offset + range.start..offset + range.end);
                }
            }
        }
        offset += line.len();
    }
    links
}

static INLINE_CODE_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"`[^`]+`").unwrap());
static HEX_COLOR_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^[0-9a-fA-F]{3}([0-9a-fA-F]{3})?([0-9a-fA-F]{2})?$").unwrap());
static TODO_UNCHECKED_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^\s*[-*+]\s+\[\s\]\s*").unwrap());
static TODO_CHECKED_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^\s*[-*+]\s+\[[xX]\]\s*").unwrap());
static HEADING_PREFIX_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^\s{0,3}#{1,6}\s+").unwrap());
static LIST_OR_QUOTE_PREFIX_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^\s*(?:>\s*|[-*+]\s+|\d+\.\s+)").unwrap());
static INLINE_MD_SYMBOLS_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(\*\*|__|~~|\*|_|`)").unwrap());

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedMarkdown {
    pub title: String,
    pub plain_text: String,
    pub excerpt: String,
    pub tags: Vec<String>,
    pub todo_total: i64,
    pub todo_done: i64,
    pub word_count: i64,
    pub has_image: bool,
    pub attachment_filenames: Vec<String>,
}

pub fn compute_content_hash(content: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(content.as_bytes());
    let result = hasher.finalize();
    result.iter().map(|b| format!("{:02x}", b)).collect()
}

pub fn is_cjk(c: char) -> bool {
    matches!(
        c,
        '\u{3400}'..='\u{4DBF}'
            | '\u{4E00}'..='\u{9FFF}'
            | '\u{F900}'..='\u{FAFF}'
            | '\u{3040}'..='\u{30FF}'
            | '\u{AC00}'..='\u{D7AF}'
    )
}

fn is_valid_tag_char(c: char) -> bool {
    c.is_alphanumeric() || is_cjk(c) || matches!(c, '_' | '-' | '/')
}

fn is_tag_boundary(prev: Option<char>) -> bool {
    match prev {
        None => true,
        Some(c) => {
            c.is_whitespace()
                || matches!(
                    c,
                    '(' | '[' | '{' | '（' | '【' | ',' | '，' | '、' | ';' | '；'
                )
        }
    }
}

fn normalize_tag(raw: &str) -> Option<String> {
    let trimmed = raw.trim_matches('/');
    if trimmed.is_empty() {
        return None;
    }
    // Collapse consecutive slashes
    let parts: Vec<&str> = trimmed
        .split('/')
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .collect();
    if parts.is_empty() {
        return None;
    }
    let joined = parts.join("/");
    // Exclude pure numeric tags like #123 and hex colors like #FAF8F5
    if joined.chars().all(|c| c.is_ascii_digit()) {
        return None;
    }
    if !joined.contains('/') && HEX_COLOR_RE.is_match(&joined) {
        return None;
    }
    if joined.chars().count() > 64 {
        return None;
    }
    Some(joined)
}

fn extract_tags_from_line(line: &str, seen: &mut HashSet<String>, out: &mut Vec<String>) {
    // Strip inline code spans so `#notatag` is ignored
    let cleaned = INLINE_CODE_RE.replace_all(line, " ");
    let chars: Vec<char> = cleaned.chars().collect();
    let len = chars.len();
    let mut i = 0;

    while i < len {
        if chars[i] == '#' {
            let prev = if i > 0 { Some(chars[i - 1]) } else { None };
            let next = chars.get(i + 1).copied();
            // Heading like `# Title` or `## Title` has whitespace or `#` after `#`
            if is_tag_boundary(prev) && next.is_some_and(|c| is_valid_tag_char(c) && c != '/') {
                let start = i + 1;
                let mut end = start;
                while end < len && is_valid_tag_char(chars[end]) {
                    end += 1;
                }
                let raw: String = chars[start..end].iter().collect();
                if let Some(tag) = normalize_tag(&raw) {
                    if seen.insert(tag.clone()) {
                        out.push(tag);
                    }
                }
                i = end;
                continue;
            }
        }
        i += 1;
    }
}

fn strip_markdown_line(line: &str) -> String {
    let mut s = line.trim().to_string();
    if s.is_empty() {
        return s;
    }
    if s.starts_with('|') && s.ends_with('|') && s.matches('|').count() >= 2 {
        if s.chars().all(|c| matches!(c, '|' | ' ' | ':' | '-')) {
            return String::new();
        }
        s = s
            .split('|')
            .map(str::trim)
            .filter(|cell| !cell.is_empty())
            .collect::<Vec<_>>()
            .join(" · ");
    }
    s = HEADING_PREFIX_RE.replace(&s, "").to_string();
    s = TODO_UNCHECKED_RE.replace(&s, "").to_string();
    s = TODO_CHECKED_RE.replace(&s, "").to_string();
    s = LIST_OR_QUOTE_PREFIX_RE.replace(&s, "").to_string();
    s = IMAGE_RE.replace_all(&s, "").to_string();
    s = LINK_RE.replace_all(&s, "$1").to_string();
    s = INLINE_MD_SYMBOLS_RE.replace_all(&s, "").to_string();
    s.trim().to_string()
}

fn truncate_chars(s: &str, max_chars: usize) -> String {
    let mut chars = s.chars();
    let collected: String = chars.by_ref().take(max_chars).collect();
    if chars.next().is_some() {
        format!("{}…", collected.trim_end())
    } else {
        collected
    }
}

pub fn count_words(text: &str) -> i64 {
    let mut count: i64 = 0;
    let mut in_latin_word = false;
    for c in text.chars() {
        if is_cjk(c) {
            if in_latin_word {
                count += 1;
                in_latin_word = false;
            }
            count += 1;
        } else if c.is_alphanumeric() || c == '\'' || c == '-' {
            in_latin_word = true;
        } else if in_latin_word {
            count += 1;
            in_latin_word = false;
        }
    }
    if in_latin_word {
        count += 1;
    }
    count
}

pub fn parse_markdown(md: &str) -> ParsedMarkdown {
    parse_with_tasks(md, |_| {})
}

pub fn open_tasks(md: &str) -> Vec<String> {
    let mut tasks = Vec::new();
    parse_with_tasks(md, |line| tasks.push(strip_markdown_line(line)));
    tasks
}

/// Checks off the `ordinal`-th open task (`- [ ]`) outside fenced code blocks,
/// preserving line endings, indentation, quote prefixes, and verifying total open count.
pub fn toggle_open_task_at(md: &str, ordinal: usize, expected_open_count: usize) -> Option<String> {
    let mut lines = MarkdownLines::default();
    let mut open_positions: Vec<usize> = Vec::new();
    let mut offset = 0;

    for line in md.split_inclusive('\n') {
        let trimmed = match lines.next(line) {
            Line::Text(text) => text,
            _ => {
                offset += line.len();
                continue;
            }
        };
        if let Some(m) = TODO_UNCHECKED_RE.find(trimmed) {
            if let Some(bracket) = m.as_str().find('[') {
                let trim_offset = line.len() - trimmed.len();
                let ws_pos = offset + trim_offset + bracket + 1;
                if md[ws_pos..].chars().next().is_some_and(char::is_whitespace) {
                    open_positions.push(ws_pos);
                }
            }
        }
        offset += line.len();
    }

    if open_positions.len() != expected_open_count || ordinal >= open_positions.len() {
        return None;
    }

    let target = open_positions[ordinal];
    let ch = md[target..].chars().next()?;
    let mut out = String::with_capacity(md.len());
    out.push_str(&md[..target]);
    out.push('x');
    out.push_str(&md[target + ch.len_utf8()..]);
    Some(out)
}

fn parse_with_tasks(md: &str, mut on_task: impl FnMut(&str)) -> ParsedMarkdown {
    let mut lines = MarkdownLines::default();
    let mut tags = Vec::new();
    let mut seen_tags = HashSet::new();
    let mut todo_total: i64 = 0;
    let mut todo_done: i64 = 0;
    let mut plain_lines: Vec<String> = Vec::new();
    let mut has_image = false;
    let mut attachment_filenames = Vec::new();
    let mut seen_attachments = HashSet::new();

    for caps in IMAGE_RE.captures_iter(md) {
        has_image = true;
        if let Some(m) = caps.get(1) {
            let url = m.as_str();
            if let Some(filename) = url.strip_prefix("fleeting-asset://") {
                let clean = filename
                    .trim_start_matches("localhost/")
                    .trim_start_matches('/');
                if !clean.is_empty()
                    && !clean.contains('/')
                    && !clean.contains("..")
                    && seen_attachments.insert(clean.to_string())
                {
                    attachment_filenames.push(clean.to_string());
                }
            }
        }
    }

    for line in md.lines() {
        let trimmed = match lines.next(line) {
            Line::Delimiter => continue,
            Line::Code => {
                if !line.trim().is_empty() {
                    plain_lines.push(line.trim().to_string());
                }
                continue;
            }
            Line::Text(text) => text,
        };
        if TODO_UNCHECKED_RE.is_match(trimmed) {
            on_task(trimmed);
            todo_total += 1;
        } else if TODO_CHECKED_RE.is_match(trimmed) {
            todo_total += 1;
            todo_done += 1;
        }

        extract_tags_from_line(line, &mut seen_tags, &mut tags);

        // Skip pure horizontal rules
        if trimmed == "---" || trimmed == "***" || trimmed == "___" {
            continue;
        }

        let stripped = strip_markdown_line(trimmed);
        if !stripped.is_empty() {
            plain_lines.push(stripped);
        }
    }

    let title = if let Some(first) = plain_lines.first() {
        truncate_chars(first, 80)
    } else if has_image {
        "Image Note".to_string()
    } else {
        String::new()
    };

    let plain_text = plain_lines.join("\n");
    let excerpt = if plain_lines.len() > 1 {
        truncate_chars(&plain_lines[1..].join(" "), 160)
    } else if !plain_text.is_empty() {
        truncate_chars(&plain_text, 160)
    } else {
        String::new()
    };

    let word_count = count_words(&plain_text);

    ParsedMarkdown {
        title,
        plain_text,
        excerpt,
        tags,
        todo_total,
        todo_done,
        word_count,
        has_image,
        attachment_filenames,
    }
}

/// Inserts spaces around CJK characters so SQLite FTS5 unicode61 indexes every CJK glyph
/// while keeping Latin/numeric words intact for prefix matching.
pub fn tokenize_for_fts(text: &str) -> String {
    let mut out = String::with_capacity(text.len() * 2);
    let mut prev_space = true;

    for ch in text.chars() {
        if is_cjk(ch) {
            if !prev_space {
                out.push(' ');
            }
            out.push(ch);
            out.push(' ');
            prev_space = true;
        } else if ch.is_alphanumeric() || ch == '_' {
            for lc in ch.to_lowercase() {
                out.push(lc);
            }
            prev_space = false;
        } else if !prev_space {
            out.push(' ');
            prev_space = true;
        }
    }

    out.trim().to_string()
}

/// Converts raw user input into a safe SQLite FTS5 MATCH expression.
/// - CJK sequences become exact adjacent phrase matches: "笔 记"
/// - Latin/digit terms become prefix matches: "tauri"*
pub fn build_fts_query(raw: &str) -> Option<String> {
    let mut clauses: Vec<String> = Vec::new();

    for raw_part in raw.split_whitespace() {
        let part = raw_part.trim_start_matches('#');
        let tokenized = tokenize_for_fts(part);
        if tokenized.is_empty() {
            continue;
        }
        let has_cjk = part.chars().any(is_cjk);
        let sub_tokens: Vec<&str> = tokenized.split_whitespace().collect();
        if sub_tokens.is_empty() {
            continue;
        }
        if has_cjk {
            // Exact adjacent phrase match for CJK segments
            clauses.push(format!("\"{}\"", sub_tokens.join(" ")));
        } else if sub_tokens.len() == 1 {
            clauses.push(format!("\"{}\"*", sub_tokens[0]));
        } else {
            clauses.push(format!("\"{}\"", sub_tokens.join(" ")));
        }
    }

    if clauses.is_empty() {
        None
    } else {
        Some(clauses.join(" AND "))
    }
}

/// Safely renames `#old_tag` (and `#old_tag/...` nested descendants) in Markdown outside fenced code blocks.
pub fn rename_tag_in_markdown(md: &str, old_tag: &str, new_tag: &str) -> String {
    let old_clean = old_tag.trim_matches('/');
    let new_clean = new_tag.trim_matches('/');
    if old_clean.is_empty() || new_clean.is_empty() || old_clean == new_clean {
        return md.to_string();
    }

    let mut result_lines = Vec::new();
    let mut lines = MarkdownLines::default();

    for line in md.split('\n') {
        if !matches!(lines.next(line), Line::Text(_)) {
            result_lines.push(line.to_string());
            continue;
        }

        let chars: Vec<char> = line.chars().collect();
        let len = chars.len();
        let mut out = String::with_capacity(line.len());
        let mut i = 0;
        let mut in_inline_code = false;

        while i < len {
            if chars[i] == '`' {
                in_inline_code = !in_inline_code;
                out.push('`');
                i += 1;
                continue;
            }
            if !in_inline_code && chars[i] == '#' {
                let prev = if i > 0 { Some(chars[i - 1]) } else { None };
                let next = chars.get(i + 1).copied();
                if is_tag_boundary(prev) && next.is_some_and(|c| is_valid_tag_char(c) && c != '/') {
                    let start = i + 1;
                    let mut end = start;
                    while end < len && is_valid_tag_char(chars[end]) {
                        end += 1;
                    }
                    let raw: String = chars[start..end].iter().collect();
                    let trimmed_raw = raw.trim_matches('/');
                    if trimmed_raw == old_clean {
                        out.push('#');
                        out.push_str(new_clean);
                        i = end;
                        continue;
                    } else if let Some(rest) = trimmed_raw.strip_prefix(&format!("{}/", old_clean))
                    {
                        out.push('#');
                        out.push_str(new_clean);
                        out.push('/');
                        out.push_str(rest);
                        i = end;
                        continue;
                    }
                }
            }
            out.push(chars[i]);
            i += 1;
        }
        result_lines.push(out);
    }

    result_lines.join("\n")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn quoted_tasks_and_long_fences_have_consistent_metadata() {
        let md = "> **决定**\n>\n> - [ ] first\n> - [x] done\n>\n> ~~~~md\n> ~~~\n> - [ ] fake #work\n> [link](./note-00000000-1111-2222-3333-444444444444.md)\n> ~~~~\n\n- [ ] second";
        let parsed = parse_markdown(md);
        assert_eq!((parsed.todo_total, parsed.todo_done), (3, 1));
        assert_eq!(open_tasks(md), ["first", "second"]);
        assert!(parsed.tags.is_empty());
        assert_eq!(rename_tag_in_markdown(md, "work", "wrong"), md);
        assert!(note_links(md).is_empty());
    }

    #[test]
    fn markdown_table_headers_and_rows_have_readable_excerpts() {
        let parsed = parse_markdown("| 名称 | 数量 |\n| :--- | ---: |\n| 牛奶 | 3 |");
        assert_eq!(parsed.title, "名称 · 数量");
        assert!(parsed.excerpt.contains("牛奶 · 3"));
        assert!(!parsed.excerpt.contains("---"));
    }

    #[test]
    fn parses_title_tags_todos_and_ignores_code_blocks() {
        let md = r#"# 闪念架构设计

记录一个关于 #产品/架构 和 #灵感 的想法。
排除颜色 #FAF8F5 和数字 #42 以及链接 https://example.com/doc#anchor 与 `#代码内标签`。

- [x] 完成数据库设计
- [ ] 完成编辑器联动

```rust
// #not_a_tag
// - [ ] not a todo
let x = 1;
```

![截图](fleeting-asset://abc1234567890def.png)
"#;
        let parsed = parse_markdown(md);
        assert_eq!(parsed.title, "闪念架构设计");
        assert_eq!(parsed.tags, vec!["产品/架构", "灵感"]);
        assert_eq!(parsed.todo_total, 2);
        assert_eq!(parsed.todo_done, 1);
        assert!(parsed.has_image);
        assert_eq!(parsed.attachment_filenames, vec!["abc1234567890def.png"]);
        assert!(parsed.word_count > 10);
    }

    #[test]
    fn tokenizes_cjk_and_english_for_fts() {
        assert_eq!(tokenize_for_fts("闪念笔记 Tauri2"), "闪 念 笔 记 tauri2");
        assert_eq!(
            build_fts_query("笔记 tauri"),
            Some("\"笔 记\" AND \"tauri\"*".to_string())
        );
        assert_eq!(build_fts_query("墨"), Some("\"墨\"".to_string()));
        assert_eq!(build_fts_query("   "), None);
    }

    #[test]
    fn renames_nested_tags_safely() {
        assert_eq!(
            rename_tag_in_markdown("#work\r\n\r\n#work/a\n", "work", "team"),
            "#team\r\n\r\n#team/a\n"
        );
        let md = "想法 #工作 和 #工作/架构 还有 `#工作`。\n```\n#工作\n```\n";
        let renamed = rename_tag_in_markdown(md, "工作", "事业");
        assert!(renamed.contains("#事业 和 #事业/架构"));
        assert!(renamed.contains("`#工作`"));
        assert!(renamed.contains("```\n#工作\n```"));
    }

    #[test]
    fn toggles_open_task_with_quote_code_and_crlf_safety() {
        let md = "> **决定**\r\n>\r\n> - [ ] first\r\n> - [x] done\r\n\r\n```md\r\n- [ ] fake\r\n```\r\n- [ ] second\r\n";
        assert!(toggle_open_task_at(md, 0, 1).is_none());
        assert!(toggle_open_task_at(md, 2, 2).is_none());
        let first_done = toggle_open_task_at(md, 0, 2).unwrap();
        assert!(first_done.contains("> - [x] first\r\n"));
        assert!(first_done.contains("```md\r\n- [ ] fake\r\n```"));
        assert!(first_done.contains("- [ ] second\r\n"));
        assert_eq!(open_tasks(&first_done), ["second"]);
        let second_done = toggle_open_task_at(&first_done, 0, 1).unwrap();
        assert!(open_tasks(&second_done).is_empty());
    }
}
