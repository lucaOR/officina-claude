// Tests never run the real docker binary. A stand-in `docker` executable is put first on PATH
// for one test, and PATH is restored when the test ends.
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { __resetExecPoolForTest } from '../../docker.mjs';
import { shellPath, writeStandIn } from './stand-in.mjs';

// The exec pool is reset too: a pooled shell is a child of the stand-in it was spawned through, so
// one left in the pool would serve the next test with this test's docker.
//
// A test may install a second stand-in after the first. Each install builds PATH and NODE_OPTIONS
// from the values the process had before the first one, so the second replaces the first rather
// than stacking on it (the first one's --require would otherwise still win on Windows), and the
// last install to be undone puts the originals back whatever order the hooks run in.
let installs = 0;
let original = null;

function withPath(t, path, dir, nodeOptions) {
  if (installs++ === 0) original = { PATH: process.env.PATH, NODE_OPTIONS: process.env.NODE_OPTIONS };
  process.env.PATH = path(original.PATH);
  const options = [original.NODE_OPTIONS, nodeOptions].filter(Boolean).join(' ');
  if (options) process.env.NODE_OPTIONS = options;
  else delete process.env.NODE_OPTIONS;
  t.after(() => {
    __resetExecPoolForTest();
    if (--installs === 0) {
      process.env.PATH = original.PATH;
      if (original.NODE_OPTIONS === undefined) delete process.env.NODE_OPTIONS;
      else process.env.NODE_OPTIONS = original.NODE_OPTIONS;
    }
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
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
      + `  SCN_FAKE_CONTAINER=$3; export SCN_FAKE_CONTAINER\n  PATH='${shellPath(shims)}':$PATH; export PATH\n  exec sh\nfi\n`;
  }
  const nodeOptions = writeStandIn(dir, `#!/bin/sh\n${serveShell}${body}\n`);
  withPath(t, saved => `${dir}${delimiter}${saved}`, dir, nodeOptions);
}

// PATH holds nothing, so spawning `docker` fails with ENOENT.
export function removeDockerFromPath(t) {
  const dir = mkdtempSync(join(tmpdir(), 'scn-no-docker-'));
  withPath(t, () => dir, dir);
}
