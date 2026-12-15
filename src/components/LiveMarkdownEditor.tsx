import { useEffect, useRef } from "react";
import { EditorState, RangeSetBuilder } from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  ViewPlugin,
  type ViewUpdate,
  WidgetType,
  keymap,
  placeholder as cmPlaceholder,
} from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { syntaxTree } from "@codemirror/language";
import { GFM } from "@lezer/markdown";

interface LiveMarkdownEditorProps {
  value: string;
  onChange: (nextValue: string) => void;
  placeholder?: string;
  docKey: string;
  autoFocus?: boolean;
}

class BulletWidget extends WidgetType {
  toDOM(): HTMLElement {
    const span = document.createElement("span");
    span.className = "cm-lp-bullet";
    span.textContent = "•";
    return span;
  }
}

class HrWidget extends WidgetType {
  toDOM(): HTMLElement {
    const hr = document.createElement("hr");
    hr.className = "cm-lp-hr";
    return hr;
  }
}

class CheckboxWidget extends WidgetType {
  readonly checked: boolean;
  readonly pos: number;

  constructor(checked: boolean, pos: number) {
    super();
    this.checked = checked;
    this.pos = pos;
  }

  eq(other: CheckboxWidget): boolean {
    return other.checked === this.checked && other.pos === this.pos;
  }

