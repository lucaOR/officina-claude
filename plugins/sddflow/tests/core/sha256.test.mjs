import { createHash } from "node:crypto";
import { describe, expect, it } from "../helpers/expect.mjs";
import { sha256 } from "../../src/core/sha256.mjs";

describe("sha256", () => {
  it("matches node:crypto for empty, short, block-edge and unicode input", () => {
    for (const s of ["", "abc", "a".repeat(55), "a".repeat(56), "a".repeat(64), "a".repeat(1000), "caffè ☕ 日本"]) {
      expect(sha256(s)).toBe(createHash("sha256").update(s).digest("hex"));
    }
  });
});
