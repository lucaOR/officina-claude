// Waits for a queued sddflow job and prints its id. The skill runs it; see src/state/watch.mjs.
import { main } from "../../../src/state/watch.mjs";

if (import.meta.main === undefined) {
  process.stderr.write(`sddflow needs Node ^22.18.0 || >=24.2.0 (import.meta.main), running ${process.version}\n`);
  process.exitCode = 1;
}

if (import.meta.main) process.exitCode = await main(process.argv.slice(2), process.env);
