import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { EditorContent, useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Placeholder from '@tiptap/extension-placeholder';
import type { Annotation, Chapter } from '@/types/domain';
import { countChineseWords, plainTextToTiptapJson, tiptapJsonToPlainText } from '@/services/storage';
import { RedPenDecoration, redPenPluginKey } from './redPenExtension';

export interface ManuscriptEditorHandle {
  insertParagraphAtCursor: (text: string) => void;
  scrollToAnnotation: (annotationId: string) => void;
  focusEditor: () => void;
}

interface ManuscriptEditorProps {
  chapter: Chapter;
  /** Increment when chapter content is updated externally (e.g. snapshot restore or inbox promote). */
  externalSyncToken: number;
  annotations: Annotation[];
  activeAnnId: string | null;
  cleanPaper: boolean;
  flashQuote: string | null;
  stageContainerRef: React.RefObject<HTMLDivElement | null>;
  onChapterMetaChange: (patch: Partial<Pick<Chapter, 'title' | 'shortTitle' | 'volumeLabel'>>) => void;
  onContentChange: (payload: { contentJson: string; contentPlain: string; wordCount: number }) => void;
  onSelectAnnotation: (annotationId: string) => void;
  onCritiqueSelection: (selectedText: string) => void;
  onResearchSelection: (selectedText: string) => void;
}

interface BubbleState {
  open: boolean;
  left: number;
  top: number;
  selectedText: string;
  isBold: boolean;
  isItalic: boolean;
}

function safeParseContent(chapter: Chapter): Record<string, unknown> {
  try {
    if (chapter.contentJson && chapter.contentJson.trim().startsWith('{')) {
      const parsed = JSON.parse(chapter.contentJson) as Record<string, unknown>;
      if (parsed && parsed.type === 'doc') return parsed;
    }
  } catch {
    // Fall back to plain text conversion below
  }
  return JSON.parse(plainTextToTiptapJson(chapter.contentPlain || '')) as Record<string, unknown>;
}

function deriveShortTitle(heading: string): string {
  const cleaned = heading.trim();
  if (!cleaned) return '未命名章';
  // Extract title after "第X章 " / "第X章　" if present
  const match = cleaned.match(/^第[一二三四五六七八九十百千万零〇\d]+[章回节卷][\s　·:：-]+(.+)$/);
  if (match && match[1].trim()) {
    return match[1].trim();
  }
  return cleaned.length > 16 ? cleaned.slice(0, 16) : cleaned;
}

export const ManuscriptEditor = forwardRef<ManuscriptEditorHandle, ManuscriptEditorProps>(
  function ManuscriptEditor(
    {
      chapter,
      externalSyncToken,
      annotations,
      activeAnnId,
      cleanPaper,
      flashQuote,
      stageContainerRef,
      onChapterMetaChange,
      onContentChange,
      onSelectAnnotation,
      onCritiqueSelection,
      onResearchSelection,
    },
    ref,
  ) {
    const onSelectAnnotationRef = useRef(onSelectAnnotation);
    onSelectAnnotationRef.current = onSelectAnnotation;

    const onContentChangeRef = useRef(onContentChange);
    onContentChangeRef.current = onContentChange;

    const isSyncingExternalRef = useRef(false);
    const loadedKeyRef = useRef<string>(`${chapter.id}:${externalSyncToken}`);

    const [bubble, setBubble] = useState<BubbleState>({
      open: false,
      left: 0,
      top: 0,
      selectedText: '',
      isBold: false,
      isItalic: false,
    });

    const editor = useEditor({
      extensions: [
        StarterKit.configure({
          // Keep ONLY literary manuscript essentials — zero toolbar bloat
          blockquote: false,
          bulletList: false,
          code: false,
          codeBlock: false,
          heading: false,
          listItem: false,
          listKeymap: false,
          link: false,
          orderedList: false,
          strike: false,
          underline: false,
          bold: {},
          italic: {},
          horizontalRule: {},
          paragraph: {},
          hardBreak: {},
          undoRedo: {},
        }),
        Placeholder.configure({
          placeholder: '落笔于此。回车自动两字缩进，键入 *** 回车插入场景分割线……',
        }),
        RedPenDecoration.configure({
          onSelectAnnotation: (aid) => onSelectAnnotationRef.current(aid),
        }),
      ],
      content: safeParseContent(chapter),
      editorProps: {
        attributes: {
          spellcheck: 'false',
          'aria-label': '正文手稿编辑器',
        },
      },
      onUpdate({ editor: ed }) {
        if (isSyncingExternalRef.current) return;
        const jsonObj = ed.getJSON();
        const contentJson = JSON.stringify(jsonObj);
        const contentPlain = tiptapJsonToPlainText(contentJson);
        const wordCount = countChineseWords(contentPlain);
        onContentChangeRef.current({ contentJson, contentPlain, wordCount });
      },
    });

    // Update ProseMirror RedPen decoration state whenever annotations / activeAnnId / cleanPaper / flashQuote change
    useEffect(() => {
      if (!editor || editor.isDestroyed) return;
      const tr = editor.state.tr
        .setMeta(redPenPluginKey, {
          annotations,
          activeAnnId,
          cleanPaper,
          flashQuote,
        })
        .setMeta('addToHistory', false);
      editor.view.dispatch(tr);
    }, [editor, annotations, activeAnnId, cleanPaper, flashQuote]);

    // Sync document content only on chapter switch or explicit external updates (snapshot restore, voice/inbox insert)
    useEffect(() => {
      if (!editor || editor.isDestroyed) return;
      const key = `${chapter.id}:${externalSyncToken}`;
      if (loadedKeyRef.current === key) return;
      loadedKeyRef.current = key;

      isSyncingExternalRef.current = true;
      try {
        editor.commands.setContent(safeParseContent(chapter), { emitUpdate: false });
      } finally {
        isSyncingExternalRef.current = false;
      }
      setBubble((prev) => (prev.open ? { ...prev, open: false } : prev));
    }, [editor, chapter, externalSyncToken]);

    // Update Bear / Craft floating selection glass popover
    const updateSelectionBubble = useCallback(() => {
      if (!editor || editor.isDestroyed) {
        setBubble((prev) => (prev.open ? { ...prev, open: false } : prev));
        return;
      }

      const { from, to, empty } = editor.state.selection;
      if (empty) {
        setBubble((prev) => (prev.open ? { ...prev, open: false } : prev));
        return;
      }

      const selectedText = editor.state.doc.textBetween(from, to, '\n').trim();
      if (selectedText.length < 2) {
        setBubble((prev) => (prev.open ? { ...prev, open: false } : prev));
        return;
      }

      const stageEl = stageContainerRef.current;
      if (!stageEl) return;

      const stageRect = stageEl.getBoundingClientRect();
      let left = stageRect.width / 2;
      let top = 80;

      try {
        const startCoords = editor.view.coordsAtPos(from);
        const endCoords = editor.view.coordsAtPos(to);
        const centerX = (startCoords.left + endCoords.right) / 2;
        const topY = Math.min(startCoords.top, endCoords.top);
        const bottomY = Math.max(startCoords.bottom, endCoords.bottom);

        left = centerX - stageRect.left;
        const halfBubble = 128;
        left = Math.max(halfBubble, Math.min(stageRect.width - halfBubble, left));

        top = topY - stageRect.top - 48;
        if (top < 60) {
          top = bottomY - stageRect.top + 10;
        }
        top = Math.min(stageRect.height - 96, Math.max(58, top));
      } catch {
        return;
      }

      setBubble({
        open: true,
        left,
        top,
        selectedText,
        isBold: editor.isActive('bold'),
        isItalic: editor.isActive('italic'),
      });
    }, [editor, stageContainerRef]);

    useEffect(() => {
      if (!editor || editor.isDestroyed) return;
      const handleSelection = () => {
        requestAnimationFrame(updateSelectionBubble);
      };
      const handleBlur = () => {
        setTimeout(() => {
          if (!editor.isFocused) {
            setBubble((prev) => (prev.open ? { ...prev, open: false } : prev));
          }
        }, 160);
      };

      editor.on('selectionUpdate', handleSelection);
      editor.on('transaction', handleSelection);
      editor.on('blur', handleBlur);
      return () => {
        editor.off('selectionUpdate', handleSelection);
        editor.off('transaction', handleSelection);
        editor.off('blur', handleBlur);
      };
    }, [editor, updateSelectionBubble]);

    // Close selection bubble when scrolling manuscript
    useEffect(() => {
      const closeOnKey = (e: KeyboardEvent) => {
        if (e.key === 'Escape') {
          setBubble((prev) => (prev.open ? { ...prev, open: false } : prev));
        }
      };
      window.addEventListener('keydown', closeOnKey);
      return () => window.removeEventListener('keydown', closeOnKey);
    }, []);

    useImperativeHandle(
      ref,
      () => ({
        insertParagraphAtCursor(text: string) {
          const clean = text.trim();
          if (!editor || editor.isDestroyed || !clean) return;

          const { to } = editor.state.selection;
          const docEnd = editor.state.doc.content.size;
          const hasValidCursor = editor.isFocused && to >= 1 && to <= docEnd;

          if (hasValidCursor) {
            // Insert as a clean new paragraph right after the current paragraph block
            const $pos = editor.state.doc.resolve(to);
            const afterBlockPos = $pos.depth >= 1 ? $pos.after(1) : docEnd;
            editor
              .chain()
              .focus()
              .insertContentAt(afterBlockPos, {
                type: 'paragraph',
                content: [{ type: 'text', text: clean }],
              })
              .run();
          } else {
            editor
              .chain()
              .focus('end')
              .insertContent({
                type: 'paragraph',
                content: [{ type: 'text', text: clean }],
              })
              .run();
          }
        },
        scrollToAnnotation(annotationId: string) {
          if (!editor || editor.isDestroyed) return;
          const root = editor.view.dom;
          const target = root.querySelector(`.red-mark[data-aid="${CSS.escape(annotationId)}"]`);
          if (target) {
            target.scrollIntoView({ behavior: 'smooth', block: 'center' });
          }
        },
        focusEditor() {
          editor?.commands.focus();
        },
      }),
      [editor],
    );

    return (
      <>
        <article className="relative">
          <header className="mb-10">
            <input
              type="text"
              value={chapter.volumeLabel}
              onChange={(e) => onChapterMetaChange({ volumeLabel: e.target.value })}
              placeholder="分卷名称"
              aria-label="分卷名称"
              className="w-full bg-transparent text-xs tracking-[0.2em] ink-3 mb-2.5 outline-none"
            />
            <input
              type="text"
              value={chapter.title}
              onChange={(e) => {
                const nextTitle = e.target.value;
                onChapterMetaChange({
                  title: nextTitle,
                  shortTitle: deriveShortTitle(nextTitle),
                });
              }}
              placeholder="章节标题"
              aria-label="章节标题"
              className="w-full bg-transparent m-font text-[25px] sm:text-[29px] font-semibold ink tracking-wide outline-none leading-snug"
            />
          </header>

          <div className={`prose-body m-font ${cleanPaper ? 'clean-paper' : ''}`}>
            <EditorContent editor={editor} />
          </div>
        </article>

        {/* Bear / Craft style Selection Glass Popover */}
        <div
          role="toolbar"
          aria-label="划词操作"
          className={`sel-bubble ${bubble.open ? 'is-open' : 'is-closed'} absolute z-30 glass-pill rounded-full px-1.5 py-1 flex items-center gap-0.5 text-xs`}
          style={{
            left: `${bubble.left}px`,
            top: `${bubble.top}px`,
          }}
        >
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              editor?.chain().focus().toggleBold().run();
              setBubble((prev) => ({ ...prev, isBold: !prev.isBold }));
            }}
            className={`tactile w-7 h-7 rounded-full font-semibold flex items-center justify-center ${
              bubble.isBold ? 'ink' : 'ink-2 hover:ink'
            }`}
            style={bubble.isBold ? { background: 'var(--sidebar-row-active)' } : undefined}
            title="加粗"
          >
            B
          </button>
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              editor?.chain().focus().toggleItalic().run();
              setBubble((prev) => ({ ...prev, isItalic: !prev.isItalic }));
            }}
            className={`tactile w-7 h-7 rounded-full italic serif-face flex items-center justify-center ${
              bubble.isItalic ? 'ink' : 'ink-2 hover:ink'
            }`}
            style={bubble.isItalic ? { background: 'var(--sidebar-row-active)' } : undefined}
            title="斜体"
          >
            I
          </button>
          <span
            className="w-px h-3.5 mx-0.5"
            style={{ background: 'var(--hairline-strong)' }}
          />
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              const txt = bubble.selectedText;
              setBubble((prev) => ({ ...prev, open: false }));
              onCritiqueSelection(txt);
            }}
            className="tactile px-2.5 py-1 rounded-full ink-vermilion hover:opacity-85 whitespace-nowrap"
          >
            局部挑刺
          </button>
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              const txt = bubble.selectedText;
              setBubble((prev) => ({ ...prev, open: false }));
              onResearchSelection(txt);
            }}
            className="tactile px-2.5 py-1 rounded-full ink-2 hover:ink whitespace-nowrap"
          >
            考据
          </button>
        </div>
      </>
    );
  },
);
