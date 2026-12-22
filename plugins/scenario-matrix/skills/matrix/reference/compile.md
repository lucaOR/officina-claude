# Compile procedure (`<epic> compile [selection]`)

Turns a built row into an executable script under `<scn>/_scripts/<epic>/<id>.mjs` and
proves it live before the row is trusted. The proof is two runs: a rehearsal, which must pass, and a
control run, which makes the row's claim false and must fail. A compiled script shares the
whole-file exit contract: `0` OK, `1` KO, `2` INCONCLUSIVE, `3` STALE, `4` BLOCKED. STALE means the script's own
runtime gate found the `compiledFrom` it was given no longer matches the row's current hash.
`run.mjs --plan` reports the same underlying condition statically, from the header line, before any
script runs (see step 4 of the Procedure for how the two relate). BLOCKED means a precondition
failed: a failure inside `arrange`, a cast that throws, or an environment that is down. Rehearsal at
compile time only ever meaningfully lands on `0`/`1`/`2`. A script can't be STALE against the row it
was just compiled from, and a BLOCKED rehearsal reads as a compile-time precondition problem to fix,
not a result to stamp.

Read `<scn>/_lib/harness-api.md` and `<scn>/_lib/project-api.md` before
compiling. Together they list the names a compiled script may import. They are the core's Screenplay
names, one section per installed adapter (its ability, its activities and its raw levers), then the
project's own tasks and questions. This page never lists them by name. A name those pages do not
document does not exist yet (see Ops with no lever yet).

## The shape of a compiled script

A compiled script is a Screenplay. It gets its actor with `actorCalled` and the row's `actor` as a
quoted literal, for example `actorCalled('admin')`. It wraps every precondition in `arrange`, and
then lets the actor attempt the behaviour and check the outcome. It imports only three kinds of name
from `_lib/index.mjs`. They are the Screenplay names (`scenario`, `Ensure`, `equals` and the rest of
the core page), the interactions and questions of the installed adapters, and the project's own
tasks and questions. It never imports an adapter's raw lever (`apiClient`, `openBrowser` and the
like). The `raw-lever` lint rule fails a script that does, because a raw lever belongs to a task in
the project's `_lib`. The `actor` lint rule fails a script whose row names an `actor` and that never
calls `actorCalled` with that name.

```js
#!/usr/bin/env node
// scenario: X-01 compiled_from: 1a2b3c4d5e6f
import { scenario, Ensure, equals, Send, GetRequest, LastResponse, SignIn } from '../../_lib/index.mjs';

scenario('X-01', async ({ actorCalled, arrange, control }) => {
  const order = control ? 41 : 42; // 41 exists
  const admin = actorCalled('admin');
  await arrange(() => admin.attemptsTo(SignIn.withTheirOwnCredentials()));
  await admin.attemptsTo(
    Send.a(GetRequest.to('api', `/orders/${order}`)),
    Ensure.that(LastResponse.status(), equals(404)),
  );
}, { metaUrl: import.meta.url, compiledFrom: '1a2b3c4d5e6f', control: 'the order exists' });
```

`SignIn` is a task of the project, invented for the example. Your names come
from `_lib/harness-api.md` and `_lib/project-api.md`.

`control` is false in a normal run. In the control run it is true, and the body then changes an
input, a precondition or the action so that `expected` no longer holds. The `control` key describes
that change.

### Choosing a control

- The control changes an input, a precondition or the action. It never changes an `Ensure` or its expected value, because the opposite of a passing assert always fails and proves nothing.
- It obeys the dedicated-database rules, and it undoes or re-seeds whatever it adds, because the next run starts after it.
- For a row that claims "nothing happens", skipping the action still passes. The control must make the thing happen.
- Change something the asserts read through the product. If the control makes a task throw before any `Ensure`, that is a crash and not a proof.
- Never put an `Ensure` in a retry loop. A control run records its first failure as the proof, even if a later try would hold.
- Read the asserts that failed. Each one must have failed because of the declared change, and not because of what the rehearsal left behind. A script that cannot pass twice in a row fails its second run whatever the control does, so make it repeatable first.
- Read the asserts that held, and any that were not reached. Each one is a clause that this control did not falsify.

Section 7 of `<scn>/AUTHORING.md` carries the same rules. A project set up before 0.5.0 keeps its own
copy of that file without them, so follow this list there.

### How a failure is typed

The typing follows the phase. Inside `arrange`, a `Ko` or an untyped throw
becomes BLOCKED, because a failed precondition says nothing about the product,
and `Inconclusive` keeps its type. Outside it, a failed `Ensure` is KO, an
ability that finds the environment broken throws `Blocked`, and an untyped
throw is KO. Preparing an actor is arrangement too, so a cast that throws, or
an ability that cannot initialise, is BLOCKED.

