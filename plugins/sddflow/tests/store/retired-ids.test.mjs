import { rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "../helpers/expect.mjs";
import { createEpic, deletedEpicText } from "../../src/store/epics.mjs";
import { initInitiative } from "../../src/store/initiative.mjs";
import { appendMemlog } from "../../src/store/memlog.mjs";
import { epicDir } from "../../src/store/scope.mjs";
import { addTicket, deletedTicketText } from "../../src/store/tickets.mjs";
import { tempDir } from "../helpers/tmp.mjs";

const story = (over = {}) => ({
  title: "A story", type: "story", description: "d", verify: "check it", unknown: "", ...over,
});
const note = (dir, text) =>
  appendMemlog(dir, { type: "note", source: "page", date: "2026-12-05", supersedes: null, text });

async function project() {
  return (await initInitiative(tempDir("retired-"), "a")).dir;
}

describe("retired ids", () => {
  it("never reissues a deleted epic's id", async () => {
    const init = await project();
    await createEpic(init, "One");
    await createEpic(init, "Two");
    await rm(epicDir(init, "E2"), { recursive: true });
    await note(init, deletedEpicText("E2", "Two"));
    expect((await createEpic(init, "Three")).id).toBe("E3");
  });

  it("never reissues a deleted ticket's id", async () => {
    const init = await project();
    const dir = epicDir(init, (await createEpic(init, "One")).id);
    await addTicket(dir, story());
    await addTicket(dir, story());
    await writeFile(join(dir, "tickets", "tickets.toml"),
      `[[ticket]]\nid = "T1"\ntitle = "A story"\ntype = "story"\ndescription = "d"\nverify = "check it"\nunknown = ""\n`);
    await note(dir, deletedTicketText("T2", "A story"));
    expect(await addTicket(dir, story())).toBe("T3");
  });

  it("without a note the next epic id is as before", async () => {
    const init = await project();
    await createEpic(init, "One");
    await createEpic(init, "Two");
    await rm(epicDir(init, "E2"), { recursive: true });
    expect((await createEpic(init, "Three")).id).toBe("E2");
  });

  it("a note about a point or a Criterion retires no ticket id", async () => {
    const init = await project();
    const dir = epicDir(init, (await createEpic(init, "One")).id);
    await addTicket(dir, story());
    await note(dir, "removed C4 by the owner");
    await note(dir, "removed P5 by the owner");
    expect(await addTicket(dir, story())).toBe("T2");
  });

  it("builds the note text", () => {
    expect(deletedEpicText("E2", "Two")).toBe("deleted epic E2 (Two) by the owner");
    expect(deletedTicketText("T2", "X")).toBe("deleted ticket T2 (X) by the owner");
  });
});
