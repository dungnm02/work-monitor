'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const HOOK = path.join(__dirname, '..', 'hooks', 'claude-hook.js'); // compat entry, same as harness-hook.js claude
const HARNESS_HOOK = path.join(__dirname, '..', 'hooks', 'harness-hook.js');
const INSTALL = path.join(__dirname, '..', 'install-hooks.js');

function tmpDir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'wm-')); }
function fakeRepo(branch) {
  const root = tmpDir();
  fs.mkdirSync(path.join(root, '.git'));
  fs.writeFileSync(path.join(root, '.git', 'HEAD'), `ref: refs/heads/${branch}\n`);
  fs.mkdirSync(path.join(root, 'src'));
  return root;
}
function readEvents(eventsFile) {
  return fs.existsSync(eventsFile) ? fs.readFileSync(eventsFile, 'utf8').trim().split('\n').map(JSON.parse) : [];
}
function runHook(input, eventsFile) {
  execFileSync(process.execPath, [HOOK], { input: JSON.stringify(input), env: { ...process.env, WORK_MONITOR_EVENTS: eventsFile } });
  return readEvents(eventsFile);
}
// Runs hooks/harness-hook.js <name>; returns what it printed on stdout and the events it wrote.
function runHarnessHook(name, input, eventsFile) {
  const stdout = execFileSync(process.execPath, [HARNESS_HOOK, name], { input: JSON.stringify(input), env: { ...process.env, WORK_MONITOR_EVENTS: eventsFile } });
  return { stdout: stdout.toString(), events: readEvents(eventsFile) };
}
const handlerCount = (settings, event) => (settings.hooks[event] || []).flatMap((g) => g.hooks).filter((h) => /hook\.js/.test(h.command)).length;

test('hook logs task events from a sub-folder of a task branch', () => {
  const root = fakeRepo('feature/ABC-101-login');
  const events = path.join(tmpDir(), 'events.jsonl');
  const out = runHook({ hook_event_name: 'UserPromptSubmit', cwd: path.join(root, 'src'), session_id: 's1' }, events);
  assert.equal(out.length, 1);
  assert.equal(out[0].task, 'ABC-101');
  assert.equal(out[0].event, 'prompt', 'neutral name, not the Claude hook name');
  assert.equal(out[0].repo, path.basename(root));
  assert.equal(out[0].root, root, 'git root, so the board finds .agent-work from a sub-folder');
});

