// Work Monitor board server — entry kept for start-board.bat, server/src/dev.ts and the other launchers.
// The server is TypeScript (server/src/main.ts) and runs on Node's type stripping: without the flag, start it again with the flag.
'use strict';
const { spawn } = require('child_process');

if (process.features.typescript) {
  require('./server/src/main.ts');
} else if (process.env.WM_SHIM_REEXEC) {
  console.error('Node này không chạy được TypeScript (cần Node ≥ 22.12). Chạy qua npm start.');
  process.exit(1);
} else {
  // The flags go last so they win over a caller's --no-experimental-strip-types; the env var stops a re-exec loop.
  const flags = ['--experimental-strip-types', '--disable-warning=ExperimentalWarning'];
  const child = spawn(process.execPath, [...process.execArgv, ...flags, __filename, ...process.argv.slice(2)], { stdio: 'inherit', env: { ...process.env, WM_SHIM_REEXEC: '1' } });
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal));
  child.on('exit', (code) => process.exit(code ?? 1));
}
