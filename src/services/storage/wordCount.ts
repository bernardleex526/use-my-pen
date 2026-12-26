/**
 * Chinese novel word counting and TipTap / ProseMirror JSON conversion utilities.
 *
 * Word counting matches `src-tauri/crates/pen_core/src/db.rs::count_cjk_words`
 * character-for-character so live editor counts and Rust SQLite conflict snapshots
 * always agree.
 */

export interface TipTapMark {
  type: string;
  attrs?: Record<string, unknown>;
}

export interface TipTapNode {
  type: string;
  attrs?: Record<string, unknown>;
  content?: TipTapNode[];
  marks?: TipTapMark[];
  text?: string;
}

export interface TipTapDocument {
  type: 'doc';
  content: TipTapNode[];
}

/** Standard centered scene divider displayed in plain-text & TXT exports. */
export const SCENE_BREAK_TEXT = '·　·　·';

const SCENE_BREAK_PATTERN = /^(?:\*\s*\*\s*\*|·[\s\u3000]*·[\s\u3000]*·|-{3,}|—{3,})$/;
const UNICODE_ALNUM_PATTERN = /[\p{L}\p{N}]/u;

/**
 * Returns true if the Unicode code point is a CJK ideograph, Hiragana, Katakana,
 * or Hangul syllable that counts as an individual word in CJK writing metrics.
 */
function isCjkCodePoint(cp: number): boolean {
  return (
    (cp >= 0x3400 && cp <= 0x4dbf) || // CJK Unified Ideographs Extension A
    (cp >= 0x4e00 && cp <= 0x9fff) || // CJK Unified Ideographs
    (cp >= 0xf900 && cp <= 0xfaff) || // CJK Compatibility Ideographs
    (cp >= 0x20000 && cp <= 0x2a6df) || // CJK Unified Ideographs Extension B
    (cp >= 0x2a700 && cp <= 0x2b73f) || // CJK Unified Ideographs Extension C
    (cp >= 0x2b740 && cp <= 0x2b81f) || // CJK Unified Ideographs Extension D
    (cp >= 0x2b820 && cp <= 0x2ceaf) || // CJK Unified Ideographs Extension E
    (cp >= 0x2ceb0 && cp <= 0x2ebef) || // CJK Unified Ideographs Extension F
    (cp >= 0x30000 && cp <= 0x3134f) || // CJK Unified Ideographs Extension G
    (cp >= 0x3040 && cp <= 0x309f) || // Hiragana
    (cp >= 0x30a0 && cp <= 0x30ff) || // Katakana
    (cp >= 0xac00 && cp <= 0xd7af) // Hangul Syllables
  );
}

/**
 * Checks whether a single line represents a decorative scene break
 * (`***`, `* * *`, `·　·　·`, `· · ·`, `···`, `---`, `———`).
 */
export function isSceneBreakLine(line: string): boolean {
  const trimmed = line.trim();
  return trimmed.length > 0 && SCENE_BREAK_PATTERN.test(trimmed);
}

/**
 * Accurate Chinese / CJK novel word counter:
 * - Each CJK ideograph, Kana, or Hangul syllable counts as `1`.
 * - Each contiguous run of non-CJK alphanumeric characters (Latin words, numbers like `1933`)
 *   counts as `1`.
 * - Whitespace, zero-width formatting chars, punctuation (`，。！？、“”《》`), and decorative
 *   scene breaks (`***`, `·　·　·`) are excluded.
 */
export function countChineseWords(text: string): number {
  if (!text) return 0;

  let count = 0;
  let inLatinWord = false;

  for (const ch of text) {
    const cp = ch.codePointAt(0);
    if (cp === undefined) continue;

    if (isCjkCodePoint(cp)) {
      if (inLatinWord) {
        count += 1;
        inLatinWord = false;
      }
      count += 1;
    } else if (UNICODE_ALNUM_PATTERN.test(ch)) {
      inLatinWord = true;
    } else if (inLatinWord) {
      count += 1;
      inLatinWord = false;
    }
  }

  if (inLatinWord) {
    count += 1;
  }

  return count;
}

function textLinesToTipTapNodes(text: string): TipTapNode[] {
  const normalized = text.replace(/\r\n?/g, '\n');
  const lines = normalized.split('\n');
  const nodes: TipTapNode[] = [];

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    if (isSceneBreakLine(trimmed)) {
      nodes.push({ type: 'horizontalRule' });
    } else {
      nodes.push({
        type: 'paragraph',
        content: [{ type: 'text', text: trimmed }],
      });
    }
  }

  return nodes;
}

