// Waits for a queued sddflow job and prints its id. The skill runs it; see src/state/watch.mjs.
import { main } from "../../../src/state/watch.mjs";

if (import.meta.main) process.exitCode = await main(process.argv.slice(2), process.env);
