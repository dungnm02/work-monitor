#!/usr/bin/env node
// Install (or remove) the Work Monitor hooks in the global Claude Code settings.
// Usage: node monitor/install-hooks.js [--uninstall]
// Idempotent; keeps every other setting and hook; writes a backup next to the settings file first.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

const SETTINGS = process.env.CLAUDE_SETTINGS || path.join(os.homedir(), '.claude', 'settings.json');
const HOOK = path.join(__dirname, 'hooks', 'claude-hook.js').replace(/\\/g, '/');
const MARK = 'claude-hook.js';
const EVENTS = ['UserPromptSubmit', 'Stop', 'Notification'];
const uninstall = process.argv.includes('--uninstall');

let settings = {};
if (fs.existsSync(SETTINGS)) {
  settings = JSON.parse(fs.readFileSync(SETTINGS, 'utf8'));
  fs.copyFileSync(SETTINGS, `${SETTINGS}.bak-work-monitor`);
}
settings.hooks = settings.hooks || {};

for (const event of EVENTS) {
  // Drop our previous entries (if any), keep everyone else's.
  const groups = (settings.hooks[event] || [])
    .map((g) => ({ ...g, hooks: (g.hooks || []).filter((h) => !String(h.command || '').includes(MARK)) }))
    .filter((g) => g.hooks.length > 0);
  if (!uninstall) groups.push({ hooks: [{ type: 'command', command: `node "${HOOK}"`, timeout: 10 }] });
  if (groups.length) settings.hooks[event] = groups;
  else delete settings.hooks[event];
}
if (!Object.keys(settings.hooks).length) delete settings.hooks;

fs.mkdirSync(path.dirname(SETTINGS), { recursive: true });
fs.writeFileSync(SETTINGS, JSON.stringify(settings, null, 2) + '\n');
console.log(`${uninstall ? 'Removed' : 'Installed'} Work Monitor hooks (${EVENTS.join(', ')}) in ${SETTINGS}`);