  toDOM(view: EditorView): HTMLElement {
    const input = document.createElement("input");
    input.type = "checkbox";
    input.checked = this.checked;
    input.className = "cm-lp-checkbox";
    input.setAttribute("aria-label", "Toggle checklist item");
    input.addEventListener("mousedown", (e) => {
      e.preventDefault();
      const targetPos = this.pos;
      const slice = view.state.sliceDoc(targetPos, targetPos + 3);
      if (slice === "[ ]" || slice === "[x]" || slice === "[X]") {
        view.dispatch({
          changes: {
            from: targetPos,
            to: targetPos + 3,
            insert: this.checked ? "[ ]" : "[x]",
          },
        });
      }
    });
    return input;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

function selectionIntersects(state: EditorState, from: number, to: number): boolean {
  for (const range of state.selection.ranges) {
    if (range.from <= to && range.to >= from) return true;
  }
  return false;
}

function cursorOnLine(state: EditorState, lineFrom: number, lineTo: number): boolean {
  for (const range of state.selection.ranges) {
    if (range.head >= lineFrom && range.head <= lineTo) return true;
    if (range.from <= lineTo && range.to >= lineFrom) return true;
  }
  return false;
}

interface PendingDeco {
  from: number;
  to: number;
  deco: Decoration;
}

function buildLivePreviewDecorations(view: EditorView): DecorationSet {
  const { state } = view;
  const doc = state.doc;
  const pending: PendingDeco[] = [];

  for (const { from, to } of view.visibleRanges) {
    // Line-level pass for blockquotes, headings, hr, code blocks, checklists, bullets
    let line = doc.lineAt(from);
    while (line.from <= to) {
      const text = line.text;
      const active = cursorOnLine(state, line.from, line.to);

      // Horizontal rule
      if (!active && /^\s*(?:---+|___+|\*\*\*+)\s*$/.test(text)) {
        pending.push({
          from: line.from,
          to: line.to,
          deco: Decoration.replace({ widget: new HrWidget() }),
        });
      }

      // Checklist item: - [ ] or - [x]
      const taskMatch = text.match(/^(\s*)([-*+])\s(\[[ xX]\])(\s*)/);
      if (taskMatch) {
        const indentLen = taskMatch[1].length;
        const listMarkLen = taskMatch[2].length;
        const boxStart = line.from + indentLen + listMarkLen + 1;
        const boxEnd = boxStart + 3;
        const isChecked = taskMatch[3].toLowerCase() === "[x]";

        // Always render interactive checkbox unless cursor is inside the marker itself
        const cursorInMarker = selectionIntersects(
          state,
          line.from + indentLen,
          boxEnd
        );
        if (!cursorInMarker) {
          pending.push({
            from: line.from + indentLen,
            to: boxEnd + (taskMatch[4].length > 0 ? 1 : 0),
            deco: Decoration.replace({
              widget: new CheckboxWidget(isChecked, boxStart),
            }),
          });
        }
        if (isChecked) {
          const restStart = boxEnd + taskMatch[4].length;
          if (restStart < line.to) {
            pending.push({
              from: restStart,
              to: line.to,
              deco: Decoration.mark({ class: "cm-lp-task-done" }),
            });
          }
        }
      } else {
        // Plain bullet list item
        const bulletMatch = text.match(/^(\s*)([-*+])\s/);
        if (bulletMatch && !active) {
          const start = line.from + bulletMatch[1].length;
          pending.push({
            from: start,
            to: start + 2,
            deco: Decoration.replace({ widget: new BulletWidget() }),
          });
        }
      }

      // Blockquote line
      const quoteMatch = text.match(/^(\s*)(>\s?)/);
      if (quoteMatch) {
        pending.push({
          from: line.from,
          to: line.from,
          deco: Decoration.line({ class: "cm-lp-quote-line" }),
        });
        if (!active) {
          const qStart = line.from + quoteMatch[1].length;
          pending.push({
            from: qStart,
            to: qStart + quoteMatch[2].length,
            deco: Decoration.replace({}),
          });
        }
      }

      if (line.to >= doc.length) break;
      line = doc.line(line.number + 1);
    }

    // Syntax-tree pass for headings, strong, emphasis, strike, inline code, links, code blocks
    syntaxTree(state).iterate({
      from,
      to,
      enter(node) {
        const name = node.name;
        const nFrom = node.from;
        const nTo = node.to;

        // ATX Headings
        if (
          name === "ATXHeading1" ||
          name === "ATXHeading2" ||
          name === "ATXHeading3" ||
          name === "ATXHeading4"
        ) {
          const level = name.slice(-1);
          const lineObj = doc.lineAt(nFrom);
          pending.push({
            from: lineObj.from,
            to: lineObj.from,
            deco: Decoration.line({ class: `cm-lp-h${level}` }),
          });
          const headerMark = node.node.getChild("HeaderMark");
          if (headerMark) {
            const active = cursorOnLine(state, lineObj.from, lineObj.to);
            const afterMark = Math.min(lineObj.to, headerMark.to + 1);
            if (!active) {
              pending.push({
                from: headerMark.from,
                to: afterMark,
                deco: Decoration.replace({}),
              });
            } else {
              pending.push({
                from: headerMark.from,
                to: headerMark.to,
                deco: Decoration.mark({ class: "cm-lp-muted-syntax" }),
              });
            }
          }
          return;
        }

        // Fenced code blocks
        if (name === "FencedCode") {
          let cur = doc.lineAt(nFrom);
          const endLine = doc.lineAt(nTo).number;
          while (cur.number <= endLine) {
            pending.push({
              from: cur.from,
              to: cur.from,
              deco: Decoration.line({ class: "cm-lp-codeblock-line" }),
            });
            if (cur.number >= doc.lines) break;
            cur = doc.line(cur.number + 1);
          }
          return;
        }

        // Inline emphasis / strong / strikethrough / inline code
        if (
          name === "StrongEmphasis" ||
          name === "Emphasis" ||
          name === "Strikethrough" ||
          name === "InlineCode"
        ) {
          const cls =
            name === "StrongEmphasis"
              ? "cm-lp-strong"
              : name === "Emphasis"
                ? "cm-lp-em"
                : name === "Strikethrough"
                  ? "cm-lp-strike"
                  : "cm-lp-code";

          const markName =
            name === "StrongEmphasis" || name === "Emphasis"
              ? "EmphasisMark"
              : name === "Strikethrough"
                ? "StrikethroughMark"
                : "CodeMark";

          const marks = node.node.getChildren(markName);
          if (marks.length >= 2) {
            const openMark = marks[0];
            const closeMark = marks[marks.length - 1];
            const active = selectionIntersects(state, nFrom, nTo);

            if (openMark.to < closeMark.from) {
              pending.push({
                from: openMark.to,
                to: closeMark.from,
                deco: Decoration.mark({ class: cls }),
              });
            }
            if (!active) {
              pending.push({
                from: openMark.from,
                to: openMark.to,
                deco: Decoration.replace({}),
              });
              pending.push({
                from: closeMark.from,
                to: closeMark.to,
                deco: Decoration.replace({}),
              });
            } else {
              pending.push({
                from: openMark.from,
                to: openMark.to,
                deco: Decoration.mark({ class: "cm-lp-muted-syntax" }),
              });
              pending.push({
                from: closeMark.from,
                to: closeMark.to,
                deco: Decoration.mark({ class: "cm-lp-muted-syntax" }),
              });
            }
          }
          return;
        }

        // Links [label](url)
        if (name === "Link") {
          const active = selectionIntersects(state, nFrom, nTo);
          const linkMarks = node.node.getChildren("LinkMark");
          if (linkMarks.length >= 2) {
            const openBracket = linkMarks[0];
            const closeBracket = linkMarks[1];
            if (openBracket.to < closeBracket.from) {
              pending.push({
                from: openBracket.to,
                to: closeBracket.from,
                deco: Decoration.mark({ class: "cm-lp-link" }),
              });
            }
            if (!active) {
              pending.push({
                from: openBracket.from,
                to: openBracket.to,
                deco: Decoration.replace({}),
              });
              pending.push({
                from: closeBracket.from,
                to: nTo,
                deco: Decoration.replace({}),
              });
            }
          }
        }
      },
    });
  }

  // Sort decorations cleanly by (from, startSide, to)
  pending.sort((a, b) => {
    if (a.from !== b.from) return a.from - b.from;
    const aIsLine = a.from === a.to && a.deco.spec.class !== undefined;
    const bIsLine = b.from === b.to && b.deco.spec.class !== undefined;
    if (aIsLine !== bIsLine) return aIsLine ? -1 : 1;
    return a.to - b.to;
  });

  // Filter out overlapping replace decorations safely
  const builder = new RangeSetBuilder<Decoration>();
  let lastReplaceEnd = -1;
  for (const item of pending) {
    const isReplace = item.deco.spec.widget !== undefined || (item.from < item.to && !item.deco.spec.class);
    if (isReplace) {
      if (item.from < lastReplaceEnd) continue;
      lastReplaceEnd = item.to;
    }
    builder.add(item.from, item.to, item.deco);
  }
  return builder.finish();
}

const livePreviewPlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = buildLivePreviewDecorations(view);
    }
    update(update: ViewUpdate) {
      if (update.docChanged || update.selectionSet || update.viewportChanged) {
        this.decorations = buildLivePreviewDecorations(update.view);
      }
    }
  },
  {
    decorations: (v) => v.decorations,
  }
);

export function LiveMarkdownEditor({
  value,
  onChange,
  placeholder = "Start writing...",
  docKey,
  autoFocus = false,
}: LiveMarkdownEditorProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const state = EditorState.create({
      doc: value,
      extensions: [
        history(),
        keymap.of([...defaultKeymap, ...historyKeymap, indentWithTab]),
        markdown({ base: markdownLanguage, extensions: [GFM] }),
        EditorView.lineWrapping,
        cmPlaceholder(placeholder),
        livePreviewPlugin,
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            onChangeRef.current(update.state.doc.toString());
          }
        }),
      ],
    });

    const view = new EditorView({ state, parent: host });
    viewRef.current = view;

    if (autoFocus) {
      requestAnimationFrame(() => view.focus());
    }

    return () => {
      view.destroy();
      viewRef.current = null;
    };
    // Recreate editor state cleanly when switching notes/days via docKey
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [docKey]);

  // Keep in sync if external update modifies current doc (e.g. reset or sync)
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const current = view.state.doc.toString();
    if (current !== value) {
      view.dispatch({
        changes: { from: 0, to: current.length, insert: value },
      });
    }
  }, [value]);

  return <div ref={hostRef} className="valdav-cm h-full w-full" />;
}
