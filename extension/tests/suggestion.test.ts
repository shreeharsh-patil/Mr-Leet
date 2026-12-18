import { describe, expect, it } from 'vitest';
import { applySuggestion, placeSuggestion } from '../src/shared/suggestion';

describe('placeSuggestion', () => {
  it('indents inside a Python def block using 4 spaces', () => {
    const src = 'class Solution:\n    def twoSum(self, nums, target):\n        ';
    const placed = placeSuggestion(src, { line: 3, code: 'seen = {}' });
    expect(placed).toEqual({
      lineNumber: 3,
      replaceBlank: true,
      text: '        seen = {}',
    });
  });

  it('adds one indent unit after a line ending with colon or brace', () => {
    const py = 'def solve(nums):\n    return 0';
    expect(placeSuggestion(py, { line: 1, code: 'seen = {}' })).toEqual({
      lineNumber: 1,
      replaceBlank: false,
      text: '    seen = {}',
    });

    const js = 'function twoSum(nums, target) {\n  return [];\n}';
    expect(placeSuggestion(js, { line: 1, code: 'const seen = new Map();' }, { indentSize: 2 })).toEqual({
      lineNumber: 1,
      replaceBlank: false,
      text: '  const seen = new Map();',
    });
  });

  it('applies suggestion cleanly into source', () => {
    const src = 'function solve(x) {\n\n}';
    const res = applySuggestion(src, { line: 2, code: 'return x * 2;' }, { indentSize: 2 });
    expect(res.code).toBe('function solve(x) {\n  return x * 2;\n}');
    expect(res.cursorLine).toBe(2);
  });
});
