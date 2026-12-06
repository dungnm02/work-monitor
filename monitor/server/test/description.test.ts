import assert from 'node:assert/strict';
import test from 'node:test';
import { descriptionSections, missingFields } from '../src/board/description.ts';
import type { Sections, SubtaskKind } from '../src/board/description.ts';

const base = (over: Partial<Sections> = {}): Sections => ({
  what: null,
  why: null,
  analyze: null,
  ba: null,
  ui: null,
  design: null,
  pr: null,
  ...over,
});

const fieldsOf = (kind: SubtaskKind, sections: Sections, ctx: Parameters<typeof missingFields>[2] = {}) =>
  missingFields(kind, sections, ctx).map((m) => m.field);

test('descriptionSections: Jira wiki *bold* headings, related documents and PR', () => {
  const s = descriptionSections([
    '*What needs to be done:*',
    'Add the ⚠ chip on the card',
    '',
    '*Why it must be done:*',
    'The board must show missing fields',
    'Second line',
    '',
    '*Analyze:*',
    'Analysis body',
    '',
    '*Related documents:*',
    '- BA: https://confluence.example/wiki/ba',
    '* UI: https://confluence.example/wiki/ui',
    '- Design:',
    'https://confluence.example/wiki/design',
    '',
    '*PR:*',
    'https://github.com/acme/app/pull/7',
  ].join('\n'));
  assert.equal(s.what, 'Add the ⚠ chip on the card');
  assert.equal(s.why, 'The board must show missing fields\nSecond line');
  assert.equal(s.analyze, 'Analysis body');
  assert.equal(s.ba, 'https://confluence.example/wiki/ba');
  assert.equal(s.ui, 'https://confluence.example/wiki/ui');
  assert.equal(s.design, 'https://confluence.example/wiki/design');
  assert.equal(s.pr, 'https://github.com/acme/app/pull/7');
});

test('descriptionSections: markdown **bold**, h3., # and plain headings; need/needs', () => {
  const s = descriptionSections([
    '**What need to be done:**',
    'A',
    'h3. Why it must be done',
    'B',
    '# Analyze:',
    'C',
    'Related documents',
    'BA: ba',
    'UI: ui',
    'Design: design',
    '**PR:**',
    'https://github.com/acme/app/pull/8',
  ].join('\n'));
  assert.equal(s.what, 'A');
  assert.equal(s.why, 'B');
  assert.equal(s.analyze, 'C');
  assert.equal(s.ba, 'ba');
  assert.equal(s.ui, 'ui');
  assert.equal(s.design, 'design');
  assert.equal(s.pr, 'https://github.com/acme/app/pull/8');

  const plain = descriptionSections('What needs to be done\nbody\nPR:\nhttps://github.com/acme/app/pull/9');
  assert.equal(plain.what, 'body');
  assert.equal(plain.pr, 'https://github.com/acme/app/pull/9');
});

test('descriptionSections: absent heading is null, empty heading is "", values are trimmed', () => {
  const s = descriptionSections('**What needs to be done:**\n\n**PR:**');
  assert.equal(s.what, '');
  assert.equal(s.pr, '');
  assert.equal(s.why, null);
  assert.equal(s.analyze, null);
  assert.equal(s.design, null, 'Design without Related documents stays absent');

  assert.equal(descriptionSections('  PR:   https://x/pull/1  ').pr, 'https://x/pull/1');

  for (const value of [null, undefined, 42, {}, { type: 'paragraph' }, ['x']]) {
    assert.deepEqual(descriptionSections(value), base(), String(value));
  }
});

