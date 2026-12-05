// Dev only: writes a small fixture project with one initiative (two Criteria, one epic) for trying the page by hand.
// usage: node tools/page-fixture.mjs <dir>
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { addCriterion } from "../src/actions/text.mjs";
import { createEpic } from "../src/store/epics.mjs";
import { initInitiative } from "../src/store/initiative.mjs";

const dir = process.argv[2];
if (!dir) {
  console.error("usage: node tools/page-fixture.mjs <dir>");
  process.exit(2);
}
const project = resolve(dir);
await mkdir(project, { recursive: true });
const init = (await initInitiative(project, "demo", [], "Demo initiative")).dir;
await addCriterion(init, { text: "Users can sign in" });
await addCriterion(init, { text: "Users can sign out" });
await createEpic(init, "Sign in");
console.log(project);
