import { Extension } from '@tiptap/core';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import type { Annotation } from '@/types/domain';

export interface RedPenPluginState {
  annotations: Annotation[];
  activeAnnId: string | null;
  cleanPaper: boolean;
  flashQuote: string | null;
}

export const redPenPluginKey = new PluginKey<RedPenPluginState>('redPenDecoration');

interface TextBlockEntry {
  index: number;
  pos: number;
  nodeSize: number;
  text: string;
  charPositions: number[];
}

function collectTextBlocks(doc: ProseMirrorNode): TextBlockEntry[] {
  const entries: TextBlockEntry[] = [];
  let paragraphIdx = 0;

  doc.forEach((node, offset) => {
    if (!node.isTextblock) return;
    let text = '';
    const charPositions: number[] = [];

    node.forEach((child, childOffset) => {
      if (child.isText && child.text) {
        for (let i = 0; i < child.text.length; i += 1) {
          text += child.text[i];
          charPositions.push(offset + 1 + childOffset + i);
        }
      }
    });

    entries.push({
      index: paragraphIdx,
      pos: offset,
      nodeSize: node.nodeSize,
      text,
      charPositions,
    });
    paragraphIdx += 1;
  });

  return entries;
}

function findQuoteRangeInBlock(
  block: TextBlockEntry,
  quote: string,
): { from: number; to: number } | null {
  const trimmed = quote.trim();
  if (!trimmed) return null;

  const exactIdx = block.text.indexOf(trimmed);
  if (exactIdx !== -1) {
    const endIdx = exactIdx + trimmed.length - 1;
    const from = block.charPositions[exactIdx];
    const to = block.charPositions[endIdx];
    if (from !== undefined && to !== undefined) {
      return { from, to: to + 1 };
    }
  }

  // Fallback: ignore spaces if user tweaked minor spacing
  const compactQuote = trimmed.replace(/\s+/g, '');
  if (compactQuote.length < 3) return null;

  let compactText = '';
  const compactMap: number[] = [];
  for (let i = 0; i < block.text.length; i += 1) {
    if (!/\s/.test(block.text[i])) {
      compactText += block.text[i];
      compactMap.push(i);
    }
  }

  const fuzzyIdx = compactText.indexOf(compactQuote);
  if (fuzzyIdx !== -1) {
    const origStart = compactMap[fuzzyIdx];
    const origEnd = compactMap[fuzzyIdx + compactQuote.length - 1];
    const from = block.charPositions[origStart];
    const to = block.charPositions[origEnd];
    if (from !== undefined && to !== undefined) {
      return { from, to: to + 1 };
    }
  }

  return null;
}

function buildDecorations(doc: ProseMirrorNode, state: RedPenPluginState): DecorationSet {
  const blocks = collectTextBlocks(doc);
  const decorations: Decoration[] = [];

  // Optional gentle ink-settle wash on newly inserted paragraph
  if (state.flashQuote) {
    const targetText = state.flashQuote.trim();
    for (let i = blocks.length - 1; i >= 0; i -= 1) {
      if (targetText && blocks[i].text.includes(targetText.slice(0, 24))) {
        decorations.push(
          Decoration.node(blocks[i].pos, blocks[i].pos + blocks[i].nodeSize, {
            class: 'just-inserted',
          }),
        );
        break;
      }
    }
  }

  // Dynamic red-pen decorations for all open annotations
  state.annotations.forEach((ann, listIdx) => {
    if (ann.status !== 'open' || !ann.quote.trim()) return;

    let match: { from: number; to: number } | null = null;

    // Prefer hinted paragraphIndex when present and valid
    if (
      typeof ann.paragraphIndex === 'number' &&
      ann.paragraphIndex >= 0 &&
      ann.paragraphIndex < blocks.length
    ) {
      match = findQuoteRangeInBlock(blocks[ann.paragraphIndex], ann.quote);
    }

    if (!match) {
      for (const block of blocks) {
        match = findQuoteRangeInBlock(block, ann.quote);
        if (match) break;
      }
    }

    if (!match) return;

    const isActive = state.activeAnnId === ann.id;
    const displayNum = listIdx + 1;

    decorations.push(
      Decoration.inline(match.from, match.to, {
        class: isActive ? 'red-mark is-active' : 'red-mark',
        'data-aid': ann.id,
      }),
    );

    decorations.push(
      Decoration.widget(
        match.to,
        () => {
          const sup = document.createElement('sup');
          sup.className = 'red-num';
          sup.textContent = String(displayNum);
          sup.setAttribute('data-aid', ann.id);
          return sup;
        },
        {
          side: 1,
          key: `red-num-${ann.id}-${displayNum}`,
        },
      ),
    );
  });

  return DecorationSet.create(doc, decorations);
}

export interface RedPenExtensionOptions {
  onSelectAnnotation?: (annotationId: string) => void;
}

/**
 * Custom TipTap / ProseMirror extension that highlights each open `Annotation.quote`
 * with a subtle vermilion dotted underline and superscript index, without mutating
 * the underlying document JSON or polluting undo history.
 */
export const RedPenDecoration = Extension.create<RedPenExtensionOptions>({
  name: 'redPenDecoration',

  addOptions() {
    return {
      onSelectAnnotation: undefined,
    };
  },

  addProseMirrorPlugins() {
    const onSelect = () => this.options.onSelectAnnotation;

    return [
      new Plugin<RedPenPluginState>({
        key: redPenPluginKey,
        state: {
          init: () => ({
            annotations: [],
            activeAnnId: null,
            cleanPaper: false,
            flashQuote: null,
          }),
          apply(tr, prev) {
            const meta = tr.getMeta(redPenPluginKey) as Partial<RedPenPluginState> | undefined;
            if (meta) {
              return { ...prev, ...meta };
            }
            return prev;
          },
        },
        props: {
          decorations(editorState) {
            const pluginState = redPenPluginKey.getState(editorState);
            if (!pluginState) return DecorationSet.empty;
            return buildDecorations(editorState.doc, pluginState);
          },
          handleClick(view, _pos, event) {
            const pluginState = redPenPluginKey.getState(view.state);
            if (!pluginState || pluginState.cleanPaper) return false;
            const target = event.target as HTMLElement | null;
            const markEl = target?.closest?.('[data-aid]') as HTMLElement | null;
            const aid = markEl?.getAttribute('data-aid');
            if (!aid) return false;

            const ann = pluginState.annotations.find((a) => a.id === aid && a.status === 'open');
            if (!ann) return false;

            onSelect()?.(aid);
            return false;
          },
        },
      }),
    ];
  },
});
