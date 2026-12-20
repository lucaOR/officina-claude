import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, normalize } from 'node:path';
import { SetupError } from './errors.mjs';

// Where a project keeps its harness. The default is .claude/scenarios; a project may point
// elsewhere with .claude/scenario-matrix.json {"scenariosDir": "<repo-relative dir>"}. The setup
// commands call useScenariosDir(repo) once, before touching any path; the three names below are
// live bindings, so every module that imports them sees the chosen directory.
export const DEFAULT_SCENARIOS_DIR = join('.claude', 'scenarios');
export const POINTER_FILE = join('.claude', 'scenario-matrix.json');

export let SCENARIOS_DIR = DEFAULT_SCENARIOS_DIR;
export let LIB_DIR = join(SCENARIOS_DIR, '_lib');
export let INFRA_DIR = join(SCENARIOS_DIR, '_infra');

export function readPointer(repo) {
  const file = join(repo, POINTER_FILE);
  if (!existsSync(file)) return null;
  try {
    const dir = JSON.parse(readFileSync(file, 'utf8')).scenariosDir;
    return typeof dir === 'string' && dir ? dir : null;
  } catch {
    throw new SetupError(`${POINTER_FILE} is not valid JSON`, 64);
  }
}

// A repo-relative path that stays inside the repo.
function checked(dir) {
  const clean = normalize(dir).replace(/[\\/]+$/, '');
  if (isAbsolute(clean) || clean === '..' || clean.startsWith(`..${'/'}`) || clean.startsWith('..\\') || clean === '.') {
    throw new SetupError(`scenarios dir must be a folder inside the repo, got: ${dir}`, 64);
  }
  return clean;
}

// Picks the directory: the explicit one (--dir), else the pointer file, else the default. An explicit
// dir that differs from an existing pointer is refused: moving a harness is a git mv plus a new
// pointer, not a second install beside the first.
export function useScenariosDir(repo, explicit = null) {
  const pointed = readPointer(repo);
  const dir = checked(explicit ?? pointed ?? DEFAULT_SCENARIOS_DIR);
  if (explicit && pointed && checked(pointed) !== dir) {
    throw new SetupError(`${POINTER_FILE} already points at ${pointed}; edit it (and git mv the harness) to move it`, 64);
  }
  SCENARIOS_DIR = dir;
  LIB_DIR = join(dir, '_lib');
  INFRA_DIR = join(dir, '_infra');
  return dir;
}

// Writes the pointer only for a non-default dir, so a default project has no extra file.
export function writePointer(repo) {
  if (SCENARIOS_DIR === DEFAULT_SCENARIOS_DIR) return null;
  const file = join(repo, POINTER_FILE);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify({ scenariosDir: SCENARIOS_DIR.split('\\').join('/') }, null, 2)}\n`);
  return POINTER_FILE;
}
