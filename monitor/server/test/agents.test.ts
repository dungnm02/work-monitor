import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { listAgents, readAgents, saveAgent, agentSettings } from '../src/agents/agents.ts';
import { ACTIONS } from '../src/runner/index.ts';
import { createAgentClis } from '../src/services/agent-cli/index.ts';

const tempDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'wm-agents-'));
const CFG = { harness: 'claude', reviewHarness: 'gemini' };
const HARNESSES = createAgentClis().names();

test('save and read back: harness, model and off switch round trip', () => {
  const file = path.join(tempDir(), 'nested', 'agents.json');
  assert.deepEqual(readAgents(file), {}, 'missing file is empty');
  saveAgent(file, 'code-implementer', { harness: 'gemini', model: 'gemini-2.5-pro', enabled: false }, HARNESSES);
  assert.deepEqual(readAgents(file), { 'code-implementer': { harness: 'gemini', model: 'gemini-2.5-pro', enabled: false } });
  assert.deepEqual(agentSettings(file, 'code-implementer', 'claude', HARNESSES), { harness: 'gemini', model: 'gemini-2.5-pro', agent: null, enabled: false });
  assert.deepEqual(agentSettings(file, 'plan-writer', 'claude', HARNESSES), { harness: 'claude', model: null, agent: null, enabled: true });
});

test('empty values and enabled:true are not stored; an empty entry is removed', () => {
  const file = path.join(tempDir(), 'agents.json');
  saveAgent(file, 'plan-writer', { harness: 'gemini', model: 'x1', enabled: false }, HARNESSES);
  saveAgent(file, 'plan-writer', { harness: '', model: '', enabled: true }, HARNESSES);
  assert.deepEqual(readAgents(file), {}, 'all defaults: the key is gone');
  saveAgent(file, 'plan-writer', { harness: null, model: null, enabled: true }, HARNESSES);
  assert.deepEqual(readAgents(file), {});
});

test('invalid input throws with a Vietnamese message and writes nothing', () => {
  const file = path.join(tempDir(), 'agents.json');
  assert.throws(() => saveAgent(file, 'code-implementer', { harness: 'cursor', model: '', enabled: true }, HARNESSES), /Harness không hỗ trợ/);
  assert.throws(() => saveAgent(file, 'code-implementer', { harness: '', model: 'x; rm', enabled: true }, HARNESSES), /Model không hợp lệ/);
  assert.throws(() => saveAgent(file, 'code-implementer', { harness: '', model: '', agent: 'a b', enabled: true }, HARNESSES), /Agent không hợp lệ/);
  assert.throws(() => saveAgent(file, 'code-implementer', { harness: '', model: '', agent: 'x'.repeat(65), enabled: true }, HARNESSES), /Agent không hợp lệ/);
  assert.throws(() => saveAgent(file, '../evil', { harness: '', model: '', enabled: true }, HARNESSES), /Tên agent không hợp lệ/);
  assert.throws(() => saveAgent(file, 'code-implementer', { harness: '', model: '', enabled: 'yes' }, HARNESSES), /bật\/tắt/);
  assert.equal(fs.existsSync(file), false);
});

test('readAgents: invalid JSON or non-object is treated as empty; bad stored values fall back to defaults', () => {
  const file = path.join(tempDir(), 'agents.json');
  fs.writeFileSync(file, '{not json');
  assert.deepEqual(readAgents(file), {});
  fs.writeFileSync(file, '[1]');
  assert.deepEqual(readAgents(file), {});
  assert.deepEqual(readAgents(undefined as unknown as string), {});
  fs.writeFileSync(file, JSON.stringify({ a: { harness: 'cursor', model: 'x; rm', agent: 'bad agent', enabled: 0 }, b: null }));
  assert.deepEqual(agentSettings(file, 'a', 'claude', HARNESSES), { harness: 'claude', model: null, agent: null, enabled: true });
  assert.deepEqual(agentSettings(file, 'b', 'gemini', HARNESSES), { harness: 'gemini', model: null, agent: null, enabled: true });
});

test('listAgents: sorted skill folders with description, actions and the review default', () => {
  const skills = tempDir();
  fs.mkdirSync(path.join(skills, 'zeta'));
  fs.writeFileSync(path.join(skills, 'zeta', 'SKILL.md'), '---\nname: zeta\ndescription: Last one\n---\n');
  fs.mkdirSync(path.join(skills, 'alpha'));
  fs.writeFileSync(path.join(skills, 'alpha', 'SKILL.md'), '---\nname: alpha\ndescription: Reviews code\n---\n');
  fs.mkdirSync(path.join(skills, 'no-file'));
  const actions = { ...ACTIONS, 'x-review': { skill: 'alpha', input: 'x', label: 'X', review: true }, 'x-run': { skill: 'alpha', input: 'x', label: 'Y' } };
  const file = path.join(tempDir(), 'agents.json');
  saveAgent(file, 'zeta', { harness: 'gemini', model: 'm1', enabled: false }, HARNESSES);
  const rows = listAgents(skills, actions, file, CFG, HARNESSES);
  assert.deepEqual(rows.map((r) => r.name), ['alpha', 'zeta']);
  assert.deepEqual(rows[0], { name: 'alpha', description: 'Reviews code', actions: ['x-review', 'x-run'], review: true, harness: 'gemini', model: null, agent: null, enabled: true, defaultHarness: 'gemini' });
  assert.deepEqual(rows[1], { name: 'zeta', description: 'Last one', actions: [], review: false, harness: 'gemini', model: 'm1', agent: null, enabled: false, defaultHarness: 'claude' });
  assert.deepEqual(listAgents(path.join(skills, 'missing'), actions, file, CFG, HARNESSES), []);
});

test('harness agent name is trimmed, stored and read back; empty removes it', () => {
  const file = path.join(tempDir(), 'agents.json');
  saveAgent(file, 'reviewer', { harness: '', model: '', agent: ' build ', enabled: true }, HARNESSES);
  assert.equal(agentSettings(file, 'reviewer', 'claude', HARNESSES).agent, 'build');
  saveAgent(file, 'reviewer', { harness: '', model: '', agent: '', enabled: true }, HARNESSES);
  assert.deepEqual(readAgents(file), {});
});

test('model with an OpenCode variant (provider/model#high) is accepted', () => {
  const dir = tempDir();
  const file = path.join(dir, 'agents.json');
  saveAgent(file, 'code-implementer', { harness: 'opencode', model: 'p/m#high', enabled: true }, HARNESSES);
  assert.equal(agentSettings(file, 'code-implementer', 'claude', HARNESSES).model, 'p/m#high');
});
