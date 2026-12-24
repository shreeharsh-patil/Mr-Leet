import type { CompactFailure, CompactRun } from './types';

export interface ParsedQuestionMeta {
  problemId: string;
  title: string;
  difficulty?: string;
  statement?: string;
}

export function parseLeetCodeSlug(urlOrPath: string): string | null {
  const match = urlOrPath.match(/\/problems\/([a-z0-9-]+)(?:\/|$|\?)/i);
  return match ? match[1].toLowerCase() : null;
}

const NAMED_ENTITIES: Record<string, string> = {
  '&nbsp;': ' ',
  '&lt;': '<',
  '&gt;': '>',
  '&amp;': '&',
  '&quot;': '"',
  '&#39;': "'",
  '&apos;': "'",
  '&le;': '<=',
  '&ge;': '>=',
  '&ne;': '!=',
  '&minus;': '-',
  '&times;': '*',
  '&plusmn;': '+-',
  '&divide;': '/',
  '&ldquo;': '"',
  '&rdquo;': '"',
  '&lsquo;': "'",
  '&rsquo;': "'",
  '&ndash;': '-',
  '&mdash;': '--',
  '&hellip;': '...',
  '&rarr;': '->',
};

function safeCodePoint(cp: number, fallback: string): string {
  return Number.isInteger(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : fallback;
}

export function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&#(\d+);/g, (raw, dec) => safeCodePoint(Number(dec), raw))
    .replace(/&#x([0-9a-f]+);/gi, (raw, hex) => safeCodePoint(parseInt(hex, 16), raw))
    .replace(
      /&(nbsp|lt|gt|amp|quot|#39|apos|le|ge|ne|minus|times|plusmn|divide|ldquo|rdquo|lsquo|rsquo|ndash|mdash|hellip|rarr);/gi,
      (entity) => NAMED_ENTITIES[entity.toLowerCase()] ?? entity
    );
}

export function htmlToPlainText(html: string): string {
  if (!html) return '';
  let text = html
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<sup>(.*?)<\/sup>/gi, '^$1')
    .replace(/<sub>(.*?)<\/sub>/gi, '_$1')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|pre|li|h[1-6]|tr)>/gi, '\n')
    .replace(/<li[^>]*>/gi, '- ')
    .replace(/<[^>]+>/g, '');

  text = decodeHtmlEntities(text);
  return text
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function parseGraphqlQuestion(payload: unknown): ParsedQuestionMeta | null {
  if (!payload || typeof payload !== 'object') return null;
  if (Array.isArray(payload)) {
    for (const item of payload) {
      const parsed = parseGraphqlQuestion(item);
      if (parsed) return parsed;
    }
    return null;
  }
  const root = payload as Record<string, unknown>;
  const data = (root.data && typeof root.data === 'object' ? root.data : root) as Record<
    string,
    unknown
  >;
  const q = (data.question ?? data.problem) as Record<string, unknown> | undefined;
  if (!q || typeof q !== 'object') return null;

  const slug = typeof q.titleSlug === 'string' ? q.titleSlug.toLowerCase() : '';
  const rawTitle = typeof q.title === 'string' ? q.title.trim() : '';
  if (!slug && !rawTitle) return null;

  const fid =
    typeof q.questionFrontendId === 'string' || typeof q.questionFrontendId === 'number'
      ? String(q.questionFrontendId).trim()
      : '';
  const title = fid && rawTitle && !rawTitle.startsWith(`${fid}.`) ? `${fid}. ${rawTitle}` : rawTitle || slug;
  const difficulty = typeof q.difficulty === 'string' ? q.difficulty : undefined;
  const content = typeof q.content === 'string' ? htmlToPlainText(q.content) : undefined;

  return {
    problemId: slug || rawTitle.toLowerCase().replace(/\s+/g, '-'),
    title,
    difficulty,
    statement: content,
  };
}

export function normalizeLanguageName(raw: string | undefined | null): string {
  if (!raw) return 'javascript';
  const cleaned = raw.trim().toLowerCase();
  const aliases: Record<string, string> = {
    'c++': 'cpp',
    'python 3': 'python3',
    python3: 'python3',
    python: 'python',
    javascript: 'javascript',
    typescript: 'typescript',
    java: 'java',
    'c#': 'csharp',
    csharp: 'csharp',
    go: 'golang',
    golang: 'golang',
    rust: 'rust',
  };
  return aliases[cleaned] ?? cleaned;
}

const MAX_FIELD_CHARS = 600;
const MAX_ERROR_CHARS = 1500;

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

