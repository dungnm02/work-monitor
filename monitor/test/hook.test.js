'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const HOOK = path.join(__dirname, '..', 'hooks', 'claude-hook.js');
const INSTALL = path.join(__dirname, '..', 'install-hooks.js');

function tmpDir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'wm-')); }
function fakeRepo(branch) {
  const root = tmpDir();
  fs.mkdirSync(path.join(root, '.git'));
  fs.writeFileSync(path.join(root, '.git', 'HEAD'), `ref: refs/heads/${branch}\n`);
  fs.mkdirSync(path.join(root, 'src'));
  return root;
}
function runHook(input, eventsFile) {
  execFileSync(process.execPath, [HOOK], { input: JSON.stringify(input), env: { ...process.env, WORK_MONITOR_EVENTS: eventsFile } });
  return fs.existsSync(eventsFile) ? fs.readFileSync(eventsFile, 'utf8').trim().split('\n').map(JSON.parse) : [];
}

test('hook logs task events from a sub-folder of a task branch', () => {
  const root = fakeRepo('feature/ABC-101-login');
  const events = path.join(tmpDir(), 'events.jsonl');
  const out = runHook({ hook_event_name: 'UserPromptSubmit', cwd: path.join(root, 'src'), session_id: 's1' }, events);
  assert.equal(out.length, 1);
  assert.equal(out[0].task, 'ABC-101');
  assert.equal(out[0].event, 'UserPromptSubmit');
  assert.equal(out[0].repo, path.basename(root));
  assert.equal(out[0].root, root, 'git root, so the board finds .agent-work from a sub-folder');
});

test('hook attaches the skill status on Stop', () => {
  const root = fakeRepo('feature/ABC-102-filter');
  fs.mkdirSync(path.join(root, '.agent-work', 'ABC-102'), { recursive: true });
  fs.writeFileSync(path.join(root, '.agent-work', 'ABC-102', 'status.jsonl'),
    '{"skill":"plan-writer","status":"done","step":"P5"}\n{"skill":"plan-writer","status":"needs-human","step":"P7","next":"Review PLAN.md"}\n');
  const events = path.join(tmpDir(), 'events.jsonl');
  const [ev] = runHook({ hook_event_name: 'Stop', cwd: root }, events);
  assert.equal(ev.status.step, 'P7');
  assert.ok(ev.statusMtime);
});

test('hook ignores non-task branches, bad input and unknown events — and always exits 0', () => {
  const events = path.join(tmpDir(), 'events.jsonl');
  assert.equal(runHook({ hook_event_name: 'Stop', cwd: fakeRepo('main') }, events).length, 0);
  assert.equal(runHook({ hook_event_name: 'PreToolUse', cwd: fakeRepo('feature/ABC-1') }, events).length, 0);
  execFileSync(process.execPath, [HOOK], { input: 'not json', env: { ...process.env, WORK_MONITOR_EVENTS: events } });
});

test('installer is idempotent, keeps other settings and hooks, and uninstalls cleanly', () => {
  const settings = path.join(tmpDir(), 'settings.json');
  const other = { matcher: 'Bash', hooks: [{ type: 'command', command: 'echo other' }] };
  fs.writeFileSync(settings, JSON.stringify({ model: 'opus', hooks: { Stop: [other] } }));
  const env = { ...process.env, CLAUDE_SETTINGS: settings };
  execFileSync(process.execPath, [INSTALL], { env });
  execFileSync(process.execPath, [INSTALL], { env });
  let s = JSON.parse(fs.readFileSync(settings, 'utf8'));
  assert.equal(s.model, 'opus');
  assert.equal(s.hooks.Stop.length, 2, 'other hook kept, ours added once');
  assert.equal(s.hooks.UserPromptSubmit.length, 1);
  assert.ok(fs.existsSync(settings + '.bak-work-monitor'));
  execFileSync(process.execPath, [INSTALL, '--uninstall'], { env });
  s = JSON.parse(fs.readFileSync(settings, 'utf8'));
  assert.deepEqual(s.hooks, { Stop: [other] });
});
