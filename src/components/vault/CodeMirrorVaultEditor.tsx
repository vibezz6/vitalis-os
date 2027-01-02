'use client';

import { useEffect, useRef } from 'react';
import { autocompletion, type CompletionContext } from '@codemirror/autocomplete';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { markdown } from '@codemirror/lang-markdown';
import { EditorState, RangeSetBuilder } from '@codemirror/state';
import {
  Decoration,
  type DecorationSet,
  EditorView,
  ViewPlugin,
  type ViewUpdate,
  WidgetType,
  keymap,
  placeholder,
} from '@codemirror/view';

class WikilinkPillWidget extends WidgetType {
  constructor(
    private readonly label: string,
    private readonly target: string,
    private readonly onOpen: (target: string) => void,
  ) {
    super();
  }

  eq(other: WikilinkPillWidget): boolean {
    return other.label === this.label && other.target === this.target;
  }

  toDOM(): HTMLElement {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = this.label;
    btn.className =
      'inline-flex items-center rounded-md border border-outline-subtle bg-surface-container px-1.5 py-0.5 font-body text-[13px] text-on-surface underline decoration-outline underline-offset-2 hover:border-outline cursor-pointer';
    btn.onmousedown = (event) => {
      event.preventDefault();
      this.onOpen(this.target);
    };
    return btn;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

function buildLivePreviewPlugin(onOpenWikilink: (target: string) => void) {
  const buildDecorations = (view: EditorView): DecorationSet => {
    const builder = new RangeSetBuilder<Decoration>();
    const cursor = view.state.selection.main.head;
    const regex = /\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g;

    for (const { from, to } of view.visibleRanges) {
      const slice = view.state.doc.sliceString(from, to);
      for (const match of slice.matchAll(regex)) {
        const start = from + (match.index ?? 0);
        const end = start + match[0].length;
        // Obsidian Live Preview rule: show raw [[syntax]] whenever cursor touches the token
        if (cursor < start || cursor > end) {
          const target = match[1].trim();
          const label = (match[2] ?? target).trim();
          builder.add(
            start,
            end,
            Decoration.replace({
              widget: new WikilinkPillWidget(label, target, onOpenWikilink),
            }),
          );
        }
      }
    }
    return builder.finish();
  };

  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      constructor(view: EditorView) {
        this.decorations = buildDecorations(view);
      }
      update(update: ViewUpdate) {
        if (update.docChanged || update.selectionSet || update.viewportChanged) {
          this.decorations = buildDecorations(update.view);
        }
      }
    },
    { decorations: (plugin) => plugin.decorations },
  );
}

export default function CodeMirrorVaultEditor({
  docKey,
  value,
  linkTargets,
  onChange,
  onOpenWikilink,
}: {
  docKey: string;
  value: string;
  linkTargets: string[];
  onChange: (nextMarkdown: string) => void;
  onOpenWikilink: (target: string) => void;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const targetsRef = useRef(linkTargets);
  const onChangeRef = useRef(onChange);
  const onOpenRef = useRef(onOpenWikilink);

  useEffect(() => {
    targetsRef.current = linkTargets;
    onChangeRef.current = onChange;
    onOpenRef.current = onOpenWikilink;
  }, [linkTargets, onChange, onOpenWikilink]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const wikilinkSource = (context: CompletionContext) => {
      const match = context.matchBefore(/\[\[[^\]]*$/);
      if (!match) return null;
      return {
        from: match.from + 2,
        validFor: /^[^\]]*$/,
        options: targetsRef.current.slice(0, 60).map((label) => ({
          label,
          type: 'text',
          apply: `${label}]]`,
        })),
      };
    };

    const obsidianTheme = EditorView.theme(
      {
        '&': {
          backgroundColor: 'transparent',
          color: '#E5E2E1',
          fontSize: '14px',
        },
        '.cm-content': {
          fontFamily: 'var(--font-body), system-ui, sans-serif',
          lineHeight: '1.65',
          padding: '10px 4px',
          minHeight: '240px',
        },
        '.cm-cursor': { borderLeftColor: '#E5E2E1' },
        '&.cm-focused': { outline: 'none' },
        '.cm-activeLine': { backgroundColor: 'rgba(255,255,255,0.03)' },
        '.cm-tooltip-autocomplete': {
          backgroundColor: '#141313',
          border: '1px solid #2A292D',
          borderRadius: '10px',
          color: '#E5E2E1',
        },
      },
      { dark: true },
    );

    const view = new EditorView({
      parent: host,
      state: EditorState.create({
        doc: value,
        extensions: [
          history(),
          keymap.of([...defaultKeymap, ...historyKeymap]),
          EditorView.lineWrapping,
          markdown(),
          obsidianTheme,
          placeholder('Write Markdown… type [[ to link saved items, horizons, or journal days'),
          autocompletion({ override: [wikilinkSource] }),
          buildLivePreviewPlugin((target) => onOpenRef.current(target)),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) {
              onChangeRef.current(update.state.doc.toString());
            }
          }),
        ],
      }),
    });

    viewRef.current = view;
    return () => {
      view.destroy();
      viewRef.current = null;
    };
    // Intentionally recreate editor only when switching document keys
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [docKey]);

  // Sync external updates (e.g. Undo promote or server hydrate) without remounting
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const current = view.state.doc.toString();
    if (value !== current) {
      view.dispatch({
        changes: { from: 0, to: current.length, insert: value },
      });
    }
  }, [value]);

  return (
    <div
      ref={hostRef}
      className="min-h-[240px] w-full rounded-xl border border-outline-subtle bg-surface-container-low px-3 py-1"
    />
  );
}
