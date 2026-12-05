#!/usr/bin/env node
// @ts-check
// Install (or remove) the Work Monitor hooks in the settings files of harnesses with a hook system.
// Usage: node monitor/install-hooks.js [claude|codex|gemini|opencode ...] [--uninstall]   (no name = claude)
// Settings paths and events come from each adapter's `hook` field (CLAUDE_SETTINGS, GEMINI_SETTINGS, CODEX_HOME override them).
// OpenCode has no command hooks: its JS plugin is copied to <config>/opencode/plugins/work-monitor/ instead.
// Idempotent; keeps every other setting and hook; writes a backup next to each settings file first.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { HARNESSES } = require('./lib/harnesses');

const HOOK = path.join(__dirname, 'hooks', 'harness-hook.js').replace(/\\/g, '/');
const MARK = 'harness-hook.js';
const OPENCODE_PLUGIN = path.join(__dirname, 'hooks', 'opencode-plugin.js');
const OPENCODE_RECORDER = path.join(__dirname, 'lib', 'hook-event.js');
const uninstall = process.argv.includes('--uninstall');
const names = process.argv.slice(2).filter((a) => !a.startsWith('--'));
if (!names.length) names.push('claude');

/** @typedef {{ hooks?: Array<Record<string, any>> }} HookGroup a settings.json entry: { matcher?, hooks: [{ command, ... }] } */

// OpenCode has no command hooks: install its JS plugin as a directory under the global
// plugins folder. Only that directory is touched; opencode.jsonc and other plugins stay as they are.
/**
 * @param {NodeJS.ProcessEnv} env
 * @param {string} home
 */
function installOpencode(env, home) {
  const dir = path.join(env.XDG_CONFIG_HOME || path.join(home, '.config'), 'opencode', 'plugins', 'work-monitor');
  if (uninstall) {
    fs.rmSync(dir, { recursive: true, force: true });
    console.log(`Removed Work Monitor plugin for opencode (${dir})`);
    return;
  }
  fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync(OPENCODE_PLUGIN, path.join(dir, 'index.js'));
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ hookEvent: OPENCODE_RECORDER }, null, 2) + '\n');
  console.log(`Installed Work Monitor plugin for opencode in ${dir}`);
  console.log('OpenCode: khởi động lại opencode để nạp plugin');
}

for (const name of names) {
  if (name === 'opencode') {
    installOpencode(process.env, os.homedir());
    continue;
  }
  const hook = HARNESSES[name] && HARNESSES[name].hook;
  if (!hook) {
    console.error(`Harness ${name} không có hook`);
    process.exitCode = 1;
    continue;
  }
  const file = hook.file(process.env, os.homedir());
  const command = `node "${HOOK}" ${name}`;
  const marks = [MARK, ...(hook.legacyMarks || [])];
  /** @param {Record<string, any>} h */
  const isOurs = (h) => marks.some((m) => String(h.command || '').includes(m));

  /** @type {Record<string, any>} the settings file is user JSON: only its hooks key is read here */
  let settings = {};
  if (fs.existsSync(file)) {
    settings = JSON.parse(fs.readFileSync(file, 'utf8'));
    fs.copyFileSync(file, `${file}.bak-work-monitor`);
  }
  settings.hooks = settings.hooks || {};

  const events = Object.keys(hook.events);
  for (const event of events) {
    // Drop our previous entries (if any, including legacy ones), keep everyone else's.
    const groups = /** @type {HookGroup[]} */ (settings.hooks[event] || [])
      .map((g) => ({ ...g, hooks: (g.hooks || []).filter((h) => !isOurs(h)) }))
      .filter((g) => g.hooks.length > 0);
    if (!uninstall) groups.push({ hooks: [{ ...(hook.extra || {}), type: 'command', command, timeout: hook.timeout }] });
    if (groups.length) settings.hooks[event] = groups;
    else delete settings.hooks[event];
  }
  if (!Object.keys(settings.hooks).length) delete settings.hooks;

  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(settings, null, 2) + '\n');
  console.log(`${uninstall ? 'Removed' : 'Installed'} Work Monitor hooks for ${name} (${events.join(', ')}) in ${file}`);
  if (name === 'codex' && !uninstall) console.log('Codex: mở codex và duyệt hook bằng /hooks trước khi nó chạy');
}
