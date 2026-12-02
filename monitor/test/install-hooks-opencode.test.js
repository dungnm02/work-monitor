'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { pathToFileURL } = require('url');

const INSTALL = path.join(__dirname, '..', 'install-hooks.js');
const PLUGIN = path.join(__dirname, '..', 'hooks', 'opencode-plugin.js');

function tmpDir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'wm-')); }
function fakeRepo(branch) {
  const root = tmpDir();
  fs.mkdirSync(path.join(root, '.git'));
  fs.writeFileSync(path.join(root, '.git', 'HEAD'), `ref: refs/heads/${branch}\n`);
  return root;
}
function readEvents(file) {
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse) : [];
}
async function waitFor(check, ms = 5000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.fail('timed out waiting for the plugin to record events');
}

test('opencode installer copies the plugin into a temp config dir, stays idempotent, leaves other plugins alone', () => {
  const xdg = tmpDir();
  const env = { ...process.env, XDG_CONFIG_HOME: xdg };
  const plugins = path.join(xdg, 'opencode', 'plugins');
  const other = path.join(plugins, 'other');
  fs.mkdirSync(other, { recursive: true });
  fs.writeFileSync(path.join(other, 'index.js'), 'export default {}\n');

  execFileSync(process.execPath, [INSTALL, 'opencode'], { env });
  execFileSync(process.execPath, [INSTALL, 'opencode'], { env });

  const dir = path.join(plugins, 'work-monitor');
  assert.deepEqual(fs.readdirSync(plugins).sort(), ['other', 'work-monitor']);
  assert.deepEqual(fs.readdirSync(dir).sort(), ['config.json', 'index.js'], 'no duplicate files after a second install');
  assert.match(fs.readFileSync(path.join(dir, 'index.js'), 'utf8'), /export default plugin/);
  const config = JSON.parse(fs.readFileSync(path.join(dir, 'config.json'), 'utf8'));
  assert.equal(config.hookEvent, path.join(__dirname, '..', 'lib', 'hook-event.js'));
  assert.ok(fs.existsSync(config.hookEvent), 'the recorder path written by the installer exists');
  assert.equal(fs.readFileSync(path.join(other, 'index.js'), 'utf8'), 'export default {}\n', 'other plugin untouched');

  execFileSync(process.execPath, [INSTALL, 'opencode', '--uninstall'], { env });
  assert.equal(fs.existsSync(dir), false);
  assert.equal(fs.existsSync(path.join(other, 'index.js')), true);
});

test('opencode plugin: prompt -> prompt, permission.asked -> waiting, session.step.ended (stop) and session.idle -> stop', async () => {
  const root = fakeRepo('feature/ABC-301-opencode');
  const events = path.join(tmpDir(), 'events.jsonl');
  const previous = process.env.WORK_MONITOR_EVENTS;
  process.env.WORK_MONITOR_EVENTS = events;
  try {
    // Import a .mjs copy so Node loads it as ESM without the typeless-package warning;
    // config.json makes it use the recorder path exactly like an installed plugin.
    const dir = tmpDir();
    fs.copyFileSync(PLUGIN, path.join(dir, 'plugin.mjs'));
    fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ hookEvent: path.join(__dirname, '..', 'lib', 'hook-event.js') }));
    const { default: plugin } = await import(pathToFileURL(path.join(dir, 'plugin.mjs')).href);
    let onPrompt = null;
    const ctx = {
      location: { directory: root },
      session: { hook: async (name, fn) => { if (name === 'prompt') onPrompt = fn; } },
      event: {
        subscribe: async function* () {
          // Shapes observed on 2.4.3: V2 events carry `location` and `data`.
          yield { type: 'permission.asked', location: { directory: root }, data: { sessionID: 'ses_1', action: 'shell' } };
          yield { type: 'session.step.ended', location: { directory: root }, data: { sessionID: 'ses_1', finish: 'tool-calls' } };
          yield { type: 'session.step.ended', location: { directory: root }, data: { sessionID: 'ses_1', finish: 'stop' } };
          yield { type: 'session.idle', location: { directory: root }, data: { sessionID: 'ses_1' } };
        },
      },
    };
    const cleanup = await plugin.setup(ctx);
    assert.equal(typeof onPrompt, 'function');
    onPrompt({ sessionID: 'ses_1' });

    await waitFor(() => readEvents(events).length === 4);
    cleanup();

    const out = readEvents(events);
    const byEvent = Object.fromEntries(out.map((e) => [e.event, e]));
    assert.deepEqual(Object.keys(byEvent).sort(), ['prompt', 'stop', 'waiting']);
    assert.equal(byEvent.prompt.task, 'ABC-301');
    assert.equal(byEvent.prompt.source, 'opencode-plugin');
    assert.equal(byEvent.waiting.permission, true);
    assert.equal(byEvent.waiting.message, 'shell');
    assert.equal(byEvent.stop.task, 'ABC-301');
    assert.equal(out.filter((e) => e.event === 'stop').length, 2, 'step.ended(stop) and the session.idle alias both record stop');
  } finally {
    if (previous === undefined) delete process.env.WORK_MONITOR_EVENTS;
    else process.env.WORK_MONITOR_EVENTS = previous;
  }
});