/** Run results travel over LiveKit RPC, which rejects payloads above 15 KB. */
function clipRun(run: CompactRun): CompactRun {
  return {
    ...run,
    fatalError: run.fatalError && clip(run.fatalError, MAX_ERROR_CHARS),
    failures: run.failures.map((f) => ({
      input: clip(f.input, MAX_FIELD_CHARS),
      expected: clip(f.expected, MAX_FIELD_CHARS),
      actual: clip(f.actual, MAX_FIELD_CHARS),
      error: f.error && clip(f.error, MAX_ERROR_CHARS),
      stdout: f.stdout && clip(f.stdout, MAX_FIELD_CHARS),
    })),
  };
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((item) => (item == null ? '' : String(item)));
}

/**
 * Normalizes LeetCode `/submissions/detail/<id>/check/` payloads (both Run and Submit)
 * into Ducky's CompactRun format.
 */
export function parseLeetCodeRunResult(
  payload: unknown,
  inputCases: string[] = []
): CompactRun | null {
  const run = readRunResult(payload, inputCases);
  return run && clipRun(run);
}

function readRunResult(payload: unknown, inputCases: string[]): CompactRun | null {
  if (!payload || typeof payload !== 'object') return null;
  const p = payload as Record<string, unknown>;
  if (p.state !== 'SUCCESS') return null;

  const status = typeof p.status_msg === 'string' ? p.status_msg : undefined;
  const compileError =
    (typeof p.full_compile_error === 'string' && p.full_compile_error) ||
    (typeof p.compile_error === 'string' && p.compile_error) ||
    '';
  const runtimeError =
    (typeof p.full_runtime_error === 'string' && p.full_runtime_error) ||
    (typeof p.runtime_error === 'string' && p.runtime_error) ||
    '';

  const compareResult = typeof p.compare_result === 'string' ? p.compare_result : '';
  const codeAnswer = asStringArray(p.code_answer);
  const expectedAnswer = asStringArray(p.expected_code_answer);
  const stdOutputList = asStringArray(p.std_output_list);

  const rawTotal =
    typeof p.total_testcases === 'number'
      ? p.total_testcases
      : compareResult.length || Math.max(codeAnswer.length, expectedAnswer.length);
  const rawPassed =
    typeof p.total_correct === 'number'
      ? p.total_correct
      : compareResult
        ? [...compareResult].filter((c) => c === '1').length
        : status === 'Accepted'
          ? rawTotal
          : 0;

  if (compileError) {
    return {
      passed: 0,
      total: rawTotal,
      status: status || 'Compile Error',
      fatalError: compileError.trim(),
      failures: [],
    };
  }

  const failures: CompactFailure[] = [];

  if (compareResult || codeAnswer.length > 0 || expectedAnswer.length > 0) {
    const count = Math.max(compareResult.length, codeAnswer.length, expectedAnswer.length);
    let resolvedInputs = inputCases;
    if (resolvedInputs.length === 1 && count > 1) {
      const lines = resolvedInputs[0].replace(/\r\n/g, '\n').replace(/\n+$/, '').split('\n');
      if (lines.length >= count && lines.length % count === 0) {
        const perCase = lines.length / count;
        resolvedInputs = Array.from({ length: count }, (_, idx) =>
          lines.slice(idx * perCase, (idx + 1) * perCase).join('\n')
        );
      }
    }
    for (let i = 0; i < count; i++) {
      const ok = compareResult
        ? compareResult[i] === '1'
        : codeAnswer[i] === expectedAnswer[i];
      if (!ok) {
        failures.push({
          input: resolvedInputs[i] ?? `Case ${i + 1}`,
          expected: expectedAnswer[i] ?? '',
          actual: codeAnswer[i] ?? '',
          error: runtimeError && failures.length === 0 ? runtimeError.trim() : undefined,
          stdout: stdOutputList[i] ? stdOutputList[i].trim() : undefined,
        });
      }
      if (failures.length >= 3) break;
    }
  } else if (status !== 'Accepted') {
    const lastInput =
      typeof p.input_formatted === 'string'
        ? p.input_formatted
        : typeof p.last_testcase === 'string'
          ? p.last_testcase
          : '';
    const expected = typeof p.expected_output === 'string' ? p.expected_output : '';
    const actual = typeof p.code_output === 'string' ? p.code_output : '';
    const stdout = typeof p.std_output === 'string' ? p.std_output.trim() : undefined;
    if (lastInput || expected || actual || runtimeError) {
      failures.push({
        input: lastInput || 'Testcase',
        expected,
        actual,
        error: runtimeError ? runtimeError.trim() : undefined,
        stdout: stdout || undefined,
      });
    }
  }

  if (runtimeError && failures.length === 0) {
    return {
      passed: rawPassed,
      total: rawTotal,
      status: status || 'Runtime Error',
      fatalError: runtimeError.trim(),
      failures: [],
    };
  }

  return {
    passed: rawPassed,
    total: rawTotal,
    status,
    failures,
  };
}
