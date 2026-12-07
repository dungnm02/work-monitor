import test from 'node:test';
import assert from 'node:assert/strict';
import { importantQuestions } from '../src/docs/decisions.ts';

test('importantQuestions: one question per top-level item of the first alert, continuation lines joined', () => {
  const doc = [
    '# Phân tích',
    '',
    '> [!IMPORTANT]',
    '> - Q1 có dùng cache không?',
    '>   Giả định: có, TTL 5 phút.',
    '> - Q2 có cần đăng nhập SSO?',
    '> - Q3 có đổi API?',
    '',
    '## Chi tiết',
    '> [!IMPORTANT]',
    '> - câu này thuộc alert thứ hai',
  ].join('\n');
  assert.deepEqual(importantQuestions(doc), [
    { id: 'q1', text: 'Q1 có dùng cache không? Giả định: có, TTL 5 phút.' },
    { id: 'q2', text: 'Q2 có cần đăng nhập SSO?' },
    { id: 'q3', text: 'Q3 có đổi API?' },
  ]);
});

test('importantQuestions: ordered items and text before the items', () => {
  const doc = '> [!IMPORTANT] Cần bạn chọn:\n> 1. Dùng bảng giá cũ?\n> 2. Gửi BA?';
  assert.deepEqual(importantQuestions(doc), [
    { id: 'q1', text: 'Dùng bảng giá cũ?' },
    { id: 'q2', text: 'Gửi BA?' },
  ]);
});

test('importantQuestions: a quote without items is one question with its whole text', () => {
  const doc = '> [!IMPORTANT] Có dùng cache không?\n> Giả định: có. Sai thì: chậm.';
  assert.deepEqual(importantQuestions(doc), [{ id: 'q1', text: 'Có dùng cache không? Giả định: có. Sai thì: chậm.' }]);
});

test('importantQuestions: no alert, or an alert with nothing in it, gives no questions', () => {
  assert.deepEqual(importantQuestions('# Doc\n\n> [!WARNING]\n> - rủi ro'), []);
  assert.deepEqual(importantQuestions('> [!IMPORTANT]\n\n## Chi tiết'), []);
});
