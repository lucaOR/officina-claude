// The `docker` stand-in file itself, kept apart from fake-docker.mjs so that a test which builds its own
// child environment can use it without loading the docker adapter.
import { chmodSync, copyFileSync, existsSync, linkSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';

const WINDOWS = process.platform === 'win32';

// A path as Git Bash writes it: C:\a\b becomes /c/a/b. Any other platform's path is returned as is.
export const shellPath = p => (WINDOWS ? p.replace(/^([A-Za-z]):/, (_, d) => `/${d.toLowerCase()}`).replace(/\\/g, '/') : p);

// Git for Windows' bash, never System32\bash.exe (the WSL launcher).
function findBash() {
  const env = process.env;
  if (env.CLAUDE_CODE_GIT_BASH_PATH && existsSync(env.CLAUDE_CODE_GIT_BASH_PATH)) return env.CLAUDE_CODE_GIT_BASH_PATH;
  for (const dir of (env.PATH || '').split(delimiter)) {
    if (dir && !/system32/i.test(dir) && existsSync(join(dir, 'bash.exe'))) return join(dir, 'bash.exe');
  }
  for (const base of [env.ProgramFiles, env['ProgramFiles(x86)']]) {
    if (base && existsSync(join(base, 'Git', 'bin', 'bash.exe'))) return join(base, 'Git', 'bin', 'bash.exe');
  }
  return 'bash';
}

// Writes `script` (a /bin/sh script) as the `docker` stand-in in `dir`, with the NODE_OPTIONS
// value that makes it runnable ('' where nothing is needed). A caller that builds its own child
// environment puts `dir` first on PATH and adds that value to NODE_OPTIONS.
//
// Node starts a program on Windows only as docker.exe, never as an extensionless script. The
// stand-in there is a link to node.exe (a copy when a link is not possible) named docker.exe, and
// a --require preload turns that node into the stand-in: when the running executable is the
// docker.exe of this very folder it runs the `docker` script in Git Bash with the arguments it was
// given, exits with its status and never reaches node's own argument parsing. Two stand-ins from
// different folders can therefore be in NODE_OPTIONS together, and each answers only as its own.
// The first argument was already made into an absolute path by node (it took it for a script), so
// it is made relative to the working directory again; it is always a docker subcommand word.
export function writeStandIn(dir, script) {
  writeFileSync(join(dir, 'docker'), script);
  chmodSync(join(dir, 'docker'), 0o755);
  if (!WINDOWS) return '';
  try { linkSync(process.execPath, join(dir, 'docker.exe')); } catch { copyFileSync(process.execPath, join(dir, 'docker.exe')); }
  const preload = join(dir, 'docker-preload.cjs');
  writeFileSync(preload, `const path = require('path');
const fs = require('fs');
const here = fs.realpathSync.native(__dirname).toLowerCase();
if (path.basename(process.execPath).toLowerCase() === 'docker.exe'
    && fs.realpathSync.native(path.dirname(process.execPath)).toLowerCase() === here) {
  const args = process.argv.slice(1);
  if (args.length) args[0] = path.relative(process.cwd(), args[0]);
  const r = require('child_process').spawnSync(${JSON.stringify(findBash())}, [${JSON.stringify(join(dir, 'docker'))}, ...args], { stdio: 'inherit' });
  process.exit(r.status ?? 1);
}
`);
  return `--require "${preload.replace(/\\/g, '/')}"`;
}
