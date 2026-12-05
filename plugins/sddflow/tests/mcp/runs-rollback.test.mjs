import { spawnSync } from "node:child_process";
import { describe, expect, it } from "../helpers/expect.mjs";

describe("start_run rollback after the slot is taken", () => {
  it("passes its three module-mocked tests in a child node", () => {
    const env = { ...process.env };
    // Inside a test run, node:test would treat the child as part of the parent run and print no summary.
    delete env.NODE_TEST_CONTEXT;
    const r = spawnSync(process.execPath, ["--experimental-test-module-mocks", "--test", "runs-rollback.mocked.mjs"], {
      cwd: import.meta.dirname,
      env,
      encoding: "utf8",
    });
    const out = `${r.stdout}${r.stderr}`;
    expect(r.status, out).toBe(0);
    expect(out).toMatch(/^(ℹ|#) pass 3$/m);
    expect(out).toMatch(/^(ℹ|#) fail 0$/m);
  });
});
