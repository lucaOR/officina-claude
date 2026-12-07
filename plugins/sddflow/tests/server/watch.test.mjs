import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "../helpers/expect.mjs";
import { logWork } from "../../src/actions/signoff.mjs";
import { watchInitiative } from "../../src/store/watch.mjs";
import { atomicWrite } from "../../src/store/fsx.mjs";
import { addItem, rewriteItems } from "../../src/store/imports.mjs";
import { addTicket } from "../../src/store/tickets.mjs";
import { tempDir } from "../helpers/tmp.mjs";

const row = { kind: "criterion", text: "Export works", status: "open", date: "2026-02-03", source: "n.yaml", commit: "abc1234" };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 4000) {
  const t = Date.now();
  while (!fn()) {
    if (Date.now() - t > ms) throw new Error("timeout");
    await sleep(20);
  }
}
async function ready() {
  const d = tempDir("watch-");
  // Written as the app writes it (initiative.mjs), so it is a known app write: macOS FSEvents can report
  // a write made just before the watch started, and a plain writeFile would then count as external.
  await atomicWrite(join(d, ".memlog.md"), "");
  await addItem(d, row);
  return d;
}

describe("watchInitiative", () => {
  it("an item edit made outside the app calls back with external true", async () => {
    const d = await ready();
    const seen = [];
    const stop = watchInitiative(d, (e) => seen.push(e));
    try {
      await sleep(100);
      const text = await readFile(join(d, "imports.toml"), "utf8");
      await writeFile(join(d, "imports.toml"), text.replace("Export works", "Export works fast"));
      await until(() => seen.includes(true));
    } finally {
      stop();
    }
  });

  it("a write made by the app does not mark external", async () => {
    const d = await ready();
    const seen = [];
    const stop = watchInitiative(d, (e) => seen.push(e));
    try {
      await sleep(100);
      await rewriteItems(d, (items) => items.map((i) => ({ ...i, text: "Export works faster" })));
      const id = await addTicket(d, { title: "t", type: "story", description: "", verify: "v", unknown: "" });
      await logWork(d, { ticket: id, date: "2026-11-30", hours: 1, note: "" });
      await until(() => seen.length > 0);
      await sleep(600);
      expect(seen.length).toBeGreaterThan(0);
      expect(seen).not.toContain(true);
    } finally {
      stop();
    }
  });

  it("an external edit to a non-item file notifies external", async () => {
    const d = await ready();
    const seen = [];
    const stop = watchInitiative(d, (e) => seen.push(e));
    try {
      await sleep(100);
      await writeFile(join(d, ".memlog.md"), "hand edit\n");
      await until(() => seen.includes(true));
    } finally {
      stop();
    }
  });

  it("keeps reporting after several app writes to the same file, each one a rename over it", async () => {
    const d = await ready();
    const seen = [];
    const stop = watchInitiative(d, (e) => seen.push(e));
    try {
      await sleep(100);
      for (let n = 1; n <= 3; n++) {
        await rewriteItems(d, (items) => items.map((i) => ({ ...i, text: `Export works ${n}` })));
        await until(() => seen.length >= n);
        await sleep(200);
      }
    } finally {
      stop();
    }
  });

  it("keeps reporting writes in a tickets folder created after the watch started", async () => {
    const d = await ready();
    const seen = [];
    const stop = watchInitiative(d, (e) => seen.push(e));
    try {
      await sleep(100);
      const t = { title: "t", type: "story", description: "", verify: "v", unknown: "" };
      for (let n = 1; n <= 3; n++) {
        await addTicket(d, t);
        await until(() => seen.length >= n);
        await sleep(200);
      }
    } finally {
      stop();
    }
  });

  it("stop closes the watcher: no callbacks afterwards", async () => {
    const d = await ready();
    const seen = [];
    const stop = watchInitiative(d, (e) => seen.push(e));
    stop();
    await writeFile(join(d, ".memlog.md"), "x\n");
    await sleep(500);
    expect(seen).toEqual([]);
  });
});
