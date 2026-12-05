import { open, readFile, rename as fsRename, rm, stat } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { createHash, randomBytes } from "node:crypto";
import { AsyncLocalStorage } from "node:async_hooks";

let renameImpl = null;

/** Test seam: inject a rename that fails to simulate a crash between temp write and rename. */
export function __setRename(fn) {
  renameImpl = fn;
}

/**
 * Registry of what this process wrote, keyed by resolved file path: the content hash of each recent
 * write. The file watcher asks `wasWrittenByApp` for a changed file and treats a match as an
 * internal change. Content hashes (rather than a time window) mean a hand edit made right after an
 * app write still counts as external, because its content differs. Entries expire after TTL.
 */
const WRITES_TTL_MS = 10_000;
// Kept on globalThis so every copy of this module (Next may bundle the store once per route) shares one registry.
const REGISTRY_KEY = Symbol.for("sddflow.internalWrites");
const g = globalThis;
const recent = (g[REGISTRY_KEY] ??= new Map());
const digest = (data) => createHash("sha256").update(data).digest("hex");

function register(path, data) {
  const key = resolve(path);
  const now = Date.now();
  const list = (recent.get(key) ?? []).filter((e) => now - e.at < WRITES_TTL_MS);
  const entry = { hash: digest(data), at: now };
  list.push(entry);
  recent.set(key, list);
  return entry;
}

/** True when `content` is what the app itself recently wrote to `path`. */
export function wasWrittenByApp(path, content) {
  const key = resolve(path);
  const now = Date.now();
  const list = (recent.get(key) ?? []).filter((e) => now - e.at < WRITES_TTL_MS);
  if (list.length === 0) recent.delete(key);
  else recent.set(key, list);
  const h = digest(content);
  return list.some((e) => e.hash === h);
}

/** Write data to a temp file in the same directory, fsync it, then rename over the target. */
export async function atomicWrite(path, data) {
  const tmp = join(dirname(path), `.${basename(path)}.${randomBytes(6).toString("hex")}.tmp`);
  // Registered before the rename, so the watcher can never see the change before the marker exists.
  const entry = register(path, data);
  try {
    const fh = await open(tmp, "w");
    try {
      await fh.writeFile(data);
      await fh.sync();
    } finally {
      await fh.close();
    }
    await (renameImpl ?? fsRename)(tmp, path);
  } catch (err) {
    const list = recent.get(resolve(path));
    if (list) recent.set(resolve(path), list.filter((e) => e !== entry));
    await rm(tmp, { force: true });
    throw err;
  }
}

const LOCK_NAME = ".sddflow.lock";
const STALE_MS = 30_000;
const POLL_MS = 25;
const queues = new Map();

/**
 * The locks the current async context holds, keyed by resolved folder. A hold is switched off
 * when its lock is released, so a promise or timer that outlives the lock sees an inactive
 * hold and queues like any other caller instead of running unlocked.
 */
const held = new AsyncLocalStorage();

/** Take the lock file and return the owner token written into it. */
async function acquireFileLock(lockPath) {
  const token = `${process.pid}:${randomBytes(8).toString("hex")}`;
  for (;;) {
    try {
      const fh = await open(lockPath, "wx");
      try {
        await fh.writeFile(token);
      } catch (err) {
        await fh.close();
        await rm(lockPath, { force: true });
        throw err;
      }
      await fh.close();
      return token;
    } catch (err) {
      if ((err).code !== "EEXIST") throw err;
      try {
        const st = await stat(lockPath);
        if (Date.now() - st.mtimeMs > STALE_MS) {
          await rm(lockPath, { force: true });
          continue;
        }
      } catch {
        continue; // lock vanished between open and stat; retry
      }
      await new Promise((r) => setTimeout(r, POLL_MS));
    }
  }
}

/** Remove the lock file only if it still carries our token (a stale-broken lock now belongs to someone else). */
async function releaseFileLock(lockPath, token) {
  try {
    if ((await readFile(lockPath, "utf8")) !== token) return;
  } catch {
    return;
  }
  await rm(lockPath, { force: true });
}

/**
 * Per-folder mutex: in-process queue plus an exclusive lock file for a second process.
 * initDir must already exist, because the lock file lives inside it.
 * Re-entrant: a call made inside fn for the same folder runs at once, so a composite
 * operation can hold the lock across several store calls. Nested calls must be awaited
 * one after another; concurrent nested calls (Promise.all) are not serialised against
 * each other. A call that starts inside fn but runs after the lock is released queues normally.
 */
export function withInitiativeLock(initDir, fn) {
  const dir = resolve(initDir);
  const mine = held.getStore();
  if (mine?.get(dir)?.active) return fn();
  const prev = queues.get(dir) ?? Promise.resolve();
  const run = prev.then(async () => {
    const lockPath = join(dir, LOCK_NAME);
    const token = await acquireFileLock(lockPath);
    const hold = { active: true };
    try {
      return await held.run(new Map([...(mine ?? []), [dir, hold]]), fn);
    } finally {
      hold.active = false;
      await releaseFileLock(lockPath, token);
    }
  });
  const tail = run.catch(() => undefined);
  queues.set(dir, tail);
  void tail.then(() => {
    if (queues.get(dir) === tail) queues.delete(dir);
  });
  return run;
}
