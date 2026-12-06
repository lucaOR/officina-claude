// Tests never run the real docker binary. A stand-in `docker` executable is put first on PATH
// for one test, and PATH is restored when the test ends.
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { __resetExecPoolForTest } from '../../docker.mjs';

// The exec pool is reset too: a pooled shell is a child of the stand-in it was spawned through, so
// one left in the pool would serve the next test with this test's docker.
function withPath(t, path, dir) {
  const saved = process.env.PATH;
  process.env.PATH = path;
  t.after(() => {
    __resetExecPoolForTest();
    process.env.PATH = saved;
    rmSync(dir, { recursive: true, force: true });
  });
}

// `body` is a /bin/sh script. It sees the docker arguments as $1, $2, ...
//
// With `shellClients`, the stand-in also serves dockerExecPooled's long-lived `exec -i <c> sh`: that
// call becomes a local sh whose PATH starts with one shim per named client, and each shim hands its
// call back to the stand-in as `exec -i <c> <client> <args...>`, the argv dockerRun would have
// passed. `body` then sees the same calls whichever path ran them, and never sees the shell itself.
// Without it, a `body` that reads stdin to its end holds the shell silent until the pool's ready
// timeout, and the call falls back to dockerRun 10 seconds late.
export function installFakeDocker(t, body, { shellClients = [] } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'scn-fake-docker-'));
  let serveShell = '';
  if (shellClients.length > 0) {
    const shims = join(dir, 'shims');
    mkdirSync(shims);
    for (const client of shellClients) {
      if (!/^[\w.-]+$/.test(client)) throw new Error(`installFakeDocker: bad client name ${client}`);
      writeFileSync(join(shims, client), `#!/bin/sh\nexec docker exec -i "$SCN_FAKE_CONTAINER" ${client} "$@"\n`);
      chmodSync(join(shims, client), 0o755);
    }
    serveShell = `if [ "$#" -eq 4 ] && [ "$1" = exec ] && [ "$2" = -i ] && [ "$4" = sh ]; then\n`
      + `  SCN_FAKE_CONTAINER=$3; export SCN_FAKE_CONTAINER\n  PATH='${shims}':$PATH; export PATH\n  exec sh\nfi\n`;
  }
  writeFileSync(join(dir, 'docker'), `#!/bin/sh\n${serveShell}${body}\n`);
  chmodSync(join(dir, 'docker'), 0o755);
  withPath(t, `${dir}:${process.env.PATH}`, dir);
}

// PATH holds nothing, so spawning `docker` fails with ENOENT.
export function removeDockerFromPath(t) {
  const dir = mkdtempSync(join(tmpdir(), 'scn-no-docker-'));
  withPath(t, dir, dir);
}