/**
 * Converts plain text paragraphs (separated by `\n` or blank lines) into a valid
 * TipTap / ProseMirror JSON document string `{ type: 'doc', content: [...] }`.
 * Scene divider lines (`***`, `·　·　·`, etc.) become `{ type: 'horizontalRule' }`.
 */
export function plainTextToTiptapJson(text: string): string {
  const nodes = textLinesToTipTapNodes(text ?? '');
  const doc: TipTapDocument = {
    type: 'doc',
    content: nodes.length > 0 ? nodes : [{ type: 'paragraph' }],
  };
  return JSON.stringify(doc);
}

/**
 * Parses a serialized TipTap JSON string into a normalized `TipTapDocument`.
 * Gracefully falls back to converting plain text if the input is not valid JSON.
 */
export function parseTiptapDoc(jsonStr: string): TipTapDocument {
  if (!jsonStr || !jsonStr.trim()) {
    return { type: 'doc', content: [{ type: 'paragraph' }] };
  }

  try {
    const parsed: unknown = JSON.parse(jsonStr);
    if (
      parsed &&
      typeof parsed === 'object' &&
      (parsed as { type?: unknown }).type === 'doc' &&
      Array.isArray((parsed as { content?: unknown }).content)
    ) {
      const content = (parsed as TipTapDocument).content;
      return {
        type: 'doc',
        content: content.length > 0 ? content : [{ type: 'paragraph' }],
      };
    }
  } catch {
    // Fall through to plain-text conversion.
  }

  return JSON.parse(plainTextToTiptapJson(jsonStr)) as TipTapDocument;
}

function extractInlineText(nodes?: TipTapNode[]): string {
  if (!Array.isArray(nodes) || nodes.length === 0) return '';

  let result = '';
  for (const node of nodes) {
    if (!node || typeof node !== 'object') continue;
    if (node.type === 'text' && typeof node.text === 'string') {
      result += node.text;
    } else if (node.type === 'hardBreak') {
      result += '\n';
    } else if (Array.isArray(node.content)) {
      result += extractInlineText(node.content);
    }
  }
  return result;
}

function collectBlockTexts(nodes: TipTapNode[], out: string[]): void {
  for (const node of nodes) {
    if (!node || typeof node !== 'object') continue;

    if (node.type === 'horizontalRule') {
      out.push(SCENE_BREAK_TEXT);
      continue;
    }

    if (node.type === 'paragraph' || node.type === 'heading' || node.type === 'codeBlock') {
      const text = extractInlineText(node.content).trim();
      if (text.length > 0) {
        out.push(text);
      }
      continue;
    }

    if (Array.isArray(node.content) && node.content.length > 0) {
      collectBlockTexts(node.content, out);
    } else if (typeof node.text === 'string' && node.text.trim().length > 0) {
      out.push(node.text.trim());
    }
  }
}

/**
 * Extracts readable plain text from a serialized TipTap / ProseMirror JSON document.
 * Paragraphs are separated by double newlines (`\n\n`) and `horizontalRule` nodes
 * render as `·　·　·`.
 */
export function tiptapJsonToPlainText(jsonStr: string): string {
  if (!jsonStr || !jsonStr.trim()) return '';

  try {
    const parsed: unknown = JSON.parse(jsonStr);
    if (
      parsed &&
      typeof parsed === 'object' &&
      (parsed as { type?: unknown }).type === 'doc' &&
      Array.isArray((parsed as { content?: unknown }).content)
    ) {
      const blocks: string[] = [];
      collectBlockTexts((parsed as TipTapDocument).content, blocks);
      return blocks.join('\n\n');
    }
  } catch {
    return jsonStr.replace(/\r\n?/g, '\n').trim();
  }

  return '';
}

function isEmptyPlaceholderDoc(doc: TipTapDocument): boolean {
  if (doc.content.length !== 1) return false;
  const only = doc.content[0];
  if (!only || only.type !== 'paragraph') return false;
  return extractInlineText(only.content).trim().length === 0;
}

/**
 * Appends one or more paragraphs (or scene breaks) to an existing serialized TipTap
 * document string and returns the updated TipTap JSON string.
 */
export function appendParagraphToTiptapJson(jsonStr: string, paragraphText: string): string {
  const doc = parseTiptapDoc(jsonStr);
  const appendedNodes = textLinesToTipTapNodes(paragraphText ?? '');

  if (appendedNodes.length === 0) {
    return JSON.stringify(doc);
  }

  const nextContent = isEmptyPlaceholderDoc(doc)
    ? appendedNodes
    : [...doc.content, ...appendedNodes];

  return JSON.stringify({
    type: 'doc',
    content: nextContent,
  } satisfies TipTapDocument);
}
