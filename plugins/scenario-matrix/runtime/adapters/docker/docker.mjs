// The docker process boundary: the one place that runs the docker CLI and decides which of its
// failures are the ENVIRONMENT failing and which are the system under test answering.
//
// This discrimination lives at the process boundary rather than at each call site because
// dockerRun is the single seam every environment-reaching lever goes through: typed here, a
// stopped container reaches BLOCKED from every lever alike, instead of only from the one that
// happened to wrap it.
//
// The list is deliberately narrow, because the over-correction is as wrong as the original
// defect: a blanket "any docker failure is Blocked" would launder real bugs out of the KO count.
// Every built-in entry is text the docker CLI writes about ITSELF, and none of it can be produced
// by the command running inside the container. An adapter whose client writes a similar
// statement about its own environment adds it through addEnvironmentFailure().
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { Blocked } from './errors.mjs';

const ENVIRONMENT_STDERR = [
  // The docker daemon's own refusals: container stopped, removed, renamed, or paused.
  // `docker exec` on a stopped container prints "Error response from daemon: Container <id> is not running".
  /Error response from daemon/i,
  /Cannot connect to the Docker daemon/i,
  // Some CLI paths (`docker pause`/`unpause`) print this without the prefix.
  /No such container/i,
  /permission denied while trying to connect to the Docker daemon/i,
];

// Patterns other adapters register, consulted after the docker ones.
const registered = [];

export function addEnvironmentFailure(re) {
  registered.push(re);
}

export function isEnvironmentFailure(stderr) {
  const text = String(stderr ?? '');
  return ENVIRONMENT_STDERR.some(re => re.test(text)) || registered.some(re => re.test(text));
}

// Exported for its own unit test: this function IS the classification, and the failure mode it
// guards is silent in both directions — an environment failure quietly reported as a product bug,
// or a product bug quietly laundered into BLOCKED and dropped from the count.
export function dockerFailure(args, code, stderr) {
  const message = `docker ${args.join(' ')} exited ${code}: ${String(stderr).trim()}`;
  if (isEnvironmentFailure(stderr)) return new Blocked(message);
  return new Error(message);
}

// `timeoutMs`, when given, kills a command still running at that limit (SIGKILL) and rejects at
// once. The rejection is untyped: a hung lock wait or dump says nothing about the environment.
export function dockerRun(args, stdin, { timeoutMs } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn('docker', args, { stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '', err = '';
    let timer = null;
    const settle = (finish, value) => { clearTimeout(timer); finish(value); };
    if (timeoutMs) {
      timer = setTimeout(() => {
        child.kill('SIGKILL');
        reject(new Error(`docker ${args.join(' ')} timed out after ${timeoutMs}ms${err.trim() ? `: ${err.trim()}` : ''}`));
      }, timeoutMs);
    }
    child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', d => { err += d; });
    // The docker binary itself could not be started (absent, not on PATH, not executable).
    // Nothing ran, so nothing was learned: Blocked with no discrimination needed. `cause` keeps
    // the original errno for diagnosis.
    child.on('error', e => settle(reject, new Blocked(
      `docker ${args.join(' ')} could not start: ${e.message}`, { cause: e },
    )));
    child.on('close', code => code === 0
      ? settle(resolve, out)
      : settle(reject, dockerFailure(args, code, err)));
    // A stdin EPIPE only means docker stopped reading early; the close handler reports the outcome from the exit code.
    child.stdin.on('error', () => {});
    if (stdin !== undefined) { child.stdin.write(stdin); }
    child.stdin.end();
  });
}