test('hook maps a permission Notification to waiting with permission:true', () => {
  const root = fakeRepo('feature/ABC-103-perm');
  const events = path.join(tmpDir(), 'events.jsonl');
  const [ev] = runHook({ hook_event_name: 'Notification', cwd: root, message: 'Claude needs your permission to use Bash' }, events);
  assert.equal(ev.event, 'waiting');
  assert.equal(ev.permission, true);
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
  assert.match(s.hooks.Stop[1].hooks[0].command, /harness-hook\.js" claude$/);
  assert.ok(fs.existsSync(settings + '.bak-work-monitor'));
  execFileSync(process.execPath, [INSTALL, '--uninstall'], { env });
  s = JSON.parse(fs.readFileSync(settings, 'utf8'));
  assert.deepEqual(s.hooks, { Stop: [other] });
});

test('installer migrates an old claude-hook.js handler to one harness-hook.js handler per event', () => {
  const settings = path.join(tmpDir(), 'settings.json');
  const other = { hooks: [{ type: 'command', command: 'echo other' }] };
  const legacy = { hooks: [{ type: 'command', command: 'node "C:/old/hooks/claude-hook.js"', timeout: 10 }] };
  fs.writeFileSync(settings, JSON.stringify({ hooks: { Stop: [other, legacy], UserPromptSubmit: [legacy] } }));
  execFileSync(process.execPath, [INSTALL], { env: { ...process.env, CLAUDE_SETTINGS: settings } });
  const s = JSON.parse(fs.readFileSync(settings, 'utf8'));
  assert.equal(handlerCount(s, 'Stop'), 1, 'legacy handler replaced, not doubled');
  assert.equal(handlerCount(s, 'UserPromptSubmit'), 1);
  assert.equal(handlerCount(s, 'Notification'), 1);
  assert.equal(s.hooks.Stop[0].hooks[0].command, 'echo other', 'other hook kept');
  assert.equal(s.hooks.UserPromptSubmit.some((g) => g.hooks.some((h) => h.command.includes('claude-hook.js'))), false);
});

test('claude through harness-hook.js prints nothing on stdout', () => {
  const root = fakeRepo('feature/ABC-105-claude');
  const events = path.join(tmpDir(), 'events.jsonl');
  const { stdout, events: out } = runHarnessHook('claude', { hook_event_name: 'Stop', cwd: root }, events);
  assert.equal(stdout, '');
  assert.equal(out.length, 1);
  assert.equal(out[0].source, 'claude-hook');
});

test('gemini: BeforeAgent -> prompt, stdout is exactly {}', () => {
  const root = fakeRepo('feature/ABC-104-gemini');
  const events = path.join(tmpDir(), 'events.jsonl');
  const { stdout, events: out } = runHarnessHook('gemini', { hook_event_name: 'BeforeAgent', cwd: root }, events);
  assert.equal(stdout, '{}');
  assert.equal(out.length, 1);
  assert.equal(out[0].event, 'prompt');
  assert.equal(out[0].source, 'gemini-hook');
});

test('gemini: ToolPermission Notification -> waiting with permission:true; AfterAgent -> stop with status', () => {
  const root = fakeRepo('feature/ABC-104-gemini');
  fs.mkdirSync(path.join(root, '.agent-work', 'ABC-104'), { recursive: true });
  fs.writeFileSync(path.join(root, '.agent-work', 'ABC-104', 'status.jsonl'), '{"skill":"code-implementer","status":"done","step":"P9"}\n');
  const events = path.join(tmpDir(), 'events.jsonl');
  runHarnessHook('gemini', { hook_event_name: 'Notification', notification_type: 'ToolPermission', message: 'Allow?', cwd: root }, events);
  runHarnessHook('gemini', { hook_event_name: 'AfterAgent', cwd: root }, events);
  const [perm, stop] = readEvents(events);
  assert.equal(perm.event, 'waiting');
  assert.equal(perm.permission, true);
  assert.equal(stop.event, 'stop');
  assert.equal(stop.status.step, 'P9');
});

test('codex: PermissionRequest -> waiting with permission:true, stdout {}', () => {
  const root = fakeRepo('feature/ABC-107-codex');
  const events = path.join(tmpDir(), 'events.jsonl');
  const { stdout, events: out } = runHarnessHook('codex', { hook_event_name: 'PermissionRequest', cwd: root }, events);
  assert.equal(stdout, '{}');
  assert.equal(out.length, 1);
  assert.equal(out[0].event, 'waiting');
  assert.equal(out[0].permission, true);
  assert.equal(out[0].source, 'codex-hook');
});

test('unknown harness and unknown event: no events written, exit 0', () => {
  const root = fakeRepo('feature/ABC-108-unknown');
  const events = path.join(tmpDir(), 'events.jsonl');
  const cursor = runHarnessHook('cursor', { hook_event_name: 'Stop', cwd: root }, events);
  assert.equal(cursor.stdout, '');
  assert.equal(cursor.events.length, 0);
  const unknownEvent = runHarnessHook('gemini', { hook_event_name: 'PreToolUse', cwd: root }, events);
  assert.equal(unknownEvent.events.length, 0);
});

test('installer gemini: one handler per event, idempotent, --uninstall removes them', () => {
  const settings = path.join(tmpDir(), 'settings.json');
  const env = { ...process.env, GEMINI_SETTINGS: settings };
  execFileSync(process.execPath, [INSTALL, 'gemini'], { env });
  execFileSync(process.execPath, [INSTALL, 'gemini'], { env });
  let s = JSON.parse(fs.readFileSync(settings, 'utf8'));
  for (const event of ['BeforeAgent', 'Notification', 'AfterAgent']) {
    const handlers = s.hooks[event].flatMap((g) => g.hooks);
    assert.equal(handlers.length, 1, `${event} has one handler`);
    const h = handlers[0];
    assert.equal(h.name, 'work-monitor');
    assert.equal(h.type, 'command');
    assert.equal(h.timeout, 10000);
    assert.match(h.command, /harness-hook\.js" gemini$/);
  }
  execFileSync(process.execPath, [INSTALL, 'gemini', '--uninstall'], { env });
  s = JSON.parse(fs.readFileSync(settings, 'utf8'));
  assert.equal(s.hooks, undefined);
});

test('installer codex: writes hooks.json under CODEX_HOME', () => {
  const home = tmpDir();
  execFileSync(process.execPath, [INSTALL, 'codex'], { env: { ...process.env, CODEX_HOME: home } });
  const s = JSON.parse(fs.readFileSync(path.join(home, 'hooks.json'), 'utf8'));
  for (const event of ['UserPromptSubmit', 'PermissionRequest', 'Stop']) {
    const [h] = s.hooks[event].flatMap((g) => g.hooks);
    assert.equal(h.timeout, 10);
    assert.match(h.command, /harness-hook\.js" codex$/);
  }
});

test('installer with an unknown harness exits non-zero and writes nothing', () => {
  const settings = path.join(tmpDir(), 'settings.json');
  const r = spawnSync(process.execPath, [INSTALL, 'cursor'], { env: { ...process.env, CLAUDE_SETTINGS: settings } });
  assert.notEqual(r.status, 0);
  assert.equal(fs.existsSync(settings), false);
});
