/* oxlint-disable t3code/no-untranslated-copy -- custom agent harness UI */
import {
  autocompletion,
  closeBrackets,
  closeBracketsKeymap,
  completionKeymap,
} from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { MySQL, PostgreSQL, SQLite, StandardSQL, sql, type SQLDialect } from "@codemirror/lang-sql";
import {
  HighlightStyle,
  bracketMatching,
  foldGutter,
  foldKeymap,
  indentOnInput,
  syntaxHighlighting,
} from "@codemirror/language";
import { highlightSelectionMatches, search, searchKeymap } from "@codemirror/search";
import { Compartment, EditorState, Prec } from "@codemirror/state";
import {
  EditorView,
  drawSelection,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
  placeholder,
} from "@codemirror/view";
import { tags } from "@lezer/highlight";
import { type Ref, useEffect, useImperativeHandle, useRef } from "react";

import { formatSqlText } from "./sqlHelpers";
import type { SqlDriver } from "./types";

export interface SqlCodeEditorHandle {
  readonly getSelection: () => {
    readonly from: number;
    readonly to: number;
    readonly text: string;
  };
  readonly format: () => void;
  readonly focus: () => void;
}

export interface SqlCodeEditorProps {
  readonly ref?: Ref<SqlCodeEditorHandle>;
  readonly value: string;
  readonly driver: SqlDriver | null;
  readonly schema: Readonly<Record<string, readonly string[]>>;
  readonly placeholderText?: string;
  readonly readOnly?: boolean;
  readonly onChange: (value: string) => void;
  readonly onRun?: (selection: { readonly from: number; readonly to: number }) => void;
}

function resolveDialect(driver: SqlDriver | null): SQLDialect {
  switch (driver) {
    case "postgres":
      return PostgreSQL;
    case "mysql":
      return MySQL;
    case "sqlite":
      return SQLite;
    default:
      return StandardSQL;
  }
}

const sqlHighlightStyle = HighlightStyle.define([
  { tag: tags.keyword, color: "var(--sql-kw)", fontWeight: "600" },
  { tag: [tags.string, tags.special(tags.string)], color: "var(--sql-str)" },
  { tag: [tags.number, tags.bool], color: "var(--sql-num)" },
  {
    tag: [tags.comment, tags.lineComment, tags.blockComment],
    color: "var(--sql-comment)",
    fontStyle: "italic",
  },
  { tag: [tags.operator, tags.punctuation], color: "var(--sql-op)" },
  { tag: [tags.typeName, tags.standard(tags.name)], color: "var(--sql-type)" },
  { tag: [tags.name, tags.variableName, tags.propertyName], color: "var(--sql-ident)" },
]);

const adaptiveEditorTheme = EditorView.theme({
  "&": {
    height: "100%",
    backgroundColor: "var(--background)",
    color: "var(--foreground)",
  },
  ".cm-content": {
    caretColor: "var(--primary)",
    paddingBlock: "8px",
  },
  ".cm-cursor, .cm-dropCursor": {
    borderLeftColor: "var(--primary)",
  },
  "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection": {
    backgroundColor: "color-mix(in srgb, var(--primary) 24%, transparent)",
  },
  ".cm-gutters": {
    backgroundColor: "var(--card)",
    color: "var(--muted-foreground)",
    borderRight: "1px solid var(--border)",
  },
  ".cm-activeLine": {
    backgroundColor: "color-mix(in srgb, var(--primary) 6%, transparent)",
  },
  ".cm-activeLineGutter": {
    backgroundColor: "color-mix(in srgb, var(--primary) 10%, transparent)",
    color: "var(--foreground)",
  },
  ".cm-matchingBracket": {
    backgroundColor: "color-mix(in srgb, var(--primary) 22%, transparent)",
    outline: "1px solid color-mix(in srgb, var(--primary) 55%, transparent)",
  },
  ".cm-panels": {
    backgroundColor: "var(--card)",
    color: "var(--foreground)",
    borderTop: "1px solid var(--border)",
    borderBottom: "1px solid var(--border)",
  },
  ".cm-searchMatch": {
    backgroundColor: "color-mix(in srgb, var(--warning) 32%, transparent)",
  },
  ".cm-searchMatch.cm-searchMatch-selected": {
    backgroundColor: "color-mix(in srgb, var(--primary) 35%, transparent)",
  },
  ".cm-placeholder": {
    color: "var(--muted-foreground)",
  },
});

function formatEditorView(view: EditorView, driver: SqlDriver | null): void {
  const current = view.state.doc.toString();
  const formatted = formatSqlText(current, driver ?? "postgres");
  if (formatted === current) return;
  view.dispatch({
    changes: { from: 0, to: current.length, insert: formatted },
  });
}