// --- dockerExecPooled: one `docker exec` per container, one process per call ---
//
// `docker exec -i <container> <argv...>` with `stdin`, run through a long-lived
// `docker exec -i <container> sh`, so each call pays for starting one process inside the container
// rather than for a whole docker exec. Measured with a database client in its own container: about
// 43ms a query through dockerRun, about 4.5ms through the pooled shell.
//
// Each call still starts its OWN process from the same argv, so a call keeps the fresh-session
// semantics of dockerRun: nothing one statement leaves behind (an open transaction, a session
// variable, a temporary table, a lock) reaches the next call. A single long-lived client
// connection would be faster again, but it would carry all of that across calls.
//
// The shell is driven with one quoted here-document per call, so the argv's stdin is the call's
// text and never the shell's own input, and a per-call nonce ends the here-document and marks the
// end of the call on stdout (with the exit status) and on stderr. The here-document adds a trailing
// newline to a stdin that lacks one. Any other shape of `args`, a call with a `timeoutMs`, and a
// stdin holding a NUL byte (which a shell cannot pass) go to dockerRun unchanged, and so does every
// call to a container whose image has no working `sh`. A call is written to a shell only after the
// shell has printed its ready marker, so a shell that closes or stays silent before that has run
// nothing of the call, and the call goes to dockerRun instead.
//
// A failure is classified as dockerRun's is: the shell's stderr for the call goes through
// dockerFailure(), so a daemon refusal (no such container, not running, paused) is Blocked and a
// client error is a plain Error.
//
// LIMIT: a shell spawned before its container was paused hangs on the next call instead of failing
// fast. dbFault() and stopFault() close the container's shells before they pause or stop it; a
// pause made outside the harness is not seen.
const POOL_IDLE_MAX = 4;
let readyTimeoutMs = 10000;
const pools = new Map(); // container -> { idle: Shell[], generation: number }
const noShell = new Set(); // containers whose `sh` could not start for a non-environment reason

function poolFor(container) {
  let pool = pools.get(container);
  if (!pool) {
    pool = { idle: [], generation: 0 };
    pools.set(container, pool);
  }
  return pool;
}

