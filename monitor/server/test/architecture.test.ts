// Architecture test for the service ports (docs/11-external-services.md section 7).
// It reads every .ts under server/src and flags the imports and service-specific strings that the
// port/adapter split forbids. Known violations are allow-listed below; every later step deletes its own
// entries. An entry that no longer occurs fails the test, so the list cannot go stale.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC_DIR = fileURLToPath(new URL('../src', import.meta.url));
const MONITOR_DIR = fileURLToPath(new URL('../..', import.meta.url));

type Rule =
  | 'adapter-import' // services/<port>/ importing anything but its port, process.ts, shared/ or Node
  | 'core-imports-adapter' // core importing services/<port>/
  | 'harness-import' // outside services/agent-cli/ importing lib/harnesses/
  | 'mcp-syntax' // "mcp__" outside the agent CLI adapter
  | 'jira-rest-api' // "/rest/api" outside the issue tracker adapter
  | 'confluence-api' // "/wiki/rest" outside the doc source adapter
  | 'gh-command' // the gh command outside the code host adapter
  | 'nvim' // the nvim command outside the editor adapter
  | 'git-exec'; // spawning git outside the vcs adapter

// Violations as of S0. S1 fixes mcp-syntax; S2 confluence-api; S3 harness-import; S4 git-exec; S5 nvim.
const KNOWN: { file: string; rule: Rule }[] = [
  { file: 'jira/rest.ts', rule: 'jira-rest-api' },
];

