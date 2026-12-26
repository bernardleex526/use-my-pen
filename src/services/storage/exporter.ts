/**
 * Manuscript document exporters (TXT, Markdown, and formatted CJK DOCX).
 *
 * - TXT: automatically applies standard Chinese two-character full-width indent (`\u3000\u3000`)
 *   to every prose paragraph while keeping scene breaks centered/unindented.
 * - Markdown: preserves TipTap inline bold/italic emphasis and converts scene breaks to `---`.
 * - DOCX: builds a valid OOXML `.docx` archive using `docx` with Songti/CJK font,
 *   2-character first-line indent (`firstLine: 480` twips), and generous `360` line spacing.
 * - Runtime save: uses Tauri native Save Dialog + FS plugin in Tauri runtime, with clean
 *   browser download fallback in web/dev preview.
 */

import { AlignmentType, Document, HeadingLevel, Packer, Paragraph, TextRun } from 'docx';
import type { Chapter, ExportFormat } from '@/types/domain';
import {
  isSceneBreakLine,
  parseTiptapDoc,
  SCENE_BREAK_TEXT,
  type TipTapDocument,
  type TipTapNode,
} from './wordCount';

const FULL_WIDTH_INDENT = '\u3000\u3000';

const CJK_SONGTI_FONT = {
  name: 'Songti SC',
  eastAsia: 'Songti SC',
  ascii: 'Songti SC',
  hAnsi: 'Songti SC',
};

interface InlineSegment {
  text: string;
  bold: boolean;
  italic: boolean;
}

type ExportBlock =
  | { kind: 'break' }
  | { kind: 'paragraph'; segments: InlineSegment[]; plain: string };

function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && Boolean(window.__TAURI_INTERNALS__);
}

function collectInlineSegments(nodes: TipTapNode[] | undefined, out: InlineSegment[]): void {
  if (!Array.isArray(nodes)) return;

  for (const node of nodes) {
    if (!node || typeof node !== 'object') continue;
    if (node.type === 'text' && typeof node.text === 'string') {
      const marks = Array.isArray(node.marks) ? node.marks : [];
      const bold = marks.some((m) => m.type === 'bold');
      const italic = marks.some((m) => m.type === 'italic');
      out.push({ text: node.text, bold, italic });
    } else if (node.type === 'hardBreak') {
      out.push({ text: '\n', bold: false, italic: false });
    } else if (Array.isArray(node.content)) {
      collectInlineSegments(node.content, out);
    }
  }
}

function trimSegments(segments: InlineSegment[]): InlineSegment[] {
  const result = segments.map((s) => ({ ...s }));

  while (result.length > 0) {
    const first = result[0];
    const trimmed = first.text.replace(/^[\s\u3000]+/, '');
    if (trimmed.length === 0) {
      result.shift();
    } else {
      first.text = trimmed;
      break;
    }
  }

  while (result.length > 0) {
    const last = result[result.length - 1];
    const trimmed = last.text.replace(/[\s\u3000]+$/, '');
    if (trimmed.length === 0) {
      result.pop();
    } else {
      last.text = trimmed;
      break;
    }
  }

  return result;
}

function extractBlocksFromNodes(nodes: TipTapNode[], out: ExportBlock[]): void {
  for (const node of nodes) {
    if (!node || typeof node !== 'object') continue;

    if (node.type === 'horizontalRule') {
      out.push({ kind: 'break' });
      continue;
    }

    if (node.type === 'paragraph' || node.type === 'heading' || node.type === 'codeBlock') {
      const rawSegments: InlineSegment[] = [];
      collectInlineSegments(node.content, rawSegments);
      const segments = trimSegments(rawSegments);
      const plain = segments.map((s) => s.text).join('').trim();
      if (!plain) continue;

      if (isSceneBreakLine(plain)) {
        out.push({ kind: 'break' });
      } else {
        out.push({ kind: 'paragraph', segments, plain });
      }
      continue;
    }

    if (Array.isArray(node.content)) {
      extractBlocksFromNodes(node.content, out);
    }
  }
}

