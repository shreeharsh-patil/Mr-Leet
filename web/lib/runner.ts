import type { Problem } from './problems';

export interface TestResult {
  index: number;
  passed: boolean;
  input: string;
  expected: string;
  actual: string;
  error?: string;
}

export interface RunSummary {
  problemId: string;
  /** The exact code that was tested, to tell whether the result still applies. */
  code: string;
  passed: number;
  total: number;
  results: TestResult[];
  /** Set when the code could not run at all (syntax error, timeout, missing function). */
  fatalError?: string;
  ranAt: number;
}

const TIMEOUT_MS = 3000;

// The worker evaluates user code in isolation so an infinite loop can't freeze the page.
const WORKER_SOURCE = `
self.onmessage = (e) => {
  const { code, functionName, tests, compare } = e.data;
  const fmt = (v) => { try { return JSON.stringify(v); } catch { return String(v); } };
  const norm = (v) => compare === 'sortedArray' && Array.isArray(v) ? [...v].sort((a, b) => a - b) : v;
  let fn;
  try {
    fn = new Function(code + '\\n;return typeof ' + functionName + " === 'function' ? " + functionName + ' : undefined;')();
  } catch (err) {
    self.postMessage({ fatalError: 'Code does not compile: ' + (err && err.message ? err.message : String(err)) });
    return;
  }
  if (typeof fn !== 'function') {
    self.postMessage({ fatalError: 'Function ' + functionName + ' was not found. Keep the original function name.' });
    return;
  }
  const results = tests.map((t, index) => {
    const input = t.args.map(fmt).join(', ');
    try {
      const args = JSON.parse(JSON.stringify(t.args));
      const actual = fn(...args);
      const passed = fmt(norm(actual)) === fmt(norm(t.expected));
      return { index, passed, input, expected: fmt(t.expected), actual: actual === undefined ? 'undefined' : fmt(actual) };
    } catch (err) {
      return { index, passed: false, input, expected: fmt(t.expected), actual: 'error', error: err && err.message ? err.message : String(err) };
    }
  });
  self.postMessage({ results });
};
`;

export function runTests(problem: Problem, code: string): Promise<RunSummary> {
  return new Promise((resolve) => {
    const blob = new Blob([WORKER_SOURCE], { type: 'application/javascript' });
    const url = URL.createObjectURL(blob);
    const worker = new Worker(url);
    const base = { problemId: problem.id, code, total: problem.tests.length, ranAt: Date.now() };

    const finish = (summary: RunSummary) => {
      clearTimeout(timer);
      worker.terminate();
      URL.revokeObjectURL(url);
      resolve(summary);
    };

    const timer = setTimeout(() => {
      finish({
        ...base,
        passed: 0,
        results: [],
        fatalError: `Timed out after ${TIMEOUT_MS / 1000}s. Is there an infinite loop?`,
      });
    }, TIMEOUT_MS);

    worker.onmessage = (e: MessageEvent<{ results?: TestResult[]; fatalError?: string }>) => {
      const results = e.data.results ?? [];
      finish({
        ...base,
        passed: results.filter((r) => r.passed).length,
        results,
        fatalError: e.data.fatalError,
      });
    };
    worker.onerror = (e) => {
      e.preventDefault();
      finish({ ...base, passed: 0, results: [], fatalError: e.message || 'Worker error' });
    };

    worker.postMessage({
      code,
      functionName: problem.functionName,
      tests: problem.tests,
      compare: problem.compare,
    });
  });
}