export function SqlCodeEditor({
  ref,
  value,
  driver,
  schema,
  placeholderText = "Write SQL here... (Ctrl+Enter to run, Shift+Alt+F to format)",
  readOnly = false,
  onChange,
  onRun,
}: SqlCodeEditorProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const languageCompartmentRef = useRef<Compartment | null>(null);
  const readOnlyCompartmentRef = useRef<Compartment | null>(null);
  const placeholderCompartmentRef = useRef<Compartment | null>(null);
  const onChangeRef = useRef(onChange);
  const onRunRef = useRef(onRun);
  const driverRef = useRef(driver);
  const initialValueRef = useRef(value);
  const initialDriverRef = useRef(driver);
  const initialSchemaRef = useRef(schema);
  const initialReadOnlyRef = useRef(readOnly);
  const initialPlaceholderRef = useRef(placeholderText);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps imperative CodeMirror keybinding callbacks in sync with latest props
  useEffect(() => {
    onChangeRef.current = onChange;
    onRunRef.current = onRun;
    driverRef.current = driver;
  }, [onChange, onRun, driver]);

  useImperativeHandle(ref, () => ({
    getSelection: () => {
      const view = viewRef.current;
      if (!view) return { from: 0, to: 0, text: "" };
      const sel = view.state.selection.main;
      return {
        from: sel.from,
        to: sel.to,
        text: view.state.doc.sliceString(sel.from, sel.to),
      };
    },
    format: () => {
      if (viewRef.current) formatEditorView(viewRef.current, driverRef.current);
    },
    focus: () => {
      viewRef.current?.focus();
    },
  }));

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- mounts CodeMirror EditorView onto the DOM container until unmount
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const languageCompartment = new Compartment();
    const readOnlyCompartment = new Compartment();
    const placeholderCompartment = new Compartment();
    languageCompartmentRef.current = languageCompartment;
    readOnlyCompartmentRef.current = readOnlyCompartment;
    placeholderCompartmentRef.current = placeholderCompartment;

    const state = EditorState.create({
      doc: initialValueRef.current,
      extensions: [
        lineNumbers(),
        highlightActiveLineGutter(),
        highlightActiveLine(),
        drawSelection(),
        history(),
        foldGutter(),
        indentOnInput(),
        bracketMatching(),
        closeBrackets(),
        autocompletion(),
        search({ top: true }),
        highlightSelectionMatches(),
        syntaxHighlighting(sqlHighlightStyle),
        adaptiveEditorTheme,
        placeholderCompartment.of(placeholder(initialPlaceholderRef.current)),
        readOnlyCompartment.of(EditorState.readOnly.of(initialReadOnlyRef.current)),
        languageCompartment.of(
          sql({
            dialect: resolveDialect(initialDriverRef.current),
            schema: initialSchemaRef.current,
            upperCaseKeywords: true,
          }),
        ),
        Prec.highest(
          keymap.of([
            {
              key: "Mod-Enter",
              run: (view) => {
                const sel = view.state.selection.main;
                onRunRef.current?.({ from: sel.from, to: sel.to });
                return true;
              },
            },
            {
              key: "Shift-Alt-f",
              run: (view) => {
                formatEditorView(view, driverRef.current);
                return true;
              },
            },
          ]),
        ),
        keymap.of([
          ...closeBracketsKeymap,
          ...defaultKeymap,
          ...searchKeymap,
          ...historyKeymap,
          ...foldKeymap,
          ...completionKeymap,
          indentWithTab,
        ]),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            onChangeRef.current(update.state.doc.toString());
          }
        }),
      ],
    });

    const view = new EditorView({ state, parent: host });
    viewRef.current = view;

    return () => {
      view.destroy();
      viewRef.current = null;
      languageCompartmentRef.current = null;
      readOnlyCompartmentRef.current = null;
      placeholderCompartmentRef.current = null;
    };
  }, []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- pushes controlled value updates into CodeMirror when the active tab or text changes externally
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const current = view.state.doc.toString();
    if (current === value) return;
    view.dispatch({
      changes: { from: 0, to: current.length, insert: value },
    });
  }, [value]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reconfigures CodeMirror SQL dialect and schema autocomplete when connection or schema updates
  useEffect(() => {
    const view = viewRef.current;
    const compartment = languageCompartmentRef.current;
    if (!view || !compartment) return;
    view.dispatch({
      effects: compartment.reconfigure(
        sql({
          dialect: resolveDialect(driver),
          schema,
          upperCaseKeywords: true,
        }),
      ),
    });
  }, [driver, schema]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- updates CodeMirror readOnly facet when prop changes
  useEffect(() => {
    const view = viewRef.current;
    const compartment = readOnlyCompartmentRef.current;
    if (!view || !compartment) return;
    view.dispatch({
      effects: compartment.reconfigure(EditorState.readOnly.of(readOnly)),
    });
  }, [readOnly]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- updates CodeMirror placeholder facet when prop changes
  useEffect(() => {
    const view = viewRef.current;
    const compartment = placeholderCompartmentRef.current;
    if (!view || !compartment) return;
    view.dispatch({
      effects: compartment.reconfigure(placeholder(placeholderText)),
    });
  }, [placeholderText]);

  return <div ref={hostRef} data-sql-editor-shell />;
}
