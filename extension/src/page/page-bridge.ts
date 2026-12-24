import {
  normalizeLanguageName,
  parseGraphqlQuestion,
  parseLeetCodeRunResult,
  parseLeetCodeSlug,
  type ParsedQuestionMeta,
} from '../shared/leetcode-parser';
import { placeSuggestion } from '../shared/suggestion';
import {
  CONTENT_BRIDGE_SOURCE,
  PAGE_BRIDGE_SOURCE,
  type CompactRun,
  type ContentToPageMessage,
  type EditorSnapshot,
  type Highlight,
  type PageToContentMessage,
  type Suggestion,
} from '../shared/types';

interface MonacoDisposable {
  dispose(): void;
}

interface MonacoModel {
  getValue(): string;
  getLineCount(): number;
  getLineMaxColumn(lineNumber: number): number;
  getLanguageId?(): string;
  getOptions?(): { indentSize?: number; insertSpaces?: boolean };
}

interface MonacoEditor {
  getDomNode(): HTMLElement | null;
  getModel(): MonacoModel | null;
  getValue(): string;
  getPosition(): { lineNumber: number; column: number } | null;
  setPosition(pos: { lineNumber: number; column: number }): void;
  focus(): void;
  revealLineInCenterIfOutsideViewport(lineNumber: number): void;
  deltaDecorations(oldDecorations: string[], newDecorations: unknown[]): string[];
  changeViewZones(cb: (accessor: { addZone(z: unknown): string; removeZone(id: string): void }) => void): void;
  createContextKey<T>(key: string, defaultValue: T): { set(val: T): void };
  addCommand(keybinding: number, handler: () => void, context?: string): void;
  executeEdits(source: string, edits: unknown[]): boolean;
  getOption(id: number): number;
  getRawOptions?(): { readOnly?: boolean };
  onDidChangeModelContent(cb: () => void): MonacoDisposable;
  onDidChangeCursorPosition(cb: (e: { position: { lineNumber: number } }) => void): MonacoDisposable;
  onDidChangeModel(cb: () => void): MonacoDisposable;
  onDidChangeModelLanguage?(cb: () => void): MonacoDisposable;
}

interface MonacoNamespace {
  Range: new (startLine: number, startCol: number, endLine: number, endCol: number) => unknown;
  KeyCode: { Tab: number; Escape: number };
  editor: {
    getEditors(): MonacoEditor[];
    EditorOption: { lineHeight: number };
  };
}

declare global {
  interface Window {
    __duckyBridgeInstalled?: boolean;
    monaco?: MonacoNamespace;
    __NEXT_DATA__?: unknown;
  }
}