function extractChapterBlocks(chapter: Chapter): ExportBlock[] {
  let doc: TipTapDocument;
  if (chapter.contentJson && chapter.contentJson.trim()) {
    doc = parseTiptapDoc(chapter.contentJson);
  } else {
    doc = parseTiptapDoc(chapter.contentPlain || '');
  }

  const blocks: ExportBlock[] = [];
  extractBlocksFromNodes(doc.content, blocks);

  if (blocks.length === 0 && chapter.contentPlain.trim()) {
    const fallbackDoc = parseTiptapDoc(chapter.contentPlain);
    extractBlocksFromNodes(fallbackDoc.content, blocks);
  }

  return blocks;
}

/**
 * Builds a clean `.txt` filename-safe string for a chapter export.
 */
export function sanitizeExportFilename(title: string, format: ExportFormat): string {
  const cleaned = (title || '')
    .trim()
    .replace(/[\\/:*?"<>|]/g, '')
    .replace(/\s+/g, ' ');
  const base = cleaned || '未命名章节';
  return `${base}.${format}`;
}

/**
 * Builds formatted Chinese novel plain text with automatic `\u3000\u3000`
 * two-character full-width first-line indentation on every prose paragraph.
 */
export function buildTxtContent(chapter: Chapter): string {
  const blocks = extractChapterBlocks(chapter);
  const lines: string[] = [];

  if (chapter.title.trim()) {
    lines.push(chapter.title.trim());
  }

  for (const block of blocks) {
    if (block.kind === 'break') {
      lines.push(SCENE_BREAK_TEXT);
    } else {
      const normalizedParagraph = block.plain.replace(/^[\s\u3000]+/, '');
      lines.push(`${FULL_WIDTH_INDENT}${normalizedParagraph}`);
    }
  }

  return `${lines.join('\n\n')}\n`;
}

function formatMarkdownSegment(seg: InlineSegment): string {
  if (!seg.text) return '';
  if (seg.bold && seg.italic) return `***${seg.text}***`;
  if (seg.bold) return `**${seg.text}**`;
  if (seg.italic) return `*${seg.text}*`;
  return seg.text;
}

/**
 * Builds clean Markdown content preserving chapter heading, scene dividers (`---`),
 * and TipTap inline bold/italic emphasis.
 */
export function buildMarkdownContent(chapter: Chapter): string {
  const blocks = extractChapterBlocks(chapter);
  const parts: string[] = [];

  if (chapter.title.trim()) {
    parts.push(`# ${chapter.title.trim()}`);
  }
  if (chapter.volumeLabel?.trim()) {
    parts.push(`> ${chapter.volumeLabel.trim()}`);
  }

  for (const block of blocks) {
    if (block.kind === 'break') {
      parts.push('---');
    } else {
      parts.push(block.segments.map(formatMarkdownSegment).join(''));
    }
  }

  return `${parts.join('\n\n')}\n`;
}

/**
 * Builds a standards-compliant `.docx` `Blob` with Chinese Songti typography,
 * `firstLine: 480` twips (2-character indent), and generous `360` line spacing.
 */
export async function buildDocxBlob(chapter: Chapter): Promise<Blob> {
  const blocks = extractChapterBlocks(chapter);
  const children: Paragraph[] = [];

  if (chapter.volumeLabel?.trim()) {
    children.push(
      new Paragraph({
        spacing: { after: 80 },
        children: [
          new TextRun({
            text: chapter.volumeLabel.trim(),
            font: CJK_SONGTI_FONT,
            size: 20,
            color: '7A7368',
          }),
        ],
      }),
    );
  }

  if (chapter.title.trim()) {
    children.push(
      new Paragraph({
        heading: HeadingLevel.HEADING_1,
        spacing: { after: 280 },
        children: [
          new TextRun({
            text: chapter.title.trim(),
            font: CJK_SONGTI_FONT,
            bold: true,
            size: 32,
            color: '22201D',
          }),
        ],
      }),
    );
  }

  for (const block of blocks) {
    if (block.kind === 'break') {
      children.push(
        new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: { before: 240, after: 240, line: 360 },
          children: [
            new TextRun({
              text: SCENE_BREAK_TEXT,
              font: CJK_SONGTI_FONT,
              size: 22,
              color: '8D8579',
            }),
          ],
        }),
      );
      continue;
    }

    children.push(
      new Paragraph({
        indent: { firstLine: 480 },
        spacing: { line: 360, after: 160 },
        children: block.segments.map(
          (seg) =>
            new TextRun({
              text: seg.text,
              font: CJK_SONGTI_FONT,
              size: 24,
              bold: seg.bold || undefined,
              italics: seg.italic || undefined,
              color: '22201D',
            }),
        ),
      }),
    );
  }

  if (children.length === 0) {
    children.push(
      new Paragraph({
        indent: { firstLine: 480 },
        spacing: { line: 360 },
        children: [new TextRun({ text: '', font: CJK_SONGTI_FONT, size: 24 })],
      }),
    );
  }

  const doc = new Document({
    creator: 'use-my-pen',
    title: chapter.title || '未命名章节',
    sections: [
      {
        children,
      },
    ],
  });

  return Packer.toBlob(doc);
}