// Service strings a port may name as a type (kind: 'gh' | 'nvim'): only the adapter may use them as commands.
const STRING_RULES: { rule: Rule; re: RegExp; adapterDir: string }[] = [
  { rule: 'mcp-syntax', re: /mcp__/, adapterDir: 'server/src/services/agent-cli/' },
  // Not the Confluence path /wiki/rest/api: a Jira call starts /rest/api/<n> directly after a non-word char.
  { rule: 'jira-rest-api', re: /(?:^|[^\w])\/rest\/api\//, adapterDir: 'server/src/services/issue-tracker/' },
  { rule: 'confluence-api', re: /\/wiki\/rest/, adapterDir: 'server/src/services/doc-source/' },
  { rule: 'gh-command', re: /(['"])gh\1/, adapterDir: 'server/src/services/code-host/' },
  { rule: 'nvim', re: /nvim/, adapterDir: 'server/src/services/editor/' },
  { rule: 'git-exec', re: /(?:execFile|execFileSync|spawn)\(\s*['"]git['"]/, adapterDir: 'server/src/services/vcs/' },
];

// Every form that reaches another file: static `import … from`, side-effect `import '…'`, dynamic `import('…')`,
// `require('…')`. A missing form would let that import skip both rules below (report A2).
const IMPORT_RES = [
  /^\s*import\b[^\n]*?\bfrom\s+['"]([^'"]+)['"]/gm,
  /^\s*import\s+['"]([^'"]+)['"]/gm,
  /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
  /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
];
const ADAPTER_DIR_RE = /^server\/src\/services\/([^/]+)\//;

interface SourceFile {
  srcRel: string; // relative to server/src, for messages
  monitorRel: string; // relative to monitor/, for path rules
  text: string;
}

const posix = (p: string): string => p.split(path.sep).join('/');

function readSources(): SourceFile[] {
  const out: SourceFile[] = [];
  const walk = (dir: string): void => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile() && entry.name.endsWith('.ts')) {
        out.push({
          srcRel: posix(path.relative(SRC_DIR, full)),
          monitorRel: posix(path.relative(MONITOR_DIR, full)),
          text: fs.readFileSync(full, 'utf8'),
        });
      }
    }
  };
  walk(SRC_DIR);
  return out;
}

// A relative import resolved from monitor/: node builtins and bare packages have no target.
function importTarget(file: SourceFile, spec: string): string | null {
  if (!spec.startsWith('.')) return null;
  return posix(path.relative(MONITOR_DIR, path.resolve(path.dirname(path.join(SRC_DIR, file.srcRel)), spec)));
}

function importsOf(text: string): string[] {
  return IMPORT_RES.flatMap((re) => [...text.matchAll(re)].map((m) => m[1] ?? ''));
}

function violations(files: SourceFile[]): { file: string; rule: Rule }[] {
  const found = new Map<string, { file: string; rule: Rule }>();
  const flag = (rule: Rule, file: string): void => {
    found.set(`${file}|${rule}`, { file, rule });
  };

  for (const file of files) {
    const portDir = ADAPTER_DIR_RE.exec(file.monitorRel)?.[1] ?? null;
    for (const spec of importsOf(file.text)) {
      const target = importTarget(file, spec);
      // services/<port>/: own port, the shared process helper, shared/, Node — plus own-dir helpers
      // and (agent-cli only) the lib/harnesses adapters it wraps.
      if (portDir) {
        const allowed = spec.startsWith('node:')
          || (target !== null && (
            target.startsWith('server/src/ports/')
            || target === 'server/src/services/process.ts'
            || target.startsWith('shared/')
            || target.startsWith(`server/src/services/${portDir}/`)
            || (portDir === 'agent-cli' && target.startsWith('lib/harnesses/'))
          ));
        if (!allowed) flag('adapter-import', file.srcRel);
      }
      // services/index.ts is the composition root; the core may import it, nothing else under services/.
      if (target?.startsWith('server/src/services/') && target !== 'server/src/services/index.ts' && !file.monitorRel.startsWith('server/src/services/')) {
        flag('core-imports-adapter', file.srcRel);
      }
      if (target?.startsWith('lib/harnesses/') && !file.monitorRel.startsWith('server/src/services/agent-cli/')) {
        flag('harness-import', file.srcRel);
      }
    }
    for (const { rule, re, adapterDir } of STRING_RULES) {
      if (file.monitorRel.startsWith('server/src/ports/') || file.monitorRel.startsWith(adapterDir)) continue;
      if (re.test(file.text)) flag(rule, file.srcRel);
    }
  }
  return [...found.values()];
}

test('architecture: no adapter imports another service, the core only uses ports, service strings stay in their adapter', () => {
  const actual = violations(readSources());
  const key = (v: { file: string; rule: Rule }): string => `${v.file}|${v.rule}`;
  const known = new Set(KNOWN.map(key));
  const seen = new Set(actual.map(key));

  const added = actual.filter((v) => !known.has(key(v)));
  const stale = KNOWN.filter((v) => !seen.has(key(v)));
  const format = (list: { file: string; rule: Rule }[]): string => list.map((v) => `\n  ${v.rule}: ${v.file}`).join('');

  assert.equal(added.length, 0, `new architecture violations:${format(added)}`);
  assert.equal(stale.length, 0, `stale KNOWN entries (the violation is gone; delete the entry):${format(stale)}`);
});

// Self-test of the reader itself: each import form must reach the rules (report A2 was a side-effect import that
// the old `import … from` regex never saw).
test('architecture self-test: side-effect, dynamic and require imports of an adapter are reported', () => {
  const file = (srcRel: string, text: string): SourceFile => ({ srcRel, monitorRel: `server/src/${srcRel}`, text });
  const files = [
    file('runner/side-effect.ts', "import '../services/vcs/git-cli.ts';"),
    file('runner/dynamic.ts', "const load = () => import('../services/editor/index.ts');"),
    file('runner/required.ts', "const vcs = require('../services/vcs/git-cli.ts');"),
    file('services/agent-cli/other.ts', "import '../vcs/git-cli.ts';"),
  ];
  assert.deepEqual(violations(files).map((v) => `${v.rule}: ${v.file}`).sort(), [
    'adapter-import: services/agent-cli/other.ts',
    'core-imports-adapter: runner/dynamic.ts',
    'core-imports-adapter: runner/required.ts',
    'core-imports-adapter: runner/side-effect.ts',
  ]);
});
