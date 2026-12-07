// The one place the harness works out where it is on disk. Every path is
// derived from this file's own location, so a clone runs wherever it sits, and
// a move of the harness needs one edit here rather than one per module.
import { existsSync, realpathSync } from 'node:fs';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
export const SCENARIOS = join(REPO, '.claude/scenarios');
export const LIB = join(SCENARIOS, '_lib');
export const INFRA = join(SCENARIOS, '_infra');
export const SCRIPTS = join(SCENARIOS, '_scripts');
export const ARTIFACTS = join(SCENARIOS, '_artifacts');

// True when node was started on the module at `url` (`node <that file> ...`), so a CLI module runs
// its command only then. Both sides are compared as real paths: a relative or symlinked invocation
// still matches, and a project script whose name merely ends the same way (my-run.mjs) never does.
export function isMain(url) {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return realpathSync(resolve(entry)) === realpathSync(fileURLToPath(url));
  } catch {
    return false;
  }
}

// The bash that runs the project's config commands. Elsewhere it is the bash on PATH. On Windows it
// is Git for Windows' bash.exe, looked up the way Claude Code finds its own shell:
// CLAUDE_CODE_GIT_BASH_PATH, then next to the git on PATH, then the default install folders. A bare
// 'bash' there can resolve to System32\bash.exe, which starts WSL instead.
let windowsBash;
export function bashPath() {
  if (process.platform !== 'win32') return 'bash';
  if (windowsBash) return windowsBash;
  const env = process.env;
  const candidates = [env.CLAUDE_CODE_GIT_BASH_PATH];
  const gitDir = (env.PATH || '').split(delimiter).find(dir => dir && existsSync(join(dir, 'git.exe')));
  // <Git>\cmd\git.exe, <Git>\bin\git.exe or <Git>\mingw64\bin\git.exe: one or two up.
  if (gitDir) candidates.push(join(gitDir, '..', 'bin', 'bash.exe'), join(gitDir, '..', '..', 'bin', 'bash.exe'));
  for (const base of [env.ProgramFiles, env['ProgramFiles(x86)']]) if (base) candidates.push(join(base, 'Git', 'bin', 'bash.exe'));
  if (env.LOCALAPPDATA) candidates.push(join(env.LOCALAPPDATA, 'Programs', 'Git', 'bin', 'bash.exe'));
  windowsBash = candidates.find(c => c && existsSync(c)) || 'bash';
  return windowsBash;
}