test('descriptionSections: BA/UI/Design lines with and without bullets, multi-line items', () => {
  const s = descriptionSections([
    'Related documents:',
    'BA: https://x/wiki/ba',
    'more BA text',
    '* UI: https://x/wiki/ui',
    '**Design:** https://x/wiki/design',
    '- other note',
    '- Design extra',
  ].join('\n'));
  assert.equal(s.ba, 'https://x/wiki/ba\nmore BA text');
  assert.equal(s.ui, 'https://x/wiki/ui');
  assert.equal(s.design, 'https://x/wiki/design', 'a non-item bullet does not overwrite the item');
  assert.equal(s.what, null);
});

test('descriptionSections: ADF headings, paragraphs, bullet list and link marks', () => {
  const adf = {
    type: 'doc',
    content: [
      { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'What needs to be done' }] },
      {
        type: 'paragraph',
        content: [
          { type: 'text', text: 'Ship ' },
          { type: 'text', text: 'the parser', marks: [{ type: 'link', attrs: { href: 'https://jira.example/browse/WM-1' } }] },
        ],
      },
      { type: 'heading', content: [{ type: 'text', text: 'Related documents' }] },
      {
        type: 'bulletList',
        content: [
          {
            type: 'listItem',
            content: [{
              type: 'paragraph',
              content: [
                { type: 'text', text: 'BA: ' },
                {
                  type: 'text',
                  text: 'https://confluence.example/wiki/ba',
                  marks: [{ type: 'link', attrs: { href: 'https://confluence.example/wiki/ba' } }],
                },
              ],
            }],
          },
          { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'UI: https://confluence.example/wiki/ui' }] }] },
        ],
      },
      { type: 'heading', content: [{ type: 'text', text: 'PR' }] },
      {
        type: 'paragraph',
        content: [{
          type: 'text',
          text: 'https://github.com/acme/app/pull/9',
          marks: [{ type: 'link', attrs: { href: 'https://github.com/acme/app/pull/9' } }],
        }],
      },
    ],
  };
  const s = descriptionSections(adf);
  assert.equal(s.what, 'Ship the parser https://jira.example/browse/WM-1', 'link href is appended');
  assert.equal(s.ba, 'https://confluence.example/wiki/ba', 'a link that is its own text is not duplicated');
  assert.equal(s.ui, 'https://confluence.example/wiki/ui');
  assert.equal(s.pr, 'https://github.com/acme/app/pull/9');
});

test('missingFields: Analyze needs What/Why/Analyze/BA/UI; N/A is allowed only for BA/UI', () => {
  assert.deepEqual(missingFields('analyze', base({ what: 'w', why: 'y', analyze: 'a', ba: 'N/A', ui: 'n/a' })), []);

  const all = missingFields('analyze', base());
  assert.deepEqual(all.map((m) => m.field), ['what', 'why', 'analyze', 'ba', 'ui']);
  assert.ok(all.every((m) => m.level === 'warn'));
  assert.equal(all[0]?.reason, 'Thiếu What (việc cần làm)');

  assert.deepEqual(
    fieldsOf('analyze', base({ what: 'N/A', why: 'y', analyze: 'a', ba: 'x', ui: 'y' })),
    ['what'],
    'N/A alone does not fill What',
  );
});

test('missingFields: Design needs a link; N/A only at size S; What/Why fall back to Analyze', () => {
  const fallback = base({ what: 'from analyze', why: 'because' });
  assert.deepEqual(missingFields('design', base({ design: 'https://confluence.example/wiki/d' }), { fallback }), []);

  const bad = missingFields('design', base({ design: 'see the doc' }), { fallback });
  assert.deepEqual(bad.map((m) => m.field), ['design']);
  assert.match(bad[0]?.reason ?? '', /không phải link/);

  assert.deepEqual(fieldsOf('design', base({ design: 'N/A' }), { fallback, size: 'M' }), ['design']);
  assert.deepEqual(missingFields('design', base({ design: 'N/A' }), { fallback, size: 'S' }), []);

  assert.deepEqual(
    missingFields('design', base({ design: 'https://example.com/d' }), { fallback, confluenceHost: () => false }),
    [],
    'the Confluence host is only checked on a review-design card',
  );

  assert.deepEqual(fieldsOf('design', base({ design: 'https://x/d' })), ['what', 'why'], 'no fallback -> What/Why missing');
});

