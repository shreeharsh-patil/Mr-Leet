'use client';

import { useEffect, useRef, useState } from 'react';
import { Editor, type OnMount } from '@monaco-editor/react';
import { Spinner } from '@/components/ui/spinner';

type MonacoEditor = Parameters<OnMount>[0];
type Monaco = Parameters<OnMount>[1];

export interface Suggestion {
  /** Line the code goes on: fills it if blank, otherwise inserts a new line below it. */
  line: number;
  code: string;
}

export interface Highlight {
  line: number;
  note: string;
}

interface CodeEditorProps {
  value: string;
  onChange: (value: string) => void;
  onCursorLine: (line: number) => void;
  suggestion: Suggestion | null;
  highlight: Highlight | null;
  /** Called after the suggested line has been inserted in the editor. */
  onAcceptSuggestion: (suggestion: Suggestion) => void;
  onDismissSuggestion: () => void;
  dark: boolean;
}

/** Works out where a suggested line goes and how it should be indented. */
export function placeSuggestion(source: string, suggestion: Suggestion) {
  const lines = source.split('\n');
  const idx = Math.min(Math.max(suggestion.line, 1), lines.length) - 1;
  const target = lines[idx] ?? '';
  const replaceBlank = target.trim() === '';

  // Indent relative to the closest non-empty line at or above the insertion point.
  let ref = replaceBlank ? idx - 1 : idx;
  while (ref >= 0 && lines[ref].trim() === '') ref--;
  const refLine = ref >= 0 ? lines[ref] : '';
  let indent = refLine.match(/^\s*/)?.[0] ?? '';
  if (refLine.trimEnd().endsWith('{')) indent += '  ';

  const code = suggestion.code.replace(/\s+$/, '');
  const alreadyIndented = /^\s/.test(code);
  let text = alreadyIndented ? code : indent + code;
  if (!alreadyIndented && code.startsWith('}')) text = indent.slice(2) + code;

  return { lineNumber: idx + 1, replaceBlank, text };
}

/** Monaco's stock themes on the page's own background, so the editor doesn't sit in a grey box. */
function defineThemes(monaco: Monaco) {
  monaco.editor.defineTheme('ducky-light', {
    base: 'vs',
    inherit: true,
    rules: [],
    colors: { 'editor.background': '#ffffff' },
  });
  monaco.editor.defineTheme('ducky-dark', {
    base: 'vs-dark',
    inherit: true,
    rules: [],
    colors: { 'editor.background': '#0a0a0a' },
  });
}

