import { describe, expect, it } from 'vitest';
import {
  htmlToPlainText,
  normalizeLanguageName,
  parseGraphqlQuestion,
  parseLeetCodeRunResult,
  parseLeetCodeSlug,
} from '../src/shared/leetcode-parser';

describe('parseLeetCodeSlug', () => {
  it('extracts problem slug from standard and sub-tab URLs', () => {
    expect(parseLeetCodeSlug('/problems/two-sum/')).toBe('two-sum');
    expect(parseLeetCodeSlug('/problems/Reverse-Linked-List/description/')).toBe('reverse-linked-list');
    expect(parseLeetCodeSlug('https://leetcode.com/problems/merge-k-sorted-lists/submissions/123/')).toBe(
      'merge-k-sorted-lists'
    );
    expect(parseLeetCodeSlug('/problemset/all/')).toBeNull();
  });
});

describe('htmlToPlainText', () => {
  it('strips html tags, decodes entities, and preserves readable newlines', () => {
    const html = `<p>Given an array <code>nums</code> &amp; target &le; 10<sup>4</sup> &ldquo;valid&rdquo; &ndash; ok&#128077;.</p><pre><strong>Input:</strong> nums = [2,7,11,15]\n<strong>Output:</strong> [0,1]</pre>`;
    expect(htmlToPlainText(html)).toBe(
      'Given an array nums & target <= 10^4 "valid" - ok👍.\nInput: nums = [2,7,11,15]\nOutput: [0,1]'
    );
  });
});

describe('parseGraphqlQuestion', () => {
  it('parses LeetCode GraphQL question payload', () => {
    const parsed = parseGraphqlQuestion({
      data: {
        question: {
          questionFrontendId: '206',
          title: 'Reverse Linked List',
          titleSlug: 'reverse-linked-list',
          difficulty: 'Easy',
          content: '<p>Reverse a singly linked list.</p>',
        },
      },
    });
    expect(parsed).toEqual({
      problemId: 'reverse-linked-list',
      title: '206. Reverse Linked List',
      difficulty: 'Easy',
      statement: 'Reverse a singly linked list.',
    });
  });
  it('parses batched Apollo array GraphQL question payloads', () => {
    const parsed = parseGraphqlQuestion([
      {
        data: {
          question: {
            questionFrontendId: '1',
            title: 'Two Sum',
            titleSlug: 'two-sum',
            difficulty: 'Easy',
            content: '<p>Find two indices.</p>',
          },
        },
      },
    ]);
    expect(parsed).toEqual({
      problemId: 'two-sum',
      title: '1. Two Sum',
      difficulty: 'Easy',
      statement: 'Find two indices.',
    });
  });
});

describe('normalizeLanguageName', () => {
  it('normalizes LeetCode toolbar and Monaco language names', () => {
    expect(normalizeLanguageName('Python3')).toBe('python3');
    expect(normalizeLanguageName('C++')).toBe('cpp');
    expect(normalizeLanguageName('Go')).toBe('golang');
    expect(normalizeLanguageName('TypeScript')).toBe('typescript');
  });
});

describe('parseLeetCodeRunResult', () => {
  it('returns null while execution is still pending', () => {
    expect(parseLeetCodeRunResult({ state: 'STARTED' })).toBeNull();
  });

  it('extracts failing cases from Run (interpret_solution) check payload', () => {
    const result = parseLeetCodeRunResult(
      {
        state: 'SUCCESS',
        status_msg: 'Wrong Answer',
        compare_result: '101',
        code_answer: ['[0,1]', '[1,1]', '[0,1]'],
        expected_code_answer: ['[0,1]', '[1,2]', '[0,1]'],
        std_output_list: ['', 'debug: 6', ''],
      },
      ['[2,7,11,15]\n9', '[3,2,4]\n6', '[3,3]\n6']
    );

    expect(result).toEqual({
      passed: 2,
      total: 3,
      status: 'Wrong Answer',
      failures: [
        {
          input: '[3,2,4]\n6',
          expected: '[1,2]',
          actual: '[1,1]',
          error: undefined,
          stdout: 'debug: 6',
        },
      ],
    });
  });

  it('splits single multi-line data_input string across multiple testcases evenly', () => {
    const result = parseLeetCodeRunResult(
      {
        state: 'SUCCESS',
        status_msg: 'Wrong Answer',
        compare_result: '101',
        code_answer: ['[0,1]', '[1,1]', '[0,1]'],
        expected_code_answer: ['[0,1]', '[1,2]', '[0,1]'],
      },
      ['[2,7,11,15]\n9\n[3,2,4]\n6\n[3,3]\n6']
    );
    expect(result?.failures[0]?.input).toBe('[3,2,4]\n6');
  });

  it('handles compile errors as fatalError', () => {
    const result = parseLeetCodeRunResult({
      state: 'SUCCESS',
      status_msg: 'Compile Error',
      full_compile_error: 'Line 3: SyntaxError: expected :',
      total_testcases: 3,
    });
    expect(result).toEqual({
      passed: 0,
      total: 3,
      status: 'Compile Error',
      fatalError: 'Line 3: SyntaxError: expected :',
      failures: [],
    });
  });

  it('handles Submit failure payloads', () => {
    const result = parseLeetCodeRunResult({
      state: 'SUCCESS',
      status_msg: 'Wrong Answer',
      total_correct: 42,
      total_testcases: 63,
      last_testcase: '[1,2,3]',
      expected_output: '6',
      code_output: '5',
    });
    expect(result).toEqual({
      passed: 42,
      total: 63,
      status: 'Wrong Answer',
      failures: [
        {
          input: '[1,2,3]',
          expected: '6',
          actual: '5',
          error: undefined,
          stdout: undefined,
        },
      ],
    });
  });
});

describe('run result size', () => {
  it('clips huge values so the result fits in one RPC response', () => {
    const big = 'x'.repeat(50_000);
    const run = parseLeetCodeRunResult({
      state: 'SUCCESS',
      status_msg: 'Wrong Answer',
      total_correct: 1,
      total_testcases: 2,
      last_testcase: big,
      expected_output: big,
      code_output: big,
    });
    expect(run?.failures).toHaveLength(1);
    expect(JSON.stringify(run).length).toBeLessThan(15_000);
  });
});
