import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tempDir } from './support/tmp.mjs';
import {
  dockerRun, dockerExecPooled, closePooledShells, isEnvironmentFailure, dockerFailure, addEnvironmentFailure,
  __resetExecPoolForTest, __setPoolReadyTimeoutForTest,
} from '../docker.mjs';
import { Blocked } from '../errors.mjs';
import { installFakeDocker, removeDockerFromPath } from './support/fake-docker.mjs';

test('isEnvironmentFailure recognises the four docker daemon refusals', () => {
  assert.equal(isEnvironmentFailure('Error response from daemon: container 47e0 is not running'), true);
  assert.equal(isEnvironmentFailure('Cannot connect to the Docker daemon at unix:///var/run/docker.sock'), true);
  assert.equal(isEnvironmentFailure('No such container: app-web'), true);
  assert.equal(isEnvironmentFailure('permission denied while trying to connect to the Docker daemon socket'), true);
});

test('isEnvironmentFailure leaves anything else alone, including a missing or empty stderr', () => {
  assert.equal(isEnvironmentFailure("ERROR 1054: Unknown column 'source' in 'field list'"), false);
  assert.equal(isEnvironmentFailure('The service could not be reached'), false);
  assert.equal(isEnvironmentFailure(''), false);
  assert.equal(isEnvironmentFailure(undefined), false);
  assert.equal(isEnvironmentFailure(null), false);
});

test('dockerFailure types an environment failure Blocked and names the command, the code and stderr', () => {
  const err = dockerFailure(['exec', '-i', 'app-web', 'sh'], 1, 'Error response from daemon: No such container: app-web\n');
  assert.ok(err instanceof Blocked);
  assert.equal(err.message, 'docker exec -i app-web sh exited 1: Error response from daemon: No such container: app-web');
});

test('dockerFailure leaves an unrecognised failure as a plain Error, so it still reaches KO', () => {
  const err = dockerFailure(['exec', 'app-web', 'sh'], 3, 'boom\n');
  assert.equal(err instanceof Blocked, false);
  assert.ok(err instanceof Error);
  assert.equal(err.message, 'docker exec app-web sh exited 3: boom');
});