function triggerBrowserDownload(blob: Blob, filename: string): void {
  if (
    typeof document === 'undefined' ||
    typeof URL === 'undefined' ||
    typeof URL.createObjectURL !== 'function'
  ) {
    return;
  }

  try {
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    anchor.style.display = 'none';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // Ignore cleanup error in headless environments.
      }
    }, 1_000);
  } catch {
    // Gracefully skip DOM download trigger in headless / jsdom test environments.
  }
}

function extractBasename(filePath: string): string {
  const parts = filePath.split(/[/\\]/);
  return parts[parts.length - 1] || filePath;
}

/**
 * Exports a chapter to `.txt`, `.md`, or `.docx`.
 * Uses native Tauri Save Dialog + FS plugin when inside Tauri, and falls back
 * seamlessly to a browser download in web preview environments.
 */
export async function exportChapter(
  chapter: Chapter,
  format: ExportFormat,
): Promise<{ filename: string; byteLength: number }> {
  const filename = sanitizeExportFilename(chapter.title || chapter.shortTitle, format);

  let textContent: string | null = null;
  let blob: Blob;
  let byteLength: number;

  if (format === 'txt') {
    textContent = buildTxtContent(chapter);
    const bytes = new TextEncoder().encode(textContent);
    byteLength = bytes.byteLength;
    blob = new Blob([bytes], { type: 'text/plain;charset=utf-8' });
  } else if (format === 'md') {
    textContent = buildMarkdownContent(chapter);
    const bytes = new TextEncoder().encode(textContent);
    byteLength = bytes.byteLength;
    blob = new Blob([bytes], { type: 'text/markdown;charset=utf-8' });
  } else {
    blob = await buildDocxBlob(chapter);
    byteLength = blob.size;
  }

  if (isTauriRuntime()) {
    try {
      const [{ save }, { writeFile, writeTextFile }] = await Promise.all([
        import('@tauri-apps/plugin-dialog'),
        import('@tauri-apps/plugin-fs'),
      ]);

      const filterName =
        format === 'docx' ? 'Word Document' : format === 'md' ? 'Markdown' : 'Plain Text';
      const selectedPath = await save({
        defaultPath: filename,
        filters: [{ name: filterName, extensions: [format] }],
      });

      if (!selectedPath) {
        return { filename, byteLength: 0 };
      }

      if (textContent !== null) {
        await writeTextFile(selectedPath, textContent);
      } else {
        const buffer = await blob.arrayBuffer();
        await writeFile(selectedPath, new Uint8Array(buffer));
      }

      return {
        filename: extractBasename(selectedPath),
        byteLength,
      };
    } catch {
      // Fall back cleanly to browser download when Tauri plugins are unavailable.
    }
  }

  triggerBrowserDownload(blob, filename);
  return { filename, byteLength };
}
