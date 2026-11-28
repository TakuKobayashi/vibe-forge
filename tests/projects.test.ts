import assert from 'node:assert/strict';
import { test } from 'node:test';
import { projectInput } from '../src/shared/projects';

const project = {
  title: '  テスト用の案件  ',
  description: '  概要  ',
  category: 'Webアプリ',
  budget: 10000,
  deadline: '2028-02-29',
};

test('project input trims text and preserves integer yen and ISO dates', () => {
  assert.deepEqual(projectInput.parse(project), {
    ...project,
    title: 'テスト用の案件',
    description: '概要',
  });
});

test('project input rejects blank text, unsupported categories, invalid budgets and invalid dates', () => {
  for (const invalid of [
    { title: ' ' },
    { description: '' },
    { category: 'other' },
    { budget: 0 },
    { budget: 1.5 },
    { budget: '10000' },
    { budget: Number.MAX_SAFE_INTEGER + 1 },
    { deadline: '2027-02-29' },
    { deadline: '2028/02/29' },
  ]) {
    assert.equal(
      projectInput.safeParse({ ...project, ...invalid }).success,
      false,
    );
  }
});
