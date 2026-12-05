import { describe, it, expect, beforeEach, afterEach } from "../helpers/expect.mjs";
import { mkdtemp, rm, readFile, writeFile, readdir, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mkdir } from "node:fs/promises";
import { wasWrittenByApp, atomicWrite, withInitiativeLock, __setRename } from "../../src/store/fsx.mjs";

let dir;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "fsx-"));
});
afterEach(async () => {
  __setRename(null);
  await rm(dir, { recursive: true, force: true });
});

describe("atomicWrite", () => {
  it("writes a new file", async () => {
    const p = join(dir, "a.txt");
    await atomicWrite(p, "hello");
    expect(await readFile(p, "utf8")).toBe("hello");
    await atomicWrite(p, new Uint8Array([104, 105]));
    expect(await readFile(p, "utf8")).toBe("hi");
  });

  it("leaves the old file intact when the process is killed between temp write and rename", async () => {
    const p = join(dir, "a.txt");
    await writeFile(p, "old");
    __setRename(async () => {
      throw new Error("killed");
    });
    await expect(atomicWrite(p, "new")).rejects.toThrow("killed");
    expect(await readFile(p, "utf8")).toBe("old");
    expect((await readdir(dir)).sort()).toEqual(["a.txt"]);
  });
});

describe("withInitiativeLock", () => {
  it("serialises 50 concurrent read-modify-write increments to 50", async () => {
    const p = join(dir, "n.txt");
    await writeFile(p, "0");
    await Promise.all(
      Array.from({ length: 50 }, () =>
        withInitiativeLock(dir, async () => {
          const n = Number(await readFile(p, "utf8"));
          await new Promise((r) => setTimeout(r, 1));
          await atomicWrite(p, String(n + 1));
        }),
      ),
    );
    expect(await readFile(p, "utf8")).toBe("50");
  });

  it("releases after fn throws", async () => {
    await expect(withInitiativeLock(dir, async () => { throw new Error("boom"); })).rejects.toThrow("boom");
    await expect(withInitiativeLock(dir, async () => "ok")).resolves.toBe("ok");
    await expect(stat(join(dir, ".sddflow.lock"))).rejects.toThrow();
  });

  it("breaks a stale lock file older than 30s", async () => {
    const lock = join(dir, ".sddflow.lock");
    await writeFile(lock, "999999");
    const old = new Date(Date.now() - 60_000);
    const { utimes } = await import("node:fs/promises");
    await utimes(lock, old, old);
    await expect(withInitiativeLock(dir, async () => "ok")).resolves.toBe("ok");
  });

  it("waits for a fresh lock file held by another process", async () => {
    const lock = join(dir, ".sddflow.lock");
    await writeFile(lock, "other");
    setTimeout(() => void rm(lock), 150);
    const t = Date.now();
    await withInitiativeLock(dir, async () => undefined);
    expect(Date.now() - t).toBeGreaterThanOrEqual(100);
  });
});

describe("withInitiativeLock re-entrancy", () => {
  it("lets a nested call for the same folder run instead of deadlocking", async () => {
    const r = await withInitiativeLock(dir, () => withInitiativeLock(dir, async () => "inner"));
    expect(r).toBe("inner");
  });
});

describe("withInitiativeLock hold scope and owner check", () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  async function stalePromiseQueues(start) {
    const log = [];
    const lates = [];
    await withInitiativeLock(dir, async () => {
      start(() => {
        const late = withInitiativeLock(dir, async () => {
          log.push("late-in");
          await sleep(60);
          log.push("late-out");
        });
        lates.push(late);
        return late;
      });
    });
    await sleep(20);
    const other = withInitiativeLock(dir, async () => {
      log.push("other-in");
      await sleep(60);
      log.push("other-out");
    });
    await sleep(80);
    await Promise.all([...lates, other]);
    return log;
  }

  it("a promise started inside the lock that calls it after release queues behind a holder", async () => {
    const log = await stalePromiseQueues((go) => void sleep(0).then(() => sleep(40)).then(go));
    // the late call starts at ~40ms, after the other holder took the lock at ~20ms
    expect(log).toEqual(["other-in", "other-out", "late-in", "late-out"]);
  });

  it("a setTimeout started inside the lock queues behind a holder", async () => {
    const log = await stalePromiseQueues((go) => void setTimeout(() => void go(), 40));
    expect(log).toEqual(["other-in", "other-out", "late-in", "late-out"]);
  });

  it("a nested call spelled dir + '/' does not deadlock", async () => {
    await expect(withInitiativeLock(dir, () => withInitiativeLock(`${dir}/`, async () => "ok"))).resolves.toBe("ok");
  });

  it("a nested call for a distinct folder takes that folder's own lock", async () => {
    const other = join(dir, "sub");
    await mkdir(other);
    await withInitiativeLock(dir, () =>
      withInitiativeLock(other, async () => {
        await stat(join(other, ".sddflow.lock"));
        await stat(join(dir, ".sddflow.lock"));
      }),
    );
    await expect(stat(join(other, ".sddflow.lock"))).rejects.toThrow();
    await expect(stat(join(dir, ".sddflow.lock"))).rejects.toThrow();
  });

  it("an unrelated folder's chain is not blocked by a long holder", async () => {
    const other = join(dir, "sub2");
    await mkdir(other);
    const t = Date.now();
    const slow = withInitiativeLock(dir, () => sleep(150));
    await withInitiativeLock(other, async () => undefined);
    expect(Date.now() - t).toBeLessThan(120);
    await slow;
  });

  it("the lock file exists exactly once while held, even with nested calls", async () => {
    await withInitiativeLock(dir, async () => {
      await withInitiativeLock(dir, async () => undefined);
      expect((await readdir(dir)).filter((f) => f === ".sddflow.lock")).toHaveLength(1);
    });
    expect(await readdir(dir)).toEqual([]);
  });

  it("a holder that outran the stale limit does not delete the new owner's lock", async () => {
    const lock = join(dir, ".sddflow.lock");
    const { utimes } = await import("node:fs/promises");
    await withInitiativeLock(dir, async () => {
      // another process breaks our "stale" lock and takes it
      await rm(lock);
      await writeFile(lock, "999:newowner");
      await utimes(lock, new Date(), new Date());
    });
    expect(await readFile(lock, "utf8")).toBe("999:newowner");
  });
});

describe("internal-write registry", () => {
  it("flags different content written shortly after an app write as external", async () => {
    const p = join(dir, "r.txt");
    await atomicWrite(p, "app content");
    expect(wasWrittenByApp(p, "app content")).toBe(true);
    expect(wasWrittenByApp(p, "a hand edit")).toBe(false);
  });

  it("is shared through globalThis so duplicated module instances see the same writes", () => {
    const reg = (globalThis)[Symbol.for("sddflow.internalWrites")];
    expect(reg).toBeInstanceOf(Map);
  });
});
