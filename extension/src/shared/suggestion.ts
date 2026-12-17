import type { Suggestion } from './types';

export interface PlacementOptions {
  indentSize?: number;
  insertSpaces?: boolean;
}

export function detectIndentUnit(source: string, options?: PlacementOptions): string {
  if (options?.insertSpaces === false) return '\t';
  if (options?.indentSize && options.indentSize > 0) {
    return ' '.repeat(options.indentSize);
  }
  for (const line of source.split('\n')) {
    if (line.startsWith('\t')) return '\t';
    const match = line.match(/^( +)\S/);
    if (match) {
      const len = match[1].length;
      if (len === 2 || len === 4) return ' '.repeat(len);
    }
  }
  return '    ';
}

/**
 * Computes the target 1-based line, whether it replaces a blank line, and properly indented text.
 * Supports curly-brace languages (JS/TS/Java/C++/Go/Rust) and colon-indented languages (Python).
 */
export function placeSuggestion(
  source: string,
  suggestion: Suggestion,
  options?: PlacementOptions
): { lineNumber: number; replaceBlank: boolean; text: string } {
  const lines = source.replace(/\r\n/g, '\n').split('\n');
  const idx = Math.min(Math.max(suggestion.line || 1, 1), Math.max(lines.length, 1)) - 1;
  const target = lines[idx] ?? '';
  const replaceBlank = target.trim() === '';
  const unit = detectIndentUnit(source, options);

  let ref = replaceBlank ? idx - 1 : idx;
  while (ref >= 0 && lines[ref].trim() === '') ref--;
  const refLine = ref >= 0 ? lines[ref] : '';
  let indent = refLine.match(/^\s*/)?.[0] ?? '';

  const trimmedRef = refLine.trimEnd();
  if (trimmedRef.endsWith('{') || trimmedRef.endsWith(':')) {
    indent += unit;
  }

  const code = suggestion.code.replace(/\s+$/, '');
  const alreadyIndented = /^\s/.test(code);
  let text = alreadyIndented ? code : indent + code;

  if (!alreadyIndented && (code.startsWith('}') || code.startsWith(')') || code.startsWith(']'))) {
    if (indent.endsWith(unit)) {
      text = indent.slice(0, indent.length - unit.length) + code;
    }
  }

  return { lineNumber: idx + 1, replaceBlank, text };
}

export function applySuggestion(
  source: string,
  suggestion: Suggestion,
  options?: PlacementOptions
): { code: string; cursorLine: number; lineNumber: number; replaceBlank: boolean; text: string } {
  const lines = source.replace(/\r\n/g, '\n').split('\n');
  const { lineNumber, replaceBlank, text } = placeSuggestion(source, suggestion, options);
  if (replaceBlank) {
    lines[lineNumber - 1] = text;
  } else {
    lines.splice(lineNumber, 0, text);
  }
  return {
    code: lines.join('\n'),
    cursorLine: replaceBlank ? lineNumber : lineNumber + 1,
    lineNumber,
    replaceBlank,
    text,
  };
}
