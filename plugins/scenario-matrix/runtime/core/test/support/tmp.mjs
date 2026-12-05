// Temp folders that this test process removes when it exits, so that a run leaves nothing in the temp dir.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const made = [];
process.on('exit', () => {
  for (const dir of made) {
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
    } catch {
      // A folder that will not go, such as one a child process still writes to, must not fail the run.
    }
  }
});

/** A new folder `<prefix>XXXXXX` under the temp dir, removed when this process exits. */
export function tempDir(prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  made.push(dir);
  return dir;
}
