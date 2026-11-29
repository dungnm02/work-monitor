// Helpers shared by the harness adapters. Kept apart from index.js so an adapter can require them without a cycle.
'use strict';

// The prompt never goes on the command line: it is written to the child's stdin. This constant only tells the CLI to read stdin.
const QUERY = 'Follow the instructions given on stdin exactly.';

// Build a spawn spec. On Windows, npm-installed CLIs are .cmd shims that need cmd.exe; our args are constants, so quoting them here is safe.
function shim(bin, args, platform, env) {
  const spec = platform === 'win32'
    ? { cmd: process.env.ComSpec || 'cmd.exe', args: ['/d', '/s', '/c', `"${[bin, ...args].map((a) => (/[\s()]/.test(a) ? `"${a}"` : a)).join(' ')}"`], verbatim: true }
    : { cmd: bin, args };
  if (env !== undefined) spec.env = env;
  return spec;
}

module.exports = { QUERY, shim };