(() => {
  if (window.__duckyBridgeInstalled) return;
  window.__duckyBridgeInstalled = true;

  const questionCache = new Map<string, ParsedQuestionMeta>();
  const inputsBySubmissionId = new Map<string, string[]>();
  const completedSubmissionIds = new Set<string>();
  const initialSsrSlug: string | null = parseLeetCodeSlug(window.location.pathname);
  let latestRunInputs: string[] = [];
  let lastRun: CompactRun | null = null;
  let currentSlug: string | null = initialSsrSlug;

  let activeEditor: MonacoEditor | null = null;
  const boundEditors = new WeakSet<MonacoEditor>();
  const contextKeys = new WeakMap<MonacoEditor, { set(val: boolean): void }>();
  let editorDisposables: MonacoDisposable[] = [];
  let decorations: string[] = [];
  let viewZoneId: string | null = null;
  let currentSuggestion: Suggestion | null = null;
  let currentHighlight: Highlight | null = null;

  let pendingRunEntries: Array<{
    resolve: (run: CompactRun) => void;
    reject: (err: Error) => void;
  }> = [];
  let snapshotTimer: number | null = null;
  let navTimers: number[] = [];
  let lastEmittedKey = '';

  function mergeQuestionCache(meta: ParsedQuestionMeta) {
    const prev = questionCache.get(meta.problemId);
    if (!prev) {
      questionCache.set(meta.problemId, meta);
      return;
    }
    const prevHasNum = /^\d+\.\s/.test(prev.title);
    const nextHasNum = /^\d+\.\s/.test(meta.title);
    const title =
      nextHasNum || (!prevHasNum && meta.title && meta.title !== meta.problemId)
        ? meta.title
        : prev.title;
    questionCache.set(meta.problemId, {
      problemId: meta.problemId,
      title,
      difficulty: meta.difficulty || prev.difficulty,
      statement: meta.statement || prev.statement,
    });
  }

  function postToContent(msg: PageToContentMessage) {
    window.postMessage(msg, '*');
  }

  function injectMonacoStyles() {
    if (!document.head || document.getElementById('ducky-monaco-styles')) return;
    const style = document.createElement('style');
    style.id = 'ducky-monaco-styles';
    style.textContent = `
      .ducky-highlight-line {
        background: rgba(217, 119, 6, 0.12) !important;
      }
      .ducky-highlight-glyph {
        border-left: 3px solid #d97706;
        margin-left: 6px;
      }
      .ducky-highlight-note {
        color: #d97706 !important;
      }
      .ducky-ghost-line {
        background: rgba(127, 127, 127, 0.1) !important;
      }
      .ducky-ghost-text {
        color: rgba(127, 127, 127, 0.95) !important;
      }
      .ducky-ghost-zone {
        color: rgba(127, 127, 127, 0.95);
        background: rgba(127, 127, 127, 0.1);
        white-space: pre;
        pointer-events: none;
        padding-left: 2px;
      }
      .ducky-ghost-hint {
        color: rgba(127, 127, 127, 0.75);
        font-size: 11px;
      }
    `;
    document.head.appendChild(style);
  }

  function scanNextData() {
    try {
      const nextData = window.__NEXT_DATA__ as Record<string, unknown> | undefined;
      if (!nextData || typeof nextData !== 'object') return;
      const seen = new Set<unknown>();
      const walk = (node: unknown, depth: number) => {
        if (!node || typeof node !== 'object' || depth > 14 || seen.has(node)) return;
        seen.add(node);
        const parsed = parseGraphqlQuestion(node);
        if (parsed) {
          mergeQuestionCache(parsed);
        }
        if (Array.isArray(node)) {
          for (const item of node) walk(item, depth + 1);
        } else {
          for (const val of Object.values(node as Record<string, unknown>)) {
            walk(val, depth + 1);
          }
        }
      };
      walk(nextData, 0);
    } catch {
      // Ignore unexpected __NEXT_DATA__ shapes.
    }
  }

  function readDomTitle(slug: string | null): string {
    const selectors = [
      ...(slug ? [`a[href*="/problems/${slug}"].no-underline`, `a[href*="/problems/${slug}"]`] : []),
      '[data-cy="question-title"]',
      'div.text-title-large a',
      'a[href*="/problems/"].no-underline',
    ];
    for (const sel of selectors) {
      const el = document.querySelector(sel);
      if (!el) continue;
      if (slug && el instanceof HTMLAnchorElement) {
        const linkSlug = parseLeetCodeSlug(el.getAttribute('href') ?? '');
        if (linkSlug && linkSlug !== slug) continue;
      }
      const txt = el.textContent?.trim();
      if (txt) return txt;
    }
    const docTitle = document.title.replace(/\s*-\s*LeetCode.*$/i, '').trim();
    if (docTitle && docTitle.toLowerCase() !== 'leetcode') return docTitle;
    return slug ? slug.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()) : 'LeetCode';
  }

  function readDomDifficulty(): string | undefined {
    const candidates = document.querySelectorAll(
      '[class*="text-difficulty-"], [class*="text-olive"], [class*="text-yellow"], [class*="text-pink"]'
    );
    for (const el of candidates) {
      const text = el.textContent?.trim();
      if (text === 'Easy' || text === 'Medium' || text === 'Hard') {
        return text;
      }
    }
    return undefined;
  }

  function readDomStatement(slug: string | null): string | undefined {
    const desc =
      document.querySelector<HTMLElement>('[data-track-load="description_content"]') ??
      document.querySelector<HTMLElement>('div.elfjS');
    if (desc) {
      const raw = desc.innerText || desc.textContent || '';
      const cleaned = raw.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
      if (cleaned) return cleaned.slice(0, 4000);
    }
    if (slug && slug === initialSsrSlug) {
      const meta = document.querySelector('meta[name="description"]')?.getAttribute('content')?.trim();
      return meta || undefined;
    }
    return undefined;
  }

  const KNOWN_LEETCODE_LANGS = new Set([
    'c++',
    'cpp',
    'java',
    'python',
    'python3',
    'c',
    'c#',
    'csharp',
    'javascript',
    'typescript',
    'php',
    'swift',
    'kotlin',
    'dart',
    'go',
    'golang',
    'ruby',
    'scala',
    'rust',
    'racket',
    'erlang',
    'elixir',
  ]);

  function readDomLanguage(monacoLang?: string): string {
    const langBtns = document.querySelectorAll(
      '[data-e2e-locator="lang-select"], button[id*="headlessui-listbox-button"]'
    );
    for (const btn of langBtns) {
      const txt = btn.textContent?.trim();
      if (txt && txt.length < 24 && KNOWN_LEETCODE_LANGS.has(txt.toLowerCase())) {
        return normalizeLanguageName(txt);
      }
    }
    return normalizeLanguageName(monacoLang);
  }

  function findSolutionEditor(): MonacoEditor | null {
    const monaco = window.monaco;
    if (!monaco?.editor?.getEditors) return null;
    const editors = monaco.editor.getEditors();
    let best: MonacoEditor | null = null;
    let bestScore = -1;
    for (const ed of editors) {
      const dom = ed.getDomNode();
      if (!dom || !dom.isConnected) continue;
      const rect = dom.getBoundingClientRect();
      if (rect.width < 120 || rect.height < 80) continue;
      const lang = ed.getModel()?.getLanguageId?.() ?? '';
      if (lang === 'plaintext' && editors.length > 1) continue;
      const isReadOnly = ed.getRawOptions?.()?.readOnly === true;
      const area = rect.width * rect.height;
      const score = isReadOnly ? area : area + 10_000_000;
      if (score > bestScore) {
        bestScore = score;
        best = ed;
      }
    }
    return best;
  }

  function readDomEditorCode(): string {
    const viewLines = document.querySelectorAll('.monaco-editor .view-lines .view-line');
    if (viewLines.length === 0) return '';
    const sorted = [...viewLines].sort(
      (a, b) => parseFloat((a as HTMLElement).style.top || '0') - parseFloat((b as HTMLElement).style.top || '0')
    );
    return sorted.map((el) => (el.textContent ?? '').replace(/\u00a0/g, ' ')).join('\n');
  }

  function buildSnapshot(): EditorSnapshot {
    const slug = parseLeetCodeSlug(window.location.pathname) ?? 'leetcode-problem';
    const cached = questionCache.get(slug);
    const editor = activeEditor ?? findSolutionEditor();
    const model = editor?.getModel();
    const code = editor ? editor.getValue() : readDomEditorCode();
    const cursorLine = editor?.getPosition()?.lineNumber ?? 1;
    const language = readDomLanguage(model?.getLanguageId?.());

    return {
      problemId: slug,
      title: cached?.title || readDomTitle(slug),
      difficulty: cached?.difficulty || readDomDifficulty(),
      statement: cached?.statement || readDomStatement(slug),
      language,
      url: window.location.href,
      code,
      cursorLine,
      lastRun,
    };
  }

  function emitSnapshot(force = false) {
    const slug = parseLeetCodeSlug(window.location.pathname);
    if (!slug) return;
    const snap = buildSnapshot();
    const key = JSON.stringify(snap);
    if (!force && key === lastEmittedKey) return;
    lastEmittedKey = key;
    postToContent({
      source: PAGE_BRIDGE_SOURCE,
      type: 'EDITOR_SNAPSHOT',
      snapshot: snap,
    });
  }

  function scheduleSnapshot() {
    if (snapshotTimer !== null) window.clearTimeout(snapshotTimer);
    snapshotTimer = window.setTimeout(() => {
      snapshotTimer = null;
      emitSnapshot(false);
    }, 350);
  }

  function renderDecorations() {
    injectMonacoStyles();
    const editor = activeEditor;
    const monaco = window.monaco;
    if (!editor || !monaco) {
      postToContent({
        source: PAGE_BRIDGE_SOURCE,
        type: 'SUGGESTION_STATE',
        suggestion: currentSuggestion,
        highlight: currentHighlight,
      });
      return;
    }

    const nextDecorations: unknown[] = [];
    try {
      editor.changeViewZones((acc) => {
        if (viewZoneId) acc.removeZone(viewZoneId);
        viewZoneId = null;
      });
    } catch {
      viewZoneId = null;
    }

    const model = editor.getModel();
    const value = editor.getValue();

    if (currentSuggestion && model) {
      const opts = model.getOptions?.();
      const { lineNumber, replaceBlank, text } = placeSuggestion(value, currentSuggestion, {
        indentSize: opts?.indentSize,
        insertSpaces: opts?.insertSpaces,
      });
      if (replaceBlank) {
        const endCol = model.getLineMaxColumn(lineNumber);
        const ghost = text.slice(Math.min(endCol - 1, text.length - text.trimStart().length));
        nextDecorations.push({
          range: new monaco.Range(lineNumber, 1, lineNumber, endCol),
          options: { isWholeLine: true, className: 'ducky-ghost-line' },
        });
        nextDecorations.push({
          range: new monaco.Range(lineNumber, endCol, lineNumber, endCol),
          options: {
            after: { content: `${ghost}   Tab`, inlineClassName: 'ducky-ghost-text' },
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
          viewZoneId = acc.addZone({
            afterLineNumber: lineNumber,
            heightInLines: 1,
            domNode: node,
          });
        });
      }
      editor.revealLineInCenterIfOutsideViewport(lineNumber);
    }

    if (currentHighlight && model) {
      const line = Math.min(Math.max(currentHighlight.line, 1), model.getLineCount());
      nextDecorations.push({
        range: new monaco.Range(line, 1, line, model.getLineMaxColumn(line)),
        options: {
          isWholeLine: true,
          className: 'ducky-highlight-line',
          glyphMarginClassName: 'ducky-highlight-glyph',
          hoverMessage: currentHighlight.note ? { value: `${currentHighlight.note}` } : undefined,
          after: currentHighlight.note
            ? { content: `   ${currentHighlight.note}`, inlineClassName: 'ducky-highlight-note' }
            : undefined,
        },
      });
      editor.revealLineInCenterIfOutsideViewport(line);
    }

    decorations = editor.deltaDecorations(decorations, nextDecorations);
    contextKeys.get(editor)?.set(Boolean(currentSuggestion));
    postToContent({
      source: PAGE_BRIDGE_SOURCE,
      type: 'SUGGESTION_STATE',
      suggestion: currentSuggestion,
      highlight: currentHighlight,
    });
  }

  function acceptSuggestion() {
    if (!currentSuggestion) return;
    const editor = activeEditor;
    const monaco = window.monaco;
    const model = editor?.getModel();
    if (!editor || !monaco || !model) {
      // Fallback if Monaco global isn't exposed: copy line to clipboard and clear chip
      void navigator.clipboard?.writeText(currentSuggestion.code).catch(() => {});
      const acceptedCode = currentSuggestion.code;
      currentSuggestion = null;
      renderDecorations();
      postToContent({
        source: PAGE_BRIDGE_SOURCE,
        type: 'SUGGESTION_ACCEPTED',
        code: acceptedCode,
      });
      return;
    }

    const opts = model.getOptions?.();
    const { lineNumber, replaceBlank, text } = placeSuggestion(
      editor.getValue(),
      currentSuggestion,
      { indentSize: opts?.indentSize, insertSpaces: opts?.insertSpaces }
    );
    const maxCol = model.getLineMaxColumn(lineNumber);
    const range = replaceBlank
      ? new monaco.Range(lineNumber, 1, lineNumber, maxCol)
      : new monaco.Range(lineNumber, maxCol, lineNumber, maxCol);

    // Clear first: the edit fires a content change that would redraw the ghost line.
    const acceptedCode = currentSuggestion.code;
    currentSuggestion = null;
    editor.executeEdits('ducky', [{ range, text: replaceBlank ? text : `\n${text}` }]);
    const newLine = replaceBlank ? lineNumber : lineNumber + 1;
    editor.setPosition({ lineNumber: newLine, column: text.length + 1 });
    editor.focus();
    renderDecorations();
    postToContent({
      source: PAGE_BRIDGE_SOURCE,
      type: 'SUGGESTION_ACCEPTED',
      code: acceptedCode,
    });
    emitSnapshot(true);
  }

  function dismissSuggestion() {
    if (!currentSuggestion) return;
    currentSuggestion = null;
    renderDecorations();
  }

  function clearEditorOverlays(editor: MonacoEditor | null) {
    if (!editor) {
      decorations = [];
      viewZoneId = null;
      return;
    }
    try {
      if (decorations.length > 0) {
        editor.deltaDecorations(decorations, []);
      }
    } catch {
      // Ignore disposed editor.
    }
    try {
      if (viewZoneId) {
        const zoneToRemove = viewZoneId;
        editor.changeViewZones((acc) => {
          acc.removeZone(zoneToRemove);
        });
      }
    } catch {
      // Ignore disposed editor.
    }
    try {
      contextKeys.get(editor)?.set(false);
    } catch {
      // Ignore disposed editor.
    }
    decorations = [];
    viewZoneId = null;
  }

  function bindEditor(editor: MonacoEditor) {
    if (activeEditor === editor) return;
    clearEditorOverlays(activeEditor);
    for (const d of editorDisposables) d.dispose();
    editorDisposables = [];
    activeEditor = editor;

    const monaco = window.monaco;
    if (monaco && !boundEditors.has(editor)) {
      boundEditors.add(editor);
      const key = editor.createContextKey<boolean>('duckyHasSuggestion', false);
      contextKeys.set(editor, key);
      editor.addCommand(monaco.KeyCode.Tab, () => acceptSuggestion(), 'duckyHasSuggestion');
      editor.addCommand(monaco.KeyCode.Escape, () => dismissSuggestion(), 'duckyHasSuggestion');
    }

    editorDisposables.push(
      editor.onDidChangeModelContent(() => {
        const hadHighlight = currentHighlight !== null;
        currentHighlight = null;
        if (hadHighlight || currentSuggestion) renderDecorations();
        if (lastRun && !lastRun.stale) lastRun = { ...lastRun, stale: true };
        scheduleSnapshot();
      }),
      editor.onDidChangeCursorPosition(() => {
        scheduleSnapshot();
      }),
      editor.onDidChangeModel(() => {
        currentSuggestion = null;
        currentHighlight = null;
        renderDecorations();
        scheduleSnapshot();
      })
    );
    if (editor.onDidChangeModelLanguage) {
      editorDisposables.push(
        editor.onDidChangeModelLanguage(() => {
          scheduleSnapshot();
        })
      );
    }
    renderDecorations();
    emitSnapshot(true);
  }

  function ensureEditorBound() {
    const found = findSolutionEditor();
    if (found && found !== activeEditor) {
      bindEditor(found);
    }
  }

  function handleRunCompleted(run: CompactRun) {
    lastRun = run;
    const slug = parseLeetCodeSlug(window.location.pathname) ?? 'leetcode-problem';
    if (pendingRunEntries.length > 0) {
      const entries = pendingRunEntries;
      pendingRunEntries = [];
      for (const entry of entries) entry.resolve(run);
    }
    emitSnapshot(true);
    postToContent({
      source: PAGE_BRIDGE_SOURCE,
      type: 'TESTS_RUN',
      problemId: slug,
      run,
    });
  }

  function rejectPendingRuns(reason: string) {
    if (pendingRunEntries.length === 0) return;
    const entries = pendingRunEntries;
    pendingRunEntries = [];
    const err = new Error(reason);
    for (const entry of entries) entry.reject(err);
  }

  function triggerLeetCodeRun(): Promise<CompactRun> {
    const enabledRunBtn =
      document.querySelector<HTMLButtonElement>('button[data-e2e-locator="console-run-button"]') ??
      [...document.querySelectorAll<HTMLButtonElement>('button')].find(
        (btn) => btn.textContent?.trim() === 'Run' && !btn.disabled
      );

    if (!enabledRunBtn) {
      const disabledRunBtn = [...document.querySelectorAll<HTMLButtonElement>('button')].find(
        (btn) => btn.textContent?.trim() === 'Run' && btn.disabled
      );
      if (disabledRunBtn) {
        return Promise.reject(
          new Error('LeetCode Run button is currently disabled (tests may already be running)')
        );
      }
      return Promise.reject(new Error('Could not find the LeetCode Run button on this page'));
    }

    if (enabledRunBtn.disabled) {
      return Promise.reject(
        new Error('LeetCode Run button is currently disabled (tests may already be running)')
      );
    }

    return new Promise<CompactRun>((resolve, reject) => {
      const timer = window.setTimeout(() => {
        pendingRunEntries = pendingRunEntries.filter((e) => e !== entry);
        reject(new Error('Timed out waiting for LeetCode test run result'));
      }, 22000);

      const entry = {
        resolve: (run: CompactRun) => {
          window.clearTimeout(timer);
          resolve(run);
        },
        reject: (err: Error) => {
          window.clearTimeout(timer);
          reject(err);
        },
      };
      pendingRunEntries.push(entry);
      enabledRunBtn.click();
    });
  }

  function parseInputsFromRequestBody(body: unknown): string[] {
    if (typeof body !== 'string') return [];
    try {
      const parsed = JSON.parse(body) as Record<string, unknown>;
      if (Array.isArray(parsed.typed_data_list)) {
        return parsed.typed_data_list.map((x) => String(x));
      }
      if (typeof parsed.data_input === 'string') {
        return [parsed.data_input];
      }
    } catch {
      // Ignore non-JSON bodies.
    }
    return [];
  }

  function installFetchHook() {
    const origFetch = window.fetch.bind(window);
    window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const url = typeof input === 'string' ? input : input instanceof Request ? input.url : String(input);
      let requestInputsPromise: Promise<string[]> | null = null;
      if (url.includes('/interpret_solution/') || url.includes('/submit/')) {
        if (init?.body !== undefined) {
          const inputs = parseInputsFromRequestBody(init.body);
          if (inputs.length > 0) {
            latestRunInputs = inputs;
            requestInputsPromise = Promise.resolve(inputs);
          }
        } else if (input instanceof Request) {
          try {
            requestInputsPromise = input
              .clone()
              .text()
              .then((bodyText) => {
                const inputs = parseInputsFromRequestBody(bodyText);
                if (inputs.length > 0) latestRunInputs = inputs;
                return inputs;
              })
              .catch(() => []);
          } catch {
            // Ignore unreadable request clones.
          }
        }
      }

      const response = await origFetch(input, init);

      try {
        if (url.includes('/graphql')) {
          void response
            .clone()
            .json()
            .then((json) => {
              const meta = parseGraphqlQuestion(json);
              if (meta) {
                mergeQuestionCache(meta);
                if (meta.problemId === parseLeetCodeSlug(window.location.pathname)) {
                  emitSnapshot(true);
                }
              }
            })
            .catch(() => {});
        } else if (url.includes('/interpret_solution/') || url.includes('/submit/')) {
          if (!response.ok) {
            rejectPendingRuns(
              `LeetCode rejected test run (HTTP ${response.status}). Please wait a moment and try again.`
            );
          } else {
            void response
              .clone()
              .json()
              .then(async (json: Record<string, unknown>) => {
                const subId = json.interpret_id ?? json.submission_id;
                const reqInputs = requestInputsPromise ? await requestInputsPromise : [];
                const resolved = reqInputs.length > 0 ? reqInputs : latestRunInputs;
                if (subId && resolved.length > 0) {
                  inputsBySubmissionId.set(String(subId), resolved);
                  if (inputsBySubmissionId.size > 100) {
                    const oldest = inputsBySubmissionId.keys().next().value;
                    if (oldest !== undefined) inputsBySubmissionId.delete(oldest);
                  }
                }
              })
              .catch(() => {});
          }
        } else if (/\/submissions\/detail\/([^/]+)\/check\//.test(url)) {
          const match = url.match(/\/submissions\/detail\/([^/]+)\/check\//);
          const subId = match?.[1] ?? '';
          if (!response.ok) {
            rejectPendingRuns(`LeetCode test check failed (HTTP ${response.status}).`);
          } else {
            void response
              .clone()
              .json()
              .then((json: Record<string, unknown>) => {
                if (subId && completedSubmissionIds.has(subId)) return;
                if (json && (json.state === 'FAILURE' || json.state === 'ERROR')) {
                  if (subId) completedSubmissionIds.add(subId);
                  rejectPendingRuns('LeetCode could not finish running the tests.');
                  return;
                }
                const inputs = inputsBySubmissionId.get(subId) ?? latestRunInputs;
                const run = parseLeetCodeRunResult(json, inputs);
                if (run) {
                  if (subId) {
                    completedSubmissionIds.add(subId);
                    if (completedSubmissionIds.size > 100) {
                      const first = completedSubmissionIds.values().next().value;
                      if (first !== undefined) completedSubmissionIds.delete(first);
                    }
                  }
                  handleRunCompleted(run);
                }
              })
              .catch(() => {});
          }
        }
      } catch {
        // Never interfere with LeetCode's own fetch calls.
      }

      return response;
    };
  }

  function handleUrlChange() {
    const nextSlug = parseLeetCodeSlug(window.location.pathname);
    if (nextSlug === currentSlug) return;
    currentSlug = nextSlug;
    lastRun = null;
    lastEmittedKey = '';
    currentSuggestion = null;
    currentHighlight = null;
    rejectPendingRuns('Navigated away while test run was in progress');
    for (const id of navTimers) window.clearTimeout(id);
    navTimers = [];
    clearEditorOverlays(activeEditor);
    for (const d of editorDisposables) d.dispose();
    editorDisposables = [];
    activeEditor = null;
    postToContent({
      source: PAGE_BRIDGE_SOURCE,
      type: 'SUGGESTION_STATE',
      suggestion: null,
      highlight: null,
    });
    if (nextSlug) {
      navTimers.push(
        window.setTimeout(() => {
          if (parseLeetCodeSlug(window.location.pathname) !== nextSlug) return;
          ensureEditorBound();
          const snap = buildSnapshot();
          lastEmittedKey = JSON.stringify(snap);
          postToContent({
            source: PAGE_BRIDGE_SOURCE,
            type: 'PROBLEM_OPENED',
            snapshot: snap,
          });
        }, 650),
        window.setTimeout(() => {
          if (parseLeetCodeSlug(window.location.pathname) !== nextSlug) return;
          ensureEditorBound();
          emitSnapshot(false);
        }, 1400)
      );
    }
  }

  function installNavigationHook() {
    const origPush = history.pushState.bind(history);
    const origReplace = history.replaceState.bind(history);
    history.pushState = (...args) => {
      origPush(...args);
      handleUrlChange();
    };
    history.replaceState = (...args) => {
      origReplace(...args);
      handleUrlChange();
    };
    window.addEventListener('popstate', handleUrlChange);
  }

  window.addEventListener('message', async (ev: MessageEvent) => {
    if (ev.source !== window || !ev.data || typeof ev.data !== 'object') return;
    const msg = ev.data as ContentToPageMessage;
    if (msg.source !== CONTENT_BRIDGE_SOURCE) return;

    if (msg.type === 'REQUEST_STATE') {
      scanNextData();
      ensureEditorBound();
      emitSnapshot(true);
      return;
    }

    if (msg.type === 'ACCEPT_SUGGESTION') {
      acceptSuggestion();
      return;
    }

    if (msg.type === 'DISMISS_SUGGESTION') {
      dismissSuggestion();
      return;
    }

    if (msg.type === 'RPC_CALL') {
      const { requestId, method, payload } = msg;
      try {
        ensureEditorBound();
        if (method === 'ducky.suggestLine') {
          const line = Math.max(1, Math.round(Number(payload.line) || 1));
          const code =
            String(payload.code ?? '')
              .replace(/\r\n/g, '\n')
              .replace(/\r/g, '\n')
              .split('\n')
              .find((ln) => ln.trim().length > 0)
              ?.replace(/\s+$/, '') ?? '';
          if (!code.trim()) throw new Error('code is required');
          currentSuggestion = { line, code };
          renderDecorations();
          postToContent({ source: PAGE_BRIDGE_SOURCE, type: 'RPC_RESULT', requestId, ok: true, result: 'shown' });
        } else if (method === 'ducky.highlightLine') {
          const line = Math.max(1, Math.round(Number(payload.line) || 1));
          const note = String(payload.note ?? '');
          currentHighlight = { line, note };
          renderDecorations();
          postToContent({ source: PAGE_BRIDGE_SOURCE, type: 'RPC_RESULT', requestId, ok: true, result: 'highlighted' });
        } else if (method === 'ducky.clearMarks') {
          currentSuggestion = null;
          currentHighlight = null;
          renderDecorations();
          postToContent({ source: PAGE_BRIDGE_SOURCE, type: 'RPC_RESULT', requestId, ok: true, result: 'cleared' });
        } else if (method === 'ducky.runTests') {
          const run = await triggerLeetCodeRun();
          postToContent({
            source: PAGE_BRIDGE_SOURCE,
            type: 'RPC_RESULT',
            requestId,
            ok: true,
            result: JSON.stringify(run),
          });
        } else if (method === 'ducky.openProblem') {
          const problemId = String(payload.problemId ?? '').trim();
          const current = parseLeetCodeSlug(window.location.pathname);
          if (!problemId) throw new Error('problemId is required');
          if (problemId === current) {
            postToContent({
              source: PAGE_BRIDGE_SOURCE,
              type: 'RPC_RESULT',
              requestId,
              ok: true,
              result: buildSnapshot().title,
            });
          } else {
            postToContent({
              source: PAGE_BRIDGE_SOURCE,
              type: 'RPC_RESULT',
              requestId,
              ok: true,
              result: problemId,
            });
            window.location.href = `https://leetcode.com/problems/${encodeURIComponent(problemId)}/`;
          }
        }
      } catch (err) {
        postToContent({
          source: PAGE_BRIDGE_SOURCE,
          type: 'RPC_RESULT',
          requestId,
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
  });

  installFetchHook();
  installNavigationHook();
  window.addEventListener('DOMContentLoaded', () => {
    scanNextData();
    ensureEditorBound();
  });
  window.setInterval(() => {
    ensureEditorBound();
    if (parseLeetCodeSlug(window.location.pathname)) {
      emitSnapshot(false);
    }
  }, 1500);
})();
