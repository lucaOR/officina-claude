import { mkdirSync, realpathSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "../helpers/expect.mjs";
import { GUARDED_NAMES, projectOf, slotKey, stateBase, stateDir } from "../../src/state/paths.mjs";
import { tempDir } from "../helpers/tmp.mjs";

const tmp = () => realpathSync(tempDir("state-paths-"));

describe("state paths", () => {
  it("projectOf prefers CLAUDE_PROJECT_DIR and falls back to the working folder", () => {
    expect(projectOf({ CLAUDE_PROJECT_DIR: "/p" }, "/c")).toBe("/p");
    expect(projectOf({}, "/c")).toBe("/c");
  });

  it("SDDFLOW_STATE_DIR wins over XDG_STATE_HOME, which wins over the home default", () => {
    expect(stateBase({ SDDFLOW_STATE_DIR: "/s", XDG_STATE_HOME: "/x" })).toBe("/s");
    expect(stateBase({ XDG_STATE_HOME: "/x" })).toBe(join("/x", "sddflow"));
    expect(stateBase({})).toMatch(/\.local[\\/]state[\\/]sddflow$/);
  });

  it("two spellings of one folder give one state dir", () => {
    const root = tmp();
    const real = join(root, "real");
    mkdirSync(real);
    symlinkSync(real, join(root, "link"));
    const env = { SDDFLOW_STATE_DIR: join(root, "state") };
    expect(stateDir(join(root, "link"), env)).toBe(stateDir(real, env));
  });

  it("different projects give different keys, with a 16 hex key", () => {
    const root = tmp();
    const env = { SDDFLOW_STATE_DIR: join(root, "state") };
    const a = stateDir(join(root, "a"), env);
    const b = stateDir(join(root, "b"), env);
    expect(a).not.toBe(b);
    expect(a).toMatch(/[\\/]state[\\/][0-9a-f]{16}$/);
  });

  it("slotKey is 16 hex, shared by an epic dir and its initiative dir", () => {
    const root = tmp();
    const init = join(root, "initiative-x");
    expect(slotKey(init)).toMatch(/^[0-9a-f]{16}$/);
    expect(slotKey(join(init, "epics", "E1"))).toBe(slotKey(init));
    expect(slotKey(join(root, "initiative-y"))).not.toBe(slotKey(init));
  });

  it("slotKey is the same through a symlinked project folder", () => {
    const root = tmp();
    const real = join(root, "real");
    mkdirSync(join(real, "initiative-x"), { recursive: true });
    symlinkSync(real, join(root, "link"));
    expect(slotKey(join(root, "link", "initiative-x"))).toBe(slotKey(join(real, "initiative-x")));
    // The initiative folder itself does not exist yet: the deepest existing ancestor is resolved.
    expect(slotKey(join(root, "link", "initiative-new"))).toBe(slotKey(join(real, "initiative-new")));
  });

  it("names the guarded entries", () => {
    expect(GUARDED_NAMES).toEqual([".claude/sddflow", "page.json", "page-key", "SDDFLOW_STATE_DIR"]);
  });
});
