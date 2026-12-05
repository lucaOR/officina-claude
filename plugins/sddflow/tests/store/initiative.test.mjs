import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "../helpers/expect.mjs";
import { initInitiative, listInitiatives, readTitle, setTitle } from "../../src/store/initiative.mjs";

const tmp = () => mkdtemp(join(tmpdir(), "init-"));

describe("initiative", () => {
  it("listInitiatives returns [] for a project without .claude/sddflow", async () => {
    expect(await listInitiatives(await tmp())).toEqual([]);
  });

  it("initInitiative creates the plugin layout and listInitiatives finds it", async () => {
    const root = await tmp();
    const ref = await initInitiative(root, "demo", ["docs/a.md"]);
    expect(ref.slug).toBe("demo");
    expect(await readFile(join(ref.dir, "initiative-demo.md"), "utf8")).toBe(
      "---\ncompanions:\n  - docs/a.md\n---\n\n# demo\n",
    );
    expect(await readFile(join(ref.dir, ".memlog.md"), "utf8")).toBe("");
    const other = await initInitiative(root, "a1");
    expect(await readFile(join(other.dir, "initiative-a1.md"), "utf8")).toContain("companions: []");
    await writeFile(join(root, ".claude", "sddflow", "initiative-file"), "x");
    await mkdir(join(root, ".claude", "sddflow", "other"));
    expect((await listInitiatives(root)).map((r) => r.slug)).toEqual(["a1", "demo"]);
  });

  it("a title becomes the heading and the folder layout is otherwise unchanged", async () => {
    const root = await tmp();
    const ref = await initInitiative(root, "billing", [], "Billing revamp");
    expect(await readFile(join(ref.dir, "initiative-billing.md"), "utf8")).toBe("---\ncompanions: []\n---\n\n# Billing revamp\n");
    await expect(initInitiative(root, "b2", [], "a\nb")).rejects.toThrow(/title/);
    expect(await readFile(join((await initInitiative(root, "b3", [], "  ")).dir, "initiative-b3.md"), "utf8")).toContain("# b3\n");
  });

  it("refuses a bad slug, a bad companion and an existing initiative", async () => {
    const root = await tmp();
    for (const s of ["", "Bad", "-x", "a b", "a/b"]) {
      await expect(initInitiative(root, s)).rejects.toThrow(/slug/);
    }
    await expect(initInitiative(root, "ok", ["../x"])).rejects.toThrow(/companion/);
    await expect(initInitiative(root, "ok", ["a b"])).rejects.toThrow(/companion/);
    await initInitiative(root, "ok");
    await expect(initInitiative(root, "ok")).rejects.toThrow(/already exists/);
  });

  describe("title", () => {
    const file = (ref) => join(ref.dir, `initiative-${ref.slug}.md`);

    it("readTitle gives the heading, or the slug when there is none", async () => {
      const root = await tmp();
      const ref = await initInitiative(root, "a1", [], "Nice name");
      expect(await readTitle(ref.dir)).toBe("Nice name");
      await writeFile(file(ref), "---\ncompanions: []\n---\n\nno heading here\n");
      expect(await readTitle(ref.dir)).toBe("a1");
      await writeFile(file(ref), "---\ncompanions: []\n---\n\n#  \n");
      expect(await readTitle(ref.dir)).toBe("a1");
    });

    it("setTitle rewrites only the first heading line", async () => {
      const root = await tmp();
      const ref = await initInitiative(root, "a1", ["docs/a.md"]);
      const body = "\nSome body\n\n# A later heading\n- list\n";
      await writeFile(file(ref), `---\ncompanions:\n  - docs/a.md\n---\n\n# a1\n${body}`);
      await setTitle(ref.dir, "  New name  ");
      expect(await readFile(file(ref), "utf8")).toBe(`---\ncompanions:\n  - docs/a.md\n---\n\n# New name\n${body}`);
      expect(await readTitle(ref.dir)).toBe("New name");
    });

    it("a '# ' line inside the front matter is not the heading", async () => {
      const root = await tmp();
      const ref = await initInitiative(root, "a1");
      await writeFile(file(ref), "---\n# comment\ncompanions: []\n---\n\n# a1\n");
      await setTitle(ref.dir, "T");
      expect(await readFile(file(ref), "utf8")).toBe("---\n# comment\ncompanions: []\n---\n\n# T\n");
    });

    it("setTitle adds a heading when the file has none, and an empty title falls back to the slug", async () => {
      const root = await tmp();
      const ref = await initInitiative(root, "a1", [], "Named");
      await setTitle(ref.dir, "   ");
      expect(await readTitle(ref.dir)).toBe("a1");
      await writeFile(file(ref), "---\ncompanions: []\n---\n\nbody\n");
      await setTitle(ref.dir, "Added");
      expect(await readFile(file(ref), "utf8")).toBe("---\ncompanions: []\n---\n# Added\n\nbody\n");
    });

    it("a '# ' line deeper in a heading-less body is not the heading", async () => {
      const root = await tmp();
      const ref = await initInitiative(root, "a1");
      await writeFile(file(ref), "---\ncompanions: []\n---\n\ntext\n# x\nmore\n");
      expect(await readTitle(ref.dir)).toBe("a1");
      await setTitle(ref.dir, "T");
      expect(await readFile(file(ref), "utf8")).toBe("---\ncompanions: []\n---\n# T\n\ntext\n# x\nmore\n");
      expect(await readTitle(ref.dir)).toBe("T");
    });

    it("handles CRLF front matter and a leading BOM", async () => {
      const root = await tmp();
      const ref = await initInitiative(root, "a1");
      const crlf = "---\r\n# comment\r\ncompanions: []\r\n---\r\n\r\n# a1\r\nbody\r\n";
      await writeFile(file(ref), crlf);
      expect(await readTitle(ref.dir)).toBe("a1");
      await setTitle(ref.dir, "T");
      expect(await readFile(file(ref), "utf8")).toBe(crlf.replace("# a1", "# T"));
      const bom = "\uFEFF---\n# comment\ncompanions: []\n---\n\n# a1\n";
      await writeFile(file(ref), bom);
      await setTitle(ref.dir, "T");
      expect(await readFile(file(ref), "utf8")).toBe(bom.replace("# a1", "# T"));
      expect(await readTitle(ref.dir)).toBe("T");
    });

    it("setTitle refuses a multi-line, control-character or over-long title and leaves the file alone", async () => {
      const root = await tmp();
      const ref = await initInitiative(root, "a1", [], "Keep");
      for (const bad of ["a\nb", "a\rb", "a\u0007b", "a\u0000b", "x".repeat(121)]) await expect(setTitle(ref.dir, bad)).rejects.toThrow(/title/);
      expect(await readTitle(ref.dir)).toBe("Keep");
      await setTitle(ref.dir, "x".repeat(120));
      expect((await readTitle(ref.dir)).length).toBe(120);
    });

    it("initInitiative applies the same title rules", async () => {
      const root = await tmp();
      await expect(initInitiative(root, "a1", [], "x".repeat(121))).rejects.toThrow(/title/);
      await expect(initInitiative(root, "a2", [], "a\u0007b")).rejects.toThrow(/title/);
    });
  });
});
