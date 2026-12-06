import test from 'node:test';
import assert from 'node:assert/strict';
import { editorConfigFromEnv } from '../src/config.ts';
import { ServiceError } from '../src/ports/errors.ts';
import { commandEditor } from '../src/services/editor/command.ts';
import { editorEnv } from '../src/services/editor/common.ts';
import { nvimEditor } from '../src/services/editor/nvim.ts';
import { vscodeEditor } from '../src/services/editor/vscode.ts';

const isServiceError = (code: string) => (e: unknown): boolean => e instanceof ServiceError && e.code === code;

test('vscode: folder opens in a new window; file opens at an optional line', () => {
  assert.deepEqual(vscodeEditor().open({ dir: '/w/ABC-1' }, 'linux').spec, { cmd: 'code', args: ['--new-window', '/w/ABC-1'] });
  assert.deepEqual(vscodeEditor().open({ dir: '/w/ABC-1', file: '/w/a.ts', line: 12 }, 'linux').spec, { cmd: 'code', args: ['--goto', '/w/a.ts:12'] });
  assert.deepEqual(vscodeEditor().open({ dir: '/w/ABC-1', file: '/w/a.ts' }, 'linux').spec, { cmd: 'code', args: ['--goto', '/w/a.ts'] });
});

test('vscode on win32: cmd.exe quoting; " and % in the path are refused', () => {
  const w = vscodeEditor().open({ dir: 'C:\\my work\\ABC-1' }, 'win32').spec;
  assert.equal(w.cmd, process.env.ComSpec || 'cmd.exe');
  assert.equal(w.verbatim, true);
  assert.deepEqual(w.args, ['/d', '/s', '/c', '"code --new-window "C:\\my work\\ABC-1""']);
  assert.throws(() => vscodeEditor().open({ dir: 'C:\\a%PATH%\\ABC-1' }, 'win32'), isServiceError('unsupported'));
  assert.throws(() => vscodeEditor().open({ dir: 'C:\\w', file: 'C:\\a"b.ts' }, 'win32'), isServiceError('unsupported'));
});

test('command: EDITOR_COMMAND words + folder; opening a file:dòng is unsupported', () => {
  assert.deepEqual(commandEditor('code --profile review').open({ dir: '/w/ABC-1' }, 'linux').spec, { cmd: 'code', args: ['--profile', 'review', '/w/ABC-1'] });
  assert.deepEqual(commandEditor('').open({ dir: '/w/ABC-1' }, 'linux').spec, { cmd: 'code', args: ['/w/ABC-1'] });
  const w = commandEditor('code').open({ dir: 'C:\\my work\\ABC-1' }, 'win32').spec;
  assert.equal(w.verbatim, true);
  assert.deepEqual(w.args, ['/d', '/s', '/c', '"code "C:\\my work\\ABC-1""']);
  assert.throws(() => commandEditor('code').open({ dir: 'C:\\a%PATH%\\ABC-1' }, 'win32'), isServiceError('unsupported'));
  assert.throws(() => commandEditor('code').open({ dir: '/w/ABC-1', file: '/w/a.ts' }, 'linux'), isServiceError('unsupported'));
});

test('nvim: EDITOR_TERMINAL words + nvim; win32 defaults to wt.exe -d DIR', () => {
  assert.deepEqual(nvimEditor('xterm -e').open({ dir: '/w/ABC-1' }, 'linux').spec, { cmd: 'xterm', args: ['-e', 'nvim', '/w/ABC-1'] });
  assert.deepEqual(nvimEditor('xterm -e').open({ dir: '/w/ABC-1', file: '/w/a.ts', line: 12 }, 'linux').spec, { cmd: 'xterm', args: ['-e', 'nvim', '+12', '/w/a.ts'] });
  assert.deepEqual(nvimEditor('xterm -e').open({ dir: '/w/ABC-1', file: '/w/a.ts' }, 'linux').spec, { cmd: 'xterm', args: ['-e', 'nvim', '/w/a.ts'] });
  assert.deepEqual(nvimEditor(null).open({ dir: 'C:\\my work\\ABC-1' }, 'win32').spec, {
    cmd: 'wt.exe',
    args: ['-d', 'C:\\my work\\ABC-1', 'nvim', 'C:\\my work\\ABC-1'],
  });
});

test('nvim outside Windows without EDITOR_TERMINAL is unsupported', () => {
  assert.throws(
    () => nvimEditor(null).open({ dir: '/w/ABC-1' }, 'linux'),
    (e: unknown) => e instanceof ServiceError && e.code === 'unsupported' && e.message === 'nvim cần EDITOR_TERMINAL trên linux',
  );
});

test('config: EDITOR_KIND defaults to vscode; RUNNER_EDITOR maps to command; a bad kind throws', () => {
  assert.deepEqual(editorConfigFromEnv({}), { kind: 'vscode', command: 'code', terminal: null });
  assert.deepEqual(editorConfigFromEnv({ RUNNER_EDITOR: 'smerge' }), { kind: 'command', command: 'smerge', terminal: null });
  assert.deepEqual(editorConfigFromEnv({ EDITOR_KIND: 'command', EDITOR_COMMAND: 'zed', RUNNER_EDITOR: 'ignored' }), { kind: 'command', command: 'zed', terminal: null });
  assert.deepEqual(editorConfigFromEnv({ EDITOR_KIND: 'nvim', EDITOR_TERMINAL: 'xterm -e' }), { kind: 'nvim', command: 'code', terminal: 'xterm -e' });
  assert.throws(() => editorConfigFromEnv({ EDITOR_KIND: 'emacs' }), /EDITOR_KIND/);
});

test('editorEnv: drops git / VS Code / Electron vars the editor would inherit, keeps the rest', () => {
  const env = editorEnv({ PATH: 'p', HOME: 'h', GIT_DIR: 'x', git_askpass: 'y', VSCODE_GIT_IPC_HANDLE: 'z', ELECTRON_RUN_AS_NODE: '1', GITHUB_TOKEN: 't' });
  assert.deepEqual(env, { PATH: 'p', HOME: 'h', GITHUB_TOKEN: 't' });
});