## Ops with no lever yet

An authorable op can have no exported activity in `_lib/index.mjs`. Check `_lib/harness-api.md`.
Unless the project has written one, `env-file: {service, set, restart}` and the scenario-level
`artifact: {kind, source, target?}` op have none (a run-level `infra.artifacts` entry is a different
shape — the project's bring-up injects it, not a script-level lever). An op the project declares is
in the same state until the project writes its lever. If a row's `setup`/`mutate` carries such an
op, do not hand-roll it when writing the script. That means no raw `fs` write to a service's `.env`,
no raw copy into a container, no shelling out around `index.mjs`. A compiled script imports only
from `index.mjs`. `lint.mjs` does refuse an import under `_lib/` that isn't `index.mjs`, but a
hand-rolled version built on `node:fs` or `node:child_process` — neither of which is under `_lib/` —
lints clean. It is exactly the kind of environment-reach-outside-the-lib the lint exists to prevent.
Build the missing lever instead.

The same rule covers an API-only row, one that drives the product over HTTP with no browser at all.
The `Send` interaction and the `LastResponse` questions of the http adapter's page are the way to do
it, through an actor whose cast entry gave it `CallAnApi` (and whatever task of the project's signs
it in). The ability carries its own cookie jar. Do not reach for `node:https` or a shelled-out
`curl` because the row happens not to need a page.

A fixture op can also have a lever-free route. A stub that re-reads its fixture file from disk on
every request can serve a fixture every scenario shares from a versioned file under `_infra/`. That
fixture is already being served by the time a script runs. The script then **verifies** the fixture
instead of writing it. It duplicates the literals it depends on and `blocked()`s if the stub is not
serving them, so a fixture change fails loudly at the precondition rather than silently downstream.
That works only for additive, shared fixture state. A row needing a fixture that contradicts another
row's must call the fixture lever instead, because rewriting the tracked file mid-run is the same
violation as hand-rolling `env-file`.

The route is one of two:
- Build the lever in `_lib` first, with its guard, wrap it in a task, and
  then compile against the task. For `env-file`: snapshot the target file before writing, restore it
  even when the scenario fails, and refuse a `set` that would repoint a DB host/name outside the
  `scn_*` stack. For `artifact`: refuse an absolute, `..`-escaping, or product-tree source. This is
  the same rule the authoring-time self-check (`check.mjs`, Self-check after every write in
  `${CLAUDE_SKILL_DIR}/SKILL.md`) already enforces on the yaml, now needed at execute time too.
  Document the new lever in `_lib/project-api.md`.
- Or leave the row uncompiled. That is safe and visible, not a silent gap:
  `run.mjs` records an uncompiled row as `BLOCKED` with `why: 'uncompiled'`
  and never executes it.

## Procedure

1. Require the scn stack up and `_lib/selftest.mjs` green before compiling
   anything — compiling against a broken lever bakes in a false green:
   ```bash
   cd <repo-root>/<scn>
   node _lib/selftest.mjs <epic>
   ```
   `selftest: N check(s) ran, M failed` with `M` above `0` — stop and fix the
   lever (or ask) before writing any script against it.
2. Run the setup rehearsal. A database adapter that has one adds a section
   about it to `_lib/harness-api.md`, with the command to run over the matrix. It executes every
   scenario's `db` setup statements against the real schema without leaving a change in the scenario
   databases. A statement that does not fit the schema is therefore found before any script is
   written against it. The rehearsal is mandatory before a row is stamped `verified`: a row whose
   setup fails it gets its `setup` fixed first, never a `verified` stamp. If no installed adapter's
   page has a rehearsal section, say that the pre-rehearsal is unavailable for this project; the
   rehearsal of the compiled script (step 5) still applies.
3. Read the row plus the code under test; resolve endpoints and selectors.
4. Write `_scripts/<epic>/<id>.mjs` in the shape above, importing from
   `_lib/index.mjs` and nothing else, with asserts derived from `expected`. Get the actor with
   `actorCalled('<actor>')`, writing the name the row's `actor` field gives as a quoted literal,
   never as a variable such as `row.actor`. This is because the lint rule looks for the literal. A
   row without an `actor` has no name to hold the script to. Even so, the actor that acts in its
   script is still named as a quoted literal, and the cast must list that name. `index.mjs` is the
   single import surface (a host/container rename then stays a one-file edit). `lint.mjs` does
   enforce that specifier rule: any import under `_lib/` whose tail is not `index.mjs` fails the
   lint. That rule is load-bearing, because the process-boundary helpers behind the adapters stay
   unreachable from a script only while every import goes through `index.mjs`, where the `raw-lever`
   rule can see it. If a script needs a task or question that `index.mjs` lacks, write it in the
   project's `_lib`, using the raw levers there, and export it by name through
   `project-exports.mjs`, which the generated `index.mjs` re-exports. Never open a second import
   path. What `lint.mjs` canNOT see, so do not read a clean lint as proof of it: it is a textual
   matcher, not a call-graph analysis. A script that imports `node:child_process` directly, or
   assembles a shell string at run time, lints clean. The shell-string rules the adapters add (the
   `Lint:` lines under each adapter's "Other contributions" in `_lib/harness-api.md`) match literal
   text at the call site, not argv arrays. Clean means "no known bypass shape is present"; reading
   the script is still the guarantee. The file needs a `#!/usr/bin/env node` shebang and a header
   line reading exactly `// scenario: <id> compiled_from: <hash>`. `lint.mjs` parses that header
   line statically. The header's id must equal the row id, and whenever the CLI supplies the row's
   current hash the header's hash must equal it too. A header left stale against a row that changed
   since compile therefore fails lint with a "recompile" message rather than passing silently.
   `lint.mjs` also requires a `scenario(...)` wrapper call to be present at all (see Self-check in
   `${CLAUDE_SKILL_DIR}/SKILL.md`). Neither of those static checks is what the *runtime* staleness
   gate reads, though. `scenario()`'s only staleness input is the `compiledFrom` key of its own
   third argument: `scenario(id, fn, { metaUrl: import.meta.url, compiledFrom: '<hash>' })`. Its
   internal `checkStale()` opens with `if (!compiledFrom) return;`, so a script whose `scenario()`
   call omits `compiledFrom` never checks staleness at runtime — silently, forever, with no error
   and no warning. `lint.mjs` does not catch the omission either: its wrapper check is a bare
   `scenario('` regex that never inspects the third argument. This is not a theoretical gap.
   `run.mjs`'s run loop only special-cases `uncompiled` scripts. A `stale` script is spawned exactly
   like a `fresh` one, so the driver has no independent backstop and relies entirely on the script's
   own runtime gate to self-report `STALE`. So the compile step must write BOTH the header line AND
   pass `{ metaUrl: import.meta.url, compiledFrom }` as the `scenario()` call's third argument,
   using the same hash for the header and for `compiledFrom`. Never write one without the other.
   Every script also declares a control: the body reads `control` from its context, and the third
   argument describes the change in its `control` key. "Choosing a control" above says how to choose
   one.
5. Prove the script:
   ```bash
   cd <repo-root>/<scn>
   node _lib/prove.mjs <epic> <id>
   ```
   It rehearses the script and, when the rehearsal is OK and ran at least one assert, runs it again
   with `--control`. Its last lines give the verdict, the asserts that failed, the asserts that
   still held, and what the control run did not reach.
6. Act on the exit code:

   | Exit | Meaning | What to do |
   |---|---|---|
   | 0 | proved | Read the failed asserts and every line marked `review`, then stamp the row as below. |
   | 1 | the rehearsal is KO | Decide script-wrong or product-wrong, as below. |
   | 2 | the rehearsal is INCONCLUSIVE | The assert is subjective-UX and the script correctly called `inconclusive()` rather than guessing. Keep that call and record `compiled: "pending inconclusive"`. |
   | 3, 4, 5 | the rehearsal is STALE, BLOCKED or SKIPPED | Fix the cause and rerun. Stamp nothing. |
   | 6 | no red proof | No assert ran, the script passes with its claim made false, or the control run failed no assert. Fix the assert or the control and rerun. If no control can exist, record `compiled: "pending no-control: <reason>"`. |

   - **The stamp** is `script` (the path just written), `compiled_from` (the hash `_lib/hash.mjs`'s
     `compiledFrom()` computed for this row), and `compiled: "verified <date>"`. Only exit `0` earns it.
   - **Failed asserts** are the proof only if the declared change caused them. When one failed because
     of what the rehearsal left behind, make the script repeatable and rerun.
   - **Held asserts**, and asserts not reached, do not block the stamp, because one control rarely
     falsifies every clause. Each one is a clause this control did not test, so check that it still
     reads the product.
   - **Script-wrong** is a bad selector, endpoint or assert in the script itself: fix the script and
     rerun.
   - **Product-wrong** means the code under test does not do what `expected` says: leave
     `compiled: "pending <bug ref>"` and report the bug. Never bend the script's assert to match what
     was observed.

After compiling, run the compile-time checks in Self-check
(`${CLAUDE_SKILL_DIR}/SKILL.md`) to confirm the epic's overall compile state.