test('missingFields: Implement needs a PR link; What/Why fall back to Analyze', () => {
  const fallback = base({ what: 'w', why: 'y' });
  assert.deepEqual(missingFields('implement', base({ pr: 'https://github.com/acme/app/pull/1' }), { fallback }), []);

  assert.deepEqual(missingFields('implement', base({ what: 'w', why: 'y' })), [
    { field: 'pr', level: 'warn', reason: 'Thiếu PR (link pull request)' },
  ]);
  const bad = missingFields('implement', base({ what: 'w', why: 'y', pr: 'branch feat/x' }));
  assert.equal(bad[0]?.reason, 'PR không phải link');

  assert.deepEqual(
    fieldsOf('implement', base({ pr: 'https://github.com/acme/app/pull/1' })),
    ['what', 'why'],
    'plain text without a fallback is missing What/Why',
  );
});

test('missingFields: Self test and any other phase id only need What/Why', () => {
  assert.deepEqual(fieldsOf('selftest', base()), ['what', 'why']);
  assert.deepEqual(fieldsOf('plan', base({ design: null, pr: null })), ['what', 'why']);
  assert.deepEqual(missingFields('selftest', base(), { fallback: base({ what: 'w', why: 'y' }) }), []);
  assert.deepEqual(fieldsOf('selftest', base({ what: 'w' })), ['why'], 'only the empty one is reported');
});

test('missingFields: Review design blocks without a readable Confluence link', () => {
  const ok = base({ what: 'w', why: 'y', design: 'https://corp.atlassian.net/wiki/spaces/X/pages/1' });
  assert.deepEqual(missingFields('review-design', ok, { confluenceHost: (u) => u.includes('corp.atlassian.net') }), []);

  assert.deepEqual(missingFields('review-design', base({ what: 'w', why: 'y' })), [
    { field: 'design', level: 'block', reason: 'Thiếu Design (link Confluence)' },
  ]);
  assert.deepEqual(missingFields('review-design', base({ what: 'w', why: 'y', design: 'the design doc' })), [
    { field: 'design', level: 'block', reason: 'Design không phải link Confluence đọc được' },
  ]);
  assert.equal(
    missingFields('review-design', ok, { confluenceHost: () => false })[0]?.reason,
    'Design không phải link Confluence đọc được',
  );

  assert.deepEqual(
    fieldsOf('review-design', base({ design: 'https://x/wiki/1' }), { fallback: base({ what: 'w', why: 'y' }) }),
    ['what', 'why'],
    'fallback does not apply to review cards',
  );
});

test('missingFields: Review code blocks without a PR-shaped link', () => {
  const passes = (pr: string) => missingFields('review-code', base({ what: 'w', why: 'y', pr }));
  assert.deepEqual(passes('https://github.com/acme/app/pull/3'), [], 'GitHub /pull/');
  assert.deepEqual(passes('https://gitlab.example/group/app/-/merge_requests/4'), [], 'GitLab /merge_requests/');
  assert.deepEqual(passes('https://bitbucket.example/proj/app/pull-requests/5'), [], 'Bitbucket /pull-requests/');

  assert.deepEqual(missingFields('review-code', base({ what: 'w', why: 'y' })), [
    { field: 'pr', level: 'block', reason: 'Thiếu PR (link pull request)' },
  ]);
  assert.deepEqual(missingFields('review-code', base({ what: 'w', why: 'y', pr: 'https://github.com/acme/app' })), [
    { field: 'pr', level: 'block', reason: 'PR không phải link pull request' },
  ]);

  const empty = missingFields('review-code', base());
  assert.deepEqual(empty.map((m) => [m.field, m.level]), [['what', 'warn'], ['why', 'warn'], ['pr', 'block']]);
});
