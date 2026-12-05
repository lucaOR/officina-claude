import { loadSnapshot } from "../../src/store/snapshot.mjs";

/** What the user's screen shows when they press Confirm initiative: the Brief hash and the open-finding count. */
export async function seen(d) {
  const { digest, openFindings } = (await loadSnapshot(d)).view.readiness;
  return { digest, openFindings };
}
