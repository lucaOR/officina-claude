import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "../helpers/expect.mjs";
import { addFinding, closeFinding, loadFindings } from "../../src/store/findings.mjs";

const make = () => mkdtemp(join(tmpdir(), "findings-"));

describe("findings store kinds", () => {
  it("a no-finish-line finding reloads with its kind", async () => {
    const d = await make();
    await addFinding(d, { kind: "no-finish-line", text: "no end" });
    expect((await loadFindings(d))[0].kind).toBe("no-finish-line");
  });

  it("an unknown kind is refused and the message lists the new kinds", async () => {
    const d = await make();
    await expect(addFinding(d, { kind: "bogus", text: "x" })).rejects.toThrow(/no-finish-line/);
  });

  it("a findings.toml with only the four old kinds loads", async () => {
    const d = await make();
    const row = (id, kind) => `[[finding]]\nid = "${id}"\nkind = "${kind}"\ntext = "t"\nrefs = []\nstatus = "open"\nclosedReason = ""\n`;
    await writeFile(join(d, "findings.toml"), ["contradiction", "duplicate", "gap", "ambiguity"].map((k, i) => row(`F${i + 1}`, k)).join("\n"));
    expect(await loadFindings(d)).toHaveLength(4);
  });

  it("finding ids are never reused after a close; refs is an array", async () => {
    const d = await make();
    await addFinding(d, { kind: "duplicate", text: "a", refs: ["C1", "C2"] });
    await closeFinding(d, "F1", "ok");
    const f2 = await addFinding(d, { kind: "ambiguity", text: "b" });
    expect(f2.id).toBe("F2");
    const all = await loadFindings(d);
    expect(all[0]).toMatchObject({ id: "F1", refs: ["C1", "C2"], status: "closed", closedReason: "ok" });
    await expect(closeFinding(d, "F9", "x")).rejects.toThrow();
  });
});
