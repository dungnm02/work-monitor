// Work Monitor plugin for OpenCode (V2 plugin API, observed on OpenCode 2.4.3).
// Maps OpenCode events to the board's neutral events and records them through
// monitor/lib/hook-event.js — the same helper monitor/hooks/harness-hook.js uses.
//
// Events seen live on 2.4.3 (`opencode run`):
//   prompt                          ctx.session.hook('prompt')
//   session.step.ended + stop       -> stop  (end of the turn; `finish: "stop"`;
//                                      intermediate steps end with "tool-calls")
//   permission.asked                -> waiting
// `session.idle` is in the 2.4.3 types but was not emitted in `run`; kept as an alias.
// `permission.updated` is kept as a legacy alias for older builds.
// Events arrive as { type, location, data }; older builds used `properties`.
//
// Install: node monitor/install-hooks.js opencode. The installer copies this file to
// <opencode config>/plugins/work-monitor/index.js and writes config.json next to it.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));

// Absolute path to the shared recorder. The installer writes it in config.json;
// running from the repo falls back to the sibling lib/ folder.
function recorderPath() {
  try {
    const config = JSON.parse(fs.readFileSync(path.join(HERE, 'config.json'), 'utf8'));
    if (typeof config.hookEvent === 'string' && fs.existsSync(config.hookEvent)) return config.hookEvent;
  } catch { /* not installed, or no config: try the repo layout */ }
  const local = path.resolve(HERE, '..', 'lib', 'hook-event.js');
  return fs.existsSync(local) ? local : null;
}

const RECORDER = recorderPath();

// One short-lived child per event keeps OpenCode's Bun process free of the monitor's
// CommonJS modules: on-disk require() is rejected inside the compiled binary (observed
// by the caveman plugin). Fire-and-forget: a hook must never block or break OpenCode.
export function post(event, { cwd, session, message, permission } = {}) {
  if (!RECORDER || !event) return;
  const payload = { source: 'opencode-plugin', event, cwd: cwd || process.cwd(), session };
  if (event === 'waiting') { payload.message = message; payload.permission = !!permission; }
  const code = 'require(process.argv[1]).recordHookEvent(JSON.parse(process.argv[2]))';
  try {
    const child = spawn(process.env.WORK_MONITOR_NODE || 'node', ['-e', code, RECORDER, JSON.stringify(payload)], {
      detached: true, stdio: 'ignore', windowsHide: true,
    });
    child.on('error', () => {});
    child.unref();
  } catch { /* never break the harness */ }
}

// V2 server event -> neutral event. Unknown types are ignored.
export function handleEvent(event, cwd) {
  if (!event) return;
  const data = event.data || event.properties || {};
  // Use the event's own location: one plugin instance receives events from every
  // open project, so its setup cwd may belong to another task.
  const dir = (event.location && event.location.directory) || cwd;
  if (event.type === 'session.step.ended' && data.finish === 'stop') {
    return post('stop', { cwd: dir, session: data.sessionID });
  }
  if (event.type === 'session.idle') return post('stop', { cwd: dir, session: data.sessionID });
  if (event.type === 'permission.asked' || event.type === 'permission.updated') {
    return post('waiting', {
      cwd: dir,
      session: data.sessionID,
      message: data.title || data.action || data.permission || 'permission',
      permission: true,
    });
  }
}

const plugin = {
  id: 'work-monitor',
  // Plugin.define() is only an identity helper in @opencode/plugin, so a plain
  // object avoids a dependency the monitor would have to install.
  async setup(ctx) {
    const cwd = ctx.location && ctx.location.directory;
    await ctx.session.hook('prompt', (event) => post('prompt', { cwd, session: event.sessionID }));

    const controller = new AbortController();
    (async () => {
      // No `types` filter: an unknown name is warned about by the server, and older
      // builds may still emit permission.updated.
      for await (const event of ctx.event.subscribe({ signal: controller.signal })) handleEvent(event, cwd);
    })().catch(() => { /* OpenCode is shutting down or the stream broke */ });

    return () => controller.abort();
  },
};

export default plugin;