const nonce = () => randomBytes(8).toString('hex');
const shellQuote = arg => `'${String(arg).replace(/'/g, `'\\''`)}'`;

// Holds the event loop only while a call is in flight, so an idle shell never keeps a finished
// scenario process alive. When the process exits, the shell's stdin closes and `sh` exits with it.
function setHeld(child, held) {
  for (const handle of [child, child.stdin, child.stdout, child.stderr]) {
    if (held) handle?.ref?.();
    else handle?.unref?.();
  }
}

function spawnShell(container, generation) {
  const child = spawn('docker', ['exec', '-i', container, 'sh'], { stdio: ['pipe', 'pipe', 'pipe'] });
  const shell = { child, container, generation, out: '', err: '', alive: true, ready: false, readyMark: `__SCN_READY_${nonce()}\n`, waiter: null };
  const wake = () => shell.waiter?.();
  child.stdout.on('data', d => {
    shell.out += d;
    if (!shell.ready && shell.out.startsWith(shell.readyMark)) {
      shell.ready = true;
      shell.out = shell.out.slice(shell.readyMark.length);
    }
    wake();
  });
  child.stderr.on('data', d => { shell.err += d; wake(); });
  child.on('error', () => { shell.alive = false; wake(); });
  child.on('close', (code, signal) => { shell.alive = false; shell.exit = code ?? signal; wake(); });
  child.stdin.on('error', () => {});
  child.stdin.write(`printf '%s' ${shellQuote(shell.readyMark)}\n`);
  setHeld(child, false);
  return shell;
}

function closeShell(shell) {
  shell.alive = false;
  shell.child.stdin.end();
  shell.child.kill();
}

// Closes every shell the pool holds for `container`, and makes any shell still busy with a call
// close when that call ends rather than return to the pool. For a lever about to pause or stop it.
export function closePooledShells(container) {
  const pool = pools.get(container);
  if (!pool) return;
  pool.generation += 1;
  for (const shell of pool.idle.splice(0)) closeShell(shell);
}

// Resolves true once the shell has printed its ready marker, and false when it closes first or
// stays silent past `timeoutMs`, in which case it is closed. No call is written to a shell before
// it is ready, so a shell that never gets there has run nothing.
function shellReady(shell, timeoutMs = readyTimeoutMs) {
  if (shell.ready) return Promise.resolve(true);
  return new Promise(resolve => {
    const timer = setTimeout(() => {
      shell.waiter = null;
      closeShell(shell);
      resolve(false);
    }, timeoutMs);
    shell.waiter = () => {
      if (!shell.ready && shell.alive) return;
      clearTimeout(timer);
      shell.waiter = null;
      resolve(shell.ready);
    };
  });
}

function pooledCall(shell, args, stdin) {
  const id = nonce();
  const endOut = `\n__SCN_END_${id} `;
  const endErr = `\n__SCN_END_${id}\n`;
  const input = stdin === undefined ? ' </dev/null' : ` <<'__SCN_IN_${id}'\n${stdin}${stdin.endsWith('\n') ? '' : '\n'}__SCN_IN_${id}`;
  const argv = args.slice(3).map(shellQuote).join(' ');
  return new Promise(resolve => {
    const check = () => {
      const outAt = shell.out.indexOf(endOut);
      const codeEnd = outAt === -1 ? -1 : shell.out.indexOf('\n', outAt + endOut.length);
      const errAt = shell.err.indexOf(endErr);
      if (codeEnd !== -1 && errAt !== -1) {
        const out = shell.out.slice(0, outAt);
        const code = Number(shell.out.slice(outAt + endOut.length, codeEnd));
        const err = shell.err.slice(0, errAt);
        shell.out = shell.out.slice(codeEnd + 1);
        shell.err = shell.err.slice(errAt + endErr.length);
        shell.waiter = null;
        resolve({ out, code, err });
        return;
      }
      if (shell.alive) return;
      shell.waiter = null;
      resolve({ died: true, code: shell.exit, err: shell.err });
    };
    shell.waiter = check;
    shell.child.stdin.write(
      `${argv}${input}\n__scn_status=$?\nprintf '${endOut.replace(/\n/g, '\\n')}%s\\n' "$__scn_status"\nprintf '${endErr.replace(/\n/g, '\\n')}' >&2\n`,
    );
    check();
  });
}

export async function dockerExecPooled(args, stdin, opts = {}) {
  const container = args[2];
  const pooled = args[0] === 'exec' && args[1] === '-i' && args.length > 3
    && typeof container === 'string' && !container.startsWith('-')
    && opts.timeoutMs === undefined && !noShell.has(container)
    && !(stdin !== undefined && String(stdin).includes('\0'));
  if (!pooled) return dockerRun(args, stdin, opts);

  const pool = poolFor(container);
  let shell = pool.idle.pop();
  while (shell && !shell.alive) shell = pool.idle.pop();
  shell ??= spawnShell(container, pool.generation);
  setHeld(shell.child, true);

  if (!await shellReady(shell)) {
    setHeld(shell.child, false);
    // The call was never written to this shell, so dockerRun can take it and classify the failure
    // itself: a daemon refusal, a docker binary that will not start, a daemon too slow to answer.
    // Exit 126 or 127 is docker exec failing to start `sh` itself, an image without a shell, so
    // every later call to this container goes to dockerRun too.
    if (shell.exit === 126 || shell.exit === 127) noShell.add(container);
    return dockerRun(args, stdin, opts);
  }

  const result = await pooledCall(shell, args, stdin === undefined ? undefined : String(stdin));
  setHeld(shell.child, false);
  if (result.died) throw dockerFailure(args, result.code, result.err);

  if (shell.generation === pool.generation && pool.idle.length < POOL_IDLE_MAX) pool.idle.push(shell);
  else closeShell(shell);
  if (result.code === 0) return result.out;
  throw dockerFailure(args, result.code, result.err);
}

export function __setPoolReadyTimeoutForTest(ms) {
  readyTimeoutMs = ms;
}

export function __resetExecPoolForTest() {
  readyTimeoutMs = 10000;
  for (const container of [...pools.keys()]) closePooledShells(container);
  pools.clear();
  noShell.clear();
}

// Readiness probes other adapters register. A probe is
// `probe(container, run, readyVia, reg) -> boolean | null | Promise<boolean | null>`, where null or
// undefined means "not mine". `readyVia` is the registry's name of the container that probes
// readiness of the faulted one. A probe that knows a client (for example a database adapter that
// pings through `readyVia`) claims the containers it understands and leaves the rest alone.
const readyProbes = [];

export function addReadyProbe(probe) {
  readyProbes.push(probe);
}

// Registered probes in registration order: the first non-null answer wins, null when none claims.
export async function registeredReady(container, run, readyVia, reg) {
  for (const probe of readyProbes) {
    const answer = await probe(container, run, readyVia, reg);
    if (answer !== null && answer !== undefined) return answer;
  }
  return null;
}

export function __resetReadyProbesForTest() {
  readyProbes.length = 0;
}
