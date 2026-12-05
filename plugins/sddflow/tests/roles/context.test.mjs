import { readFileSync } from "node:fs";
import { describe, expect, it } from "../helpers/expect.mjs";
import { roleContext } from "../../src/roles/context.mjs";
import { criterion, epicCriterion, epicSnapshot, epicSummary, snapshot, ticket } from "../fixtures/model.mjs";

const brief = { description: "Move the importer.", references: [{ label: "Doc", target: "http://x" }], notes: [{ at: "2026-12-01T00:00:00Z", text: "a note" }] };
const initiative = () =>
  snapshot({
    items: [criterion("AC-1", "Export works"), criterion("AC-2", "Import works")],
    brief,
    tickets: [ticket("T1")],
    model: { codes: { "AC-1": "C1", "AC-2": "C2" }, areas: [{ id: "a", name: "Area", criteria: ["AC-1"] }] },
    epics: [epicSummary({ criteria: [epicCriterion("C1", { refines: ["AC-1"] })] })],
  });
const epic = () => epicSnapshot({ brief, tickets: [ticket("T1")] });

/** The context text each role gets, frozen from the version where each agent's prompt was checked to carry it whole. Keys are `level|focus|role`. */
const frozen = JSON.parse(readFileSync(new URL("./fixtures/context.json", import.meta.url), "utf8"));
const ROLES = ["clarifier", "spec", "tickets", "verify", "replan", "checker", "splitter", "clusterer", "linker", "persona:developer"];

describe("roleContext", () => {
  for (const [level, make] of [["initiative", initiative], ["epic", epic]]) {
    for (const focus of [undefined, "C1"]) {
      describe(`${level} snapshot, focus ${focus ?? "none"}`, () => {
        for (const role of ROLES) {
          // The linker's focus is a ticket id; the old test gave it T1 whatever the focus, so only one key is frozen.
          if (role === "linker" && focus !== undefined) continue;
          it(`${role}: the context is the frozen text`, () => {
            const key = `${level}|${focus ?? "none"}|${role}`;
            expect(frozen[key], key).toBeTypeOf("string");
            expect(roleContext(role, make(), role === "linker" ? "T1" : focus)).toBe(frozen[key]);
          });
        }
      });
    }
  }

  it("freezes one text per case", () => {
    expect(Object.keys(frozen)).toHaveLength(38);
  });

  it("applies the clarifier's reduced digest", () => {
    const c = roleContext("clarifier", initiative());
    expect(c).not.toContain("\nItems:\n");
    expect(c).not.toContain("\nTickets:\n");
  });
});