test('addEnvironmentFailure lets another adapter classify its own client error as an environment failure', () => {
  const stderr = "ERROR 1049 (42000): Unknown database 'scn_x'";
  assert.equal(isEnvironmentFailure(stderr), false);
  assert.equal(dockerFailure(['exec', 'db', 'client'], 1, stderr) instanceof Blocked, false);
  addEnvironmentFailure(/Unknown database 'scn_/i);
  assert.equal(isEnvironmentFailure(stderr), true);
  assert.ok(dockerFailure(['exec', 'db', 'client'], 1, stderr) instanceof Blocked);
  // The docker patterns still apply, and an unrelated message is still not an environment failure.
  assert.equal(isEnvironmentFailure('No such container: db'), true);
  assert.equal(isEnvironmentFailure("Unknown column 'source'"), false);
});

test('dockerRun resolves the stdout of a successful command and pipes stdin through', async (t) => {
  installFakeDocker(t, 'printf "args:%s|" "$*"; cat');
  assert.equal(await dockerRun(['exec', '-i', 'app-web', 'sh'], 'hello'), 'args:exec -i app-web sh|hello');
});

test('dockerRun closes stdin when none is given, so a reading command does not hang', async (t) => {
  installFakeDocker(t, 'cat; printf done');
  assert.equal(await dockerRun(['ps']), 'done');
});

test('dockerRun rejects a daemon refusal as Blocked', async (t) => {
  installFakeDocker(t, 'echo "Error response from daemon: container abc is not running" >&2; exit 1');
  await assert.rejects(() => dockerRun(['exec', 'app-web', 'true']), err => err instanceof Blocked && /is not running/.test(err.message));
});

test('dockerRun rejects any other failure untyped', async (t) => {
  installFakeDocker(t, 'echo "the command failed" >&2; exit 2');
  await assert.rejects(() => dockerRun(['exec', 'app-web', 'false']),
    err => !(err instanceof Blocked) && err instanceof Error && /exited 2: the command failed/.test(err.message));
});

test('dockerRun reports a docker binary that cannot start as Blocked and keeps the cause', async (t) => {
  removeDockerFromPath(t);
  await assert.rejects(() => dockerRun(['ps']), err => err instanceof Blocked
    && /docker ps could not start/.test(err.message) && err.cause?.code === 'ENOENT');
});

test('a docker that exits without reading stdin rejects typed, never an uncaught EPIPE', async (t) => {
  // Exits 2 at once without reading stdin, so a 4 MiB write overflows the pipe buffer and fails with EPIPE.
  installFakeDocker(t, 'echo "the command failed" >&2; exit 2');
  const payload = 'x'.repeat(4 * 1024 * 1024);
  await assert.rejects(() => dockerRun(['exec', '-i', 'app-web', 'sh'], payload), err => {
    assert.notEqual(err.code, 'EPIPE');
    assert.ok(!(err instanceof Blocked));
    assert.ok(err instanceof Error);
    assert.match(err.message, /exited 2: the command failed/);
    return true;
  });
});

test('dockerRun with a timeout kills a hung command and rejects untyped, naming the limit', async (t) => {
  installFakeDocker(t, 'exec sleep 5');
  const started = Date.now();
  await assert.rejects(() => dockerRun(['exec', 'db', 'mysqldump'], undefined, { timeoutMs: 200 }),
    e => !(e instanceof Blocked) && /^docker exec db mysqldump timed out after 200ms/.test(e.message));
  assert.ok(Date.now() - started < 3000, 'the hung command was killed, not waited out');
});

test('dockerRun with a timeout resolves a command that finishes in time', async (t) => {
  installFakeDocker(t, 'cat');
  assert.equal(await dockerRun(['exec', 'db', 'mysql'], 'hello', { timeoutMs: 5000 }), 'hello');
});

// --- dockerExecPooled ---------------------------------------------------------

afterEach(() => __resetExecPoolForTest());

// A fake docker that logs each invocation, then runs what follows the container locally: the
// pooled `exec -i <c> sh` becomes a local sh, and a dockerRun `exec -i <c> cat` becomes cat.
// `prelude` runs first and can refuse.
function pooledDocker(t, prelude = '') {
  const dir = tempDir('scn-pool-log-');
  const log = join(dir, 'calls');
  installFakeDocker(t, `echo "$*" >> '${log}'\n${prelude}\nshift 3\nexec "$@"`);
  return () => readFileSync(log, 'utf8').split('\n').filter(Boolean);
}

test('dockerExecPooled runs each call through one long-lived shell per container', async (t) => {
  const calls = pooledDocker(t);
  assert.equal(await dockerExecPooled(['exec', '-i', 'db', 'cat'], 'one\n'), 'one\n');
  assert.equal(await dockerExecPooled(['exec', '-i', 'db', 'cat'], 'two\n'), 'two\n');
  assert.equal(await dockerExecPooled(['exec', '-i', 'other', 'cat'], 'three\n'), 'three\n');
  assert.deepEqual(calls(), ['exec -i db sh', 'exec -i other sh']);
});

test('dockerExecPooled passes stdin verbatim, with no shell expansion, and adds only a missing final newline', async (t) => {
  pooledDocker(t);
  const text = "it's $HOME `id` $(id) \\\\ \"q\"\n__SCN_IN_x\nEOF\nlast";
  assert.equal(await dockerExecPooled(['exec', '-i', 'db', 'cat'], text), `${text}\n`);
  assert.equal(await dockerExecPooled(['exec', '-i', 'db', 'cat'], 'ends\n'), 'ends\n');
});

test('dockerExecPooled keeps output that lacks a final newline, and gives a call with no stdin an empty one', async (t) => {
  pooledDocker(t);
  assert.equal(await dockerExecPooled(['exec', '-i', 'db', 'printf', 'a\\tb']), 'a\tb');
  assert.equal(await dockerExecPooled(['exec', '-i', 'db', 'cat']), '');
});

test('dockerExecPooled quotes each argv element, so an argument with spaces or quotes stays one argument', async (t) => {
  pooledDocker(t);
  assert.equal(await dockerExecPooled(['exec', '-i', 'db', 'printf', '%s|', "a b", "it's", '$HOME']), "a b|it's|$HOME|");
});

test('dockerExecPooled rejects a failing call untyped with its own stderr, and the shell serves the next call', async (t) => {
  const calls = pooledDocker(t);
  await assert.rejects(
    () => dockerExecPooled(['exec', '-i', 'db', 'sh', '-c', 'echo partial; echo boom >&2; exit 3'], 'x'),
    e => !(e instanceof Blocked) && e.message === "docker exec -i db sh -c echo partial; echo boom >&2; exit 3 exited 3: boom",
  );
  assert.equal(await dockerExecPooled(['exec', '-i', 'db', 'cat'], 'next\n'), 'next\n');
  assert.deepEqual(calls(), ['exec -i db sh']);
});

test('dockerExecPooled classifies a client error registered as an environment failure Blocked, as dockerRun does', async (t) => {
  pooledDocker(t);
  addEnvironmentFailure(/^SCN-POOL-TEST environment gone/m);
  await assert.rejects(() => dockerExecPooled(['exec', '-i', 'db', 'sh', '-c', 'echo "SCN-POOL-TEST environment gone" >&2; exit 1']),
    e => e instanceof Blocked);
});

test('a daemon refusal of the shell falls back to dockerRun, which reports it Blocked', async (t) => {
  const calls = pooledDocker(t, 'echo "Error response from daemon: Container db is paused, unpause the container first" >&2; exit 1');
  await assert.rejects(() => dockerExecPooled(['exec', '-i', 'db', 'cat'], 'x'), e => e instanceof Blocked && /is paused/.test(e.message));
  assert.deepEqual(calls(), ['exec -i db sh', 'exec -i db cat']);
});

test('an image without sh sends that call and every later call to the container through dockerRun', async (t) => {
  const calls = pooledDocker(t, '[ "$4" = sh ] && { echo \'OCI runtime exec failed: exec: "sh": executable file not found in $PATH\' >&2; exit 127; }');
  assert.equal(await dockerExecPooled(['exec', '-i', 'db', 'cat'], 'one\n'), 'one\n');
  assert.equal(await dockerExecPooled(['exec', '-i', 'db', 'cat'], 'two\n'), 'two\n');
  assert.deepEqual(calls(), ['exec -i db sh', 'exec -i db cat', 'exec -i db cat']);
});

test('a shell silent past the ready timeout is closed with nothing of the call written, and dockerRun takes the call', async (t) => {
  const dir = tempDir('scn-pool-silent-');
  const received = join(dir, 'received');
  installFakeDocker(t, `if [ "$4" = sh ]; then cat > '${received}'; exit 0; fi\nshift 3\nexec "$@"`);
  __setPoolReadyTimeoutForTest(200);
  assert.equal(await dockerExecPooled(['exec', '-i', 'db', 'cat'], 'the call\n'), 'the call\n');
  await new Promise(resolve => setTimeout(resolve, 100));
  const shellInput = readFileSync(received, 'utf8');
  assert.match(shellInput, /^printf '%s' '__SCN_READY_[0-9a-f]+\n'\n$/);
});

test('a shell that dies during a call rejects that call untyped, and the next call gets a new shell', async (t) => {
  const calls = pooledDocker(t);
  await assert.rejects(() => dockerExecPooled(['exec', '-i', 'db', 'sh', '-c', 'kill -9 $PPID; sleep 1']),
    // Windows has no signals: a killed process there reports an exit code, not the signal name.
    e => !(e instanceof Blocked) && (process.platform === 'win32' ? /exited \d+/ : /exited SIGKILL/).test(e.message));
  assert.equal(await dockerExecPooled(['exec', '-i', 'db', 'cat'], 'after\n'), 'after\n');
  assert.deepEqual(calls(), ['exec -i db sh', 'exec -i db sh']);
});

test('concurrent calls each get their own shell and run in parallel', async (t) => {
  const calls = pooledDocker(t);
  const started = Date.now();
  const outs = await Promise.all([1, 2, 3].map(i => dockerExecPooled(['exec', '-i', 'db', 'sh', '-c', `sleep 0.3; echo ${i}`])));
  assert.deepEqual(outs, ['1\n', '2\n', '3\n']);
  assert.ok(Date.now() - started < 850, 'the three calls overlapped');
  assert.equal(calls().length, 3);
});

test('closePooledShells makes the next call to that container start a new shell', async (t) => {
  const calls = pooledDocker(t);
  await dockerExecPooled(['exec', '-i', 'db', 'cat'], 'a\n');
  closePooledShells('db');
  await dockerExecPooled(['exec', '-i', 'db', 'cat'], 'b\n');
  assert.deepEqual(calls(), ['exec -i db sh', 'exec -i db sh']);
});

test('other argument shapes, a timeout and a NUL in stdin go to dockerRun unchanged', async (t) => {
  const calls = pooledDocker(t);
  installFakeDocker(t, 'printf "args:%s|" "$*"; cat');
  assert.equal(await dockerExecPooled(['ps']), 'args:ps|');
  assert.equal(await dockerExecPooled(['exec', 'db', 'cat'], 'x'), 'args:exec db cat|x');
  assert.equal(await dockerExecPooled(['exec', '-i', '-e', 'A=1', 'db', 'cat'], 'x'), 'args:exec -i -e A=1 db cat|x');
  assert.equal(await dockerExecPooled(['exec', '-i', 'db', 'cat'], 'x', { timeoutMs: 5000 }), 'args:exec -i db cat|x');
  assert.equal(await dockerExecPooled(['exec', '-i', 'db', 'cat'], 'a\0b'), 'args:exec -i db cat|a\0b');
  assert.throws(() => calls(), /ENOENT/, 'the logging fake was never reached');
});

test('an idle pooled shell does not keep the process alive', async (t) => {
  pooledDocker(t);
  const script = `import { dockerExecPooled } from ${JSON.stringify(new URL('../docker.mjs', import.meta.url).href)};
    process.stdout.write(await dockerExecPooled(['exec', '-i', 'db', 'cat'], 'done\\n'));`;
  const child = spawn(process.execPath, ['--input-type=module', '-e', script], { stdio: ['ignore', 'pipe', 'inherit'] });
  let out = '';
  child.stdout.on('data', d => { out += d; });
  const code = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error('the process was kept alive by its idle shell')); }, 5000);
    child.on('close', c => { clearTimeout(timer); resolve(c); });
  });
  assert.equal(code, 0);
  assert.equal(out, 'done\n');
});