export function CodeEditor({
  value,
  onChange,
  onCursorLine,
  suggestion,
  highlight,
  onAcceptSuggestion,
  onDismissSuggestion,
  dark,
}: CodeEditorProps) {
  const editorRef = useRef<MonacoEditor | null>(null);
  const monacoRef = useRef<Monaco | null>(null);
  const decorationsRef = useRef<string[]>([]);
  const zoneRef = useRef<string | null>(null);
  const hasSuggestionKey = useRef<{ set: (v: boolean) => void } | null>(null);
  const latest = useRef({ suggestion, onCursorLine, onAcceptSuggestion, onDismissSuggestion });
  latest.current = { suggestion, onCursorLine, onAcceptSuggestion, onDismissSuggestion };
  const [mounted, setMounted] = useState(false);

  // Edits through Monaco rather than the value prop, so undo works and the cursor follows.
  const acceptSuggestion = (editor: MonacoEditor, monaco: Monaco) => {
    const { suggestion: accepted } = latest.current;
    const model = editor.getModel();
    if (!accepted || !model) return;
    const { lineNumber, replaceBlank, text } = placeSuggestion(
      model.getValue(monaco.editor.EndOfLinePreference.LF),
      accepted
    );
    const endCol = model.getLineMaxColumn(lineNumber);
    editor.pushUndoStop();
    editor.executeEdits('ducky', [
      {
        range: new monaco.Range(lineNumber, replaceBlank ? 1 : endCol, lineNumber, endCol),
        text: replaceBlank ? text : `\n${text}`,
      },
    ]);
    editor.pushUndoStop();
    const lastLine = lineNumber + text.split('\n').length - (replaceBlank ? 1 : 0);
    editor.setPosition({ lineNumber: lastLine, column: model.getLineMaxColumn(lastLine) });
    latest.current.onAcceptSuggestion(accepted);
  };

  const handleMount: OnMount = (editor, monaco) => {
    editorRef.current = editor;
    monacoRef.current = monaco;
    hasSuggestionKey.current = editor.createContextKey<boolean>('duckyHasSuggestion', false);
    editor.addCommand(
      monaco.KeyCode.Tab,
      () => acceptSuggestion(editor, monaco),
      'duckyHasSuggestion'
    );
    editor.addCommand(
      monaco.KeyCode.Escape,
      () => latest.current.onDismissSuggestion(),
      'duckyHasSuggestion'
    );
    editor.onDidChangeCursorPosition((e) => latest.current.onCursorLine(e.position.lineNumber));
    latest.current.onCursorLine(editor.getPosition()?.lineNumber ?? 1);
    setMounted(true);
  };

  // Render the ghost line and the highlighted line.
  useEffect(() => {
    const editor = editorRef.current;
    const monaco = monacoRef.current;
    if (!editor || !monaco) return;

    const decorations: Parameters<MonacoEditor['deltaDecorations']>[1] = [];

    editor.changeViewZones((acc) => {
      if (zoneRef.current) acc.removeZone(zoneRef.current);
      zoneRef.current = null;
    });

    if (suggestion) {
      const { lineNumber, replaceBlank, text } = placeSuggestion(value, suggestion);
      if (replaceBlank) {
        // The blank line may hold whitespace. Put the ghost text after it, minus the
        // indentation the line already has, in its own decoration: Monaco drops `after`
        // text on a zero-width whole-line decoration.
        const endCol = editor.getModel()?.getLineMaxColumn(lineNumber) ?? 1;
        const ghost = text.slice(Math.min(endCol - 1, text.length - text.trimStart().length));
        decorations.push({
          range: new monaco.Range(lineNumber, 1, lineNumber, endCol),
          options: { isWholeLine: true, className: 'ducky-ghost-line' },
        });
        decorations.push({
          range: new monaco.Range(lineNumber, endCol, lineNumber, endCol),
          options: {
            after: { content: ghost + '   Tab', inlineClassName: 'ducky-ghost-text' },
            showIfCollapsed: true,
          },
        });
      } else {
        const node = document.createElement('div');
        node.className = 'ducky-ghost-zone';
        node.style.lineHeight = `${editor.getOption(monaco.editor.EditorOption.lineHeight)}px`;
        node.textContent = text;
        const hint = document.createElement('span');
        hint.className = 'ducky-ghost-hint';
        hint.textContent = '   Tab to insert, Esc to dismiss';
        node.appendChild(hint);
        editor.changeViewZones((acc) => {
          zoneRef.current = acc.addZone({
            afterLineNumber: lineNumber,
            heightInLines: 1,
            domNode: node,
          });
        });
      }
      editor.revealLineInCenterIfOutsideViewport(lineNumber);
    }

    if (highlight) {
      const line = Math.min(Math.max(highlight.line, 1), editor.getModel()?.getLineCount() ?? 1);
      decorations.push({
        range: new monaco.Range(line, 1, line, editor.getModel()?.getLineMaxColumn(line) ?? 1),
        options: {
          isWholeLine: true,
          className: 'ducky-highlight-line',
          glyphMarginClassName: 'ducky-highlight-glyph',
          hoverMessage: highlight.note ? { value: highlight.note } : undefined,
          after: highlight.note
            ? { content: `   ${highlight.note}`, inlineClassName: 'ducky-highlight-note' }
            : undefined,
        },
      });
      editor.revealLineInCenterIfOutsideViewport(line);
    }

    decorationsRef.current = editor.deltaDecorations(decorationsRef.current, decorations);
    hasSuggestionKey.current?.set(Boolean(suggestion));
  }, [mounted, suggestion, highlight, value]);

  return (
    <Editor
      height="100%"
      loading={<Spinner className="text-muted-foreground" />}
      defaultLanguage="javascript"
      value={value}
      theme={dark ? 'ducky-dark' : 'ducky-light'}
      beforeMount={defineThemes}
      onChange={(v) => onChange(v ?? '')}
      onMount={handleMount}
      options={{
        fontSize: 14,
        fontFamily: 'var(--font-commit-mono), ui-monospace, monospace',
        minimap: { enabled: false },
        scrollBeyondLastLine: false,
        glyphMargin: true,
        tabSize: 2,
        padding: { top: 12 },
        ariaLabel: 'Code editor',
        renderLineHighlight: 'line',
        automaticLayout: true,
      }}
    />
  );
}
