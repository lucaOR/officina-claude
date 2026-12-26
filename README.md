<p align="center">
  <img src=".github/assets/logo.svg" width="240" alt="officina-claude logo: the Claude Code mascot in pixel art, wearing a yellow hard hat and holding a wrench">
</p>
<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/assets/wordmark-dark.svg">
    <img src=".github/assets/wordmark-light.svg" height="60" alt="officina-claude">
  </picture>
</h1>

<p align="center">
  <img src="https://img.shields.io/badge/plugins-7-D97757" alt="7 plugins">
  <img src="https://img.shields.io/badge/Claude%20Code-plugin%20marketplace-1d1d1f" alt="Claude Code plugin marketplace">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-2f7d4f" alt="MIT licence"></a>
</p>

<p align="center">
  Claude Code plugins from the workshop, for developers who use Claude Code every day on real projects.
</p>

<p align="center">
  <a href="#install">Install</a> · <a href="#pick-by-problem">Pick by problem</a> · <a href="#plugins">Plugins</a> · <a href="#requirements-and-scope">Requirements</a> · <a href="CONTRIBUTING.md">Contributing</a>
</p>

## Install

In Claude Code:

```
/plugin marketplace add lucaOR/officina-claude
/plugin install session@officina-claude
```

Install the other plugins the same way, with their own name before `@officina-claude`.

<details>
<summary>Offer the plugins to everyone who opens a project</summary>

To have a project offer the plugins to everyone who opens it, commit this to the
project's `.claude/settings.json`:

```json
{
  "extraKnownMarketplaces": {
    "officina-claude": {
      "source": { "source": "github", "repo": "lucaOR/officina-claude" }
    }
  },
  "enabledPlugins": {
    "session@officina-claude": true,
    "token-hygiene@officina-claude": true,
    "planner-companion@officina-claude": true,
    "diagrams@officina-claude": true,
    "scenario-matrix@officina-claude": true,
    "knowledge@officina-claude": true,
    "sddflow@officina-claude": true
  }
}
```

</details>

Plugin skills are namespaced by plugin: type `/session:handoff`, not
`/handoff`. The bare name does not resolve.

## Pick by problem

| Problem | Plugin |
|---|---|
| `/compact` summaries lose the thread, or a new session starts cold | [`session`](#session) (`/session:handoff`) |
| A vague idea needs pinning down before anyone writes code | [`session`](#session) (`/session:refine`) |
| A session after a handoff needs a detail that its note left out | [`session`](#session) (`/session:recall`) |
| You can't tell which sessions or habits burn your token budget | [`token-hygiene`](#token-hygiene) |
| Whole-file reads, re-reads and long test logs swell the context before compaction kicks in | [`token-hygiene`](#token-hygiene) |
| A plan drifts from what you meant, and reviewing it in the terminal is slow | [`planner-companion`](#planner-companion) |
| You want a sequence, workflow, ER, state, tree, timeline or architecture diagram without Mermaid, a browser or network | [`diagrams`](#diagrams) |
| Behaviour regressions in a web app or API slip through because nobody lists the scenarios | [`scenario-matrix`](#scenario-matrix) |
| A large piece of work needs a Brief, acceptance criteria and tickets that the owner signs off, with agents that cannot sign for you | [`sddflow`](#sddflow) |
| Claude forgets the project's conventions and repeats mistakes it was already corrected on | [`knowledge`](#knowledge) (`/knowledge:kb`) |

## Plugins

The examples below come from one demo project, a small bookshop's checkout. The screenshots and
diagrams are real plugin output, and so is the knowledge digest line. The handoff note, the
scenario row and the knowledge rule are written by hand, in the formats the plugins use.

### `session`

`/session:handoff` writes the session's state to a note under `~/.claude/handoff/` and prints a
one-line pointer to that note. When the turn ends, the plugin's auto-clear mod runs `/clear` and
submits the pointer for you, so the next session starts from the note instead of from a
`/compact` summary and the conversation it retains. If the mod does not run, you run `/clear` and
paste the pointer yourself.
`/session:refine` interviews you about a vague idea before any of that, one question per
message, until the idea becomes an intent draft with a purpose, done-criteria and non-goals.
Once you commit that draft as `.claude/intents/<slug>.md`, each handoff note quotes its goal
verbatim, and the pivot gate checks each new note against it. `/session:recall` gets back what a
note left out: it searches an archive of earlier sessions, the session's own handoff chain first.

- `/session:handoff`: write the note and print the pointer. `boundary` or `mid` forces the
  mode, which is a result summary for a finished task and a working-state snapshot for an
  unfinished one.
- Auto-clear: the handoff leaves a flag at `~/.claude/handoff/<session-id>.autoclear`, and the
  mod acts on it once the turn ends. It skips, with a toast and a transcript line that say
  why, when the turn was interrupted or failed, when you have typed a draft in the input box, or
  when the flag is older than 30 minutes. It also skips when the last auto-clear in the same project was less than
  `minGapMinutes` ago (a plugin option, 2 by default, 0 turns it off), and after 12 auto-clears
  in an hour. The printed pointer is always the manual fallback.
- `/session:refine`: interview a vague idea into an intent draft at
  `~/.claude/refine/<slug>/draft.md`. `/session:refine resume <slug>` picks one up again.
- `/session:recall <query>`: a subagent searches the session's handoff chain, then the rest of
  the project, and returns short excerpts. `--all` widens the search to every archived project,
  and `/session:recall forget <session-id|this>` deletes a session from the archive. The
  archive lives in `~/.claude/recall/` and keeps a session for 180 days, which
  `RECALL_RETENTION_DAYS` changes. `RECALL_DISABLE=1` in a project's settings keeps that project
  out and deletes what is already archived for it, and `[recall:skip]` in a prompt keeps one
  session out.
- Hooks, which need no command: the pivot gate judges each note against its intent file in the
  background and reports the verdict at the next session start; the new session inherits the
  `/rename` title of the session it continues; a detached ingest at session start archives the
  project's transcripts and notes for `/session:recall`; and a sweep at session start deletes a
  note once it was read more than a day ago and, when recall is in use, once it is archived.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/assets/handoff-loop-dark.svg">
  <img src=".github/assets/handoff-loop-light.svg" alt="Workflow diagram of the handoff loop: work on a task, and /session:handoff writes a note, which the pivot gate judges in the background while you run /clear. At the next session start the gate reports whether the intent still matches. On a pass you paste the pointer and the session reads the note; an ESCALATE first goes to you, to rule on in the intent file. Then the work goes on.">
</picture>

A boundary note from the demo. The first line is the pointer that the mod submits after `/clear`,
or that you paste yourself, and the rest is the note it points to:

```
read /home/you/.claude/handoff/8c41f0d2-7a3e-4b19-9e65-1f2a0c7d3b58.md — HANDOFF v1 mode=boundary parent=8c41f0d2-7a3e-4b19-9e65-1f2a0c7d3b58

HANDOFF v1 mode=boundary parent=8c41f0d2-7a3e-4b19-9e65-1f2a0c7d3b58 depth=2 budget=38/120 intent=stock-reservation@3e9a7c21
goal: "A reader can never buy a copy that is already sold. Done when two readers who check out the last copy at once get one order and one sold-out message."
shipped: the reservation step in orders/checkout.ts:88 and its release on a declined card at orders/checkout.ts:131; checkout tests pass
owed: no commit yet; no test covers two readers checking out the last copy at once
next: write the two-readers test, then commit the reservation work with it
branch: feat/stock-reservation
transcript: /home/you/.claude/projects/-demo-bookshop/8c41f0d2-7a3e-4b19-9e65-1f2a0c7d3b58.jsonl
```

### `token-hygiene`

A `SessionEnd` hook records each session's token use, subagents included, in CSV files under
`~/.claude/metrics/`, or under `$METRICS_DIR` when it is set.
`/token-hygiene:token-dashboard` turns those files into a local HTML
dashboard with billed tokens per day, the burn rate, cache behaviour and the split by activity
class. Claude then writes a short reading of the trend, which names what drives the burn and
the lever that would cut it.

- `/token-hygiene:token-dashboard`: build `docs/token-dashboard-v4.html` and read the trend. Ask
  for the file alone and Claude skips the commentary.
- The `SessionEnd` hook needs no command. Enable the plugin per project, as
  [Requirements and scope](#requirements-and-scope) explains.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/assets/dashboard-dark.webp">
  <img src=".github/assets/dashboard-light.webp" alt="The token dashboard for the demo project: 613M billed tokens over 20 active days, tiles for fresh tokens, cache replay, burn rate, mean billed tokens per response, active time, delegated work, compactions and the heaviest and median day, and a bar chart of billed tokens per day.">
</picture>

The plugin also keeps the context small while you work. Every response is billed for the whole
context it replays, so a file read once is paid for again on every later turn. These guards run
on their own, and each one has a switch:

| Guard | What it does | Switch |
|---|---|---|
| Read cap | Denies an unbounded `Read` of a text file over 24 KB and asks for a line range, a grep or a subagent. An identical second attempt goes through. | `READ_CAP_BYTES`, `READ_CAP_DISABLE=1` |
| Re-read guard | Denies a `Read` of lines already read in this session from a file that has not changed. An identical second attempt goes through, and `/clear` or a compaction starts the count again. | `REREAD_GUARD_DISABLE=1` |
| Output squash | Pipes test runners, builds, installs and `docker logs` through a filter that keeps the start, the end and the error lines of a long output. The command's exit status is kept. | `NO_SQUASH=1` before a command, `SQUASH_DISABLE=1` |
| Context watchdog | When the context passes 150k tokens, it interrupts once: it denies the next tool call, or blocks the stop if the turn is ending. Claude then writes a handoff note with `/session:handoff`, or with the project's own handoff skill, for you to `/clear` on, or asks you to `/compact`. | `CONTEXT_WARN_TOKENS`, `CONTEXT_WATCHDOG_MODE=wild` for advice only, `CONTEXT_WARN=0` |
| External reads, off by default | Denies a `Read`, or a `cat`-style command, on a path outside the project, `~/.claude` and the session scratchpad, so that outside material is copied to the scratchpad and read by a subagent. It assumes the scratchpad sits under `/tmp/claude-*`, as on Linux. | `EXTERNAL_READ_ENABLE=1` |
| Opus subagents, off by default | Denies an `Agent` dispatch with an Opus model unless its description names a final review of a whole branch, design or architecture work, or a fix-loop escalation, or its prompt has a line `Opus risk: <the risk>`. Implementers, per-task reviews and fix waves are asked to re-dispatch on Sonnet. | `OPUS_GUARD_ENABLE=1` |

Set a switch in the `env` block of the project's `.claude/settings.json`.

### `planner-companion`

`/planner-companion:plan` co-designs a plan with you on a live local web page, so you review it
there rather than in the terminal. After an interview in the terminal, Claude puts each decision
that changes what gets built on the page as a card with two or three options, a recommended pick
and what each option trades off. On the page you pick options, comment, request changes and undo
them, and a background watcher wakes the session to answer each one. When the plan is done,
the page's "Create the real plan" button writes it out as a `plan.md`.

- `/planner-companion:plan <what to plan>`: interview, then open the plan page and fill it.
- `/planner-companion:plan reopen <plan-folder>`: restart the page for an unfinished review. A
  `SessionStart` hook prints this line for every review left unfinished.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/assets/plan-dark.webp">
  <img src=".github/assets/plan-light.webp" alt="The plan page for the bookshop checkout on its stock tab: a workflow of how copies are kept from being sold twice, the settled decision D1 with its picked option and why, and the open decision D4 with three options, the recommended one and what each trades off, above a comment that Claude has answered.">
</picture>

### `diagrams`

`/diagrams:diagram` draws a sequence diagram, a workflow, an entity-relationship diagram, a state
diagram, a tree, a timeline or an architecture diagram from a few compact JSON rows. The renderer is plain Node with no dependencies, so it needs no
Mermaid, no browser and no network. It writes a standalone HTML page that follows the system's
light or dark theme, or an SVG file that carries its own styles. `planner-companion` draws its
plan diagrams with the same renderer.

- `/diagrams:diagram`: describe the diagram you want. Claude also uses the skill on its own when
  you ask for one of these seven kinds of diagram.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/assets/checkout-sequence-dark.svg">
  <img src=".github/assets/checkout-sequence-light.svg" alt="Sequence diagram of the bookshop checkout: the reader checks out the basket, the shop web posts the order, and the orders API reserves the books, charges the card through payments, commits the stock and returns the order summary.">
</picture>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/assets/catalogue-erd-dark.svg">
  <img src=".github/assets/catalogue-erd-light.svg" alt="Entity-relationship diagram of the bookshop catalogue: Stock, Author, Book, Customer, Order and OrderLine, with their keys. Stock holds the copies of each book, one row per book, and the other relationships are many-to-one.">
</picture>

### `scenario-matrix`

`scenario-matrix` keeps a behaviour-driven test matrix for each epic in
`.claude/scenarios/<epic>.yaml`. Each row is one observable behaviour, and its `expected` comes
from the epic's intent, never from what the code does today. `/scenario-matrix:setup` installs a
Node harness sized to the project's stack, with adapters for a browser, HTTP, SQL databases,
Docker and more. `/scenario-matrix:matrix` compiles each row into an executable script, and
`/scenario-matrix:run` runs the scripts and writes a report of the bugs it found.

It fits a web product whose behaviour shows up in a browser, an HTTP API, a database or a
container. The adapters drive Chromium through Playwright, call HTTP endpoints, query MySQL,
MariaDB or PostgreSQL inside Docker, read container logs and a Mailpit mailbox, and talk to stub
servers, with extras for Laravel and Sanctum. A native desktop app, for example one written in
C++ with Qt or Win32, has no adapter, because nothing in the catalog can click a native window or
read its widgets. A project can still write its own levers in Node, such as one that runs a
command-line build of the app and checks its output or the files it writes. Every row that needs
the GUI, though, stays uncompiled, and `/scenario-matrix:run` reports it as BLOCKED.

- `/scenario-matrix:setup`: detect the stack, propose the adapters and install them once you
  confirm. `--upgrade` refreshes the plugin-owned files, and `--add <adapter>` adds one more.
- `/scenario-matrix:matrix <epic> build | add "<behaviour>" | compile`: derive the matrix from
  the epic's intent, add one row, or compile rows into scripts.
- `/scenario-matrix:run <epic> [<id> | <family>]`: run one scenario, a family or the whole
  matrix. `--plan` lists which scripts are fresh, stale or uncompiled.

A row in `.claude/scenarios/checkout.yaml`, as the run left it:

```yaml
  - id: C-02
    behaviour: "two readers buy the last copy at once: one order, one sold-out message"
    reach: wiring
    priority: P1
    setup:
      - db: {target: scn_shop, sql: "UPDATE stock SET copies = 1 WHERE book_id = 42"}
    steps:
      - action: "POST /orders for book 42 as two customers at the same moment"
    expected: "one 201 and one 409 sold_out; the stock row for book 42 ends with copies = 0"
    status: drift
    last_run: "2026-11-20 KO"
    bug_ref: BUG-1
    script: _scripts/checkout/C-02.mjs
    compiled_from: 4b7e19c0a2d3
    compiled: "verified 2026-11-18"
```

The start of that run's report:

```markdown
# checkout run 2026-11-20
Suite: 3 scenarios — compiled 3/3 — 2 OK · 1 KO
Ran `run.mjs checkout` -> provisioned -> ran suite -> torn down
(the config's `lifecycle.down` command). Ambient dev stack restored.

| id   | behaviour                        | result | runtime | why |
|------|----------------------------------|--------|---------|-----|
| C-01 | books reserved before the charge | OK     | 2.4s    |     |
| C-02 | last copy, two readers at once   | KO     | 3.1s    | expected one 409, got two 201s (copies went to -1) |
| C-03 | declined card releases the stock | OK     | 2.7s    |     |

## Bugs found

### BUG-1 · the last copy can be sold twice
```

### `knowledge`

`knowledge` keeps a project's knowledge base as atomic YAML rules in `.claude/knowledge/`, or in
the directory that `.claude/knowledge.json` names, and it puts the right rule in front of Claude
at the right moment. A digest of every rule is injected at session start. Before Claude
edits a file, the bodies of the rules that match it are injected,
and after the edit the rules' `check:` commands run on the file. Any session pushes what it
learns into a queue with `/knowledge:kb`, and a separate scribe session turns the queue into a
plan of rules that you accept or reject one by one. `/knowledge:setup` seeds the base from
Claude memory and from instruction files such as `CLAUDE.md`.

- `/knowledge:setup`: seed the base, then choose the scribe's commit setting, the registration
  for teammates, the git gate and the `ccscribe` shortcut. It is safe to re-run.
- `/knowledge:kb <fact and what backs it>`: push an observation into the queue. In a scribe
  session, started with `claude --agent knowledge:scribe`, `/knowledge:kb run` drains the queue.
- Hooks, which need no command: the digest at session start, rule injection before an edit and
  the checks after it. In a scribe session, a hook gives the scribe its brief at every session
  start, a `/clear` or a compaction included, and a gate keeps `/knowledge:kb run` out of every
  other session. Each hook stays silent in a project that has no `.claude/knowledge/`.

The rule format is derived from [Apache Ossie](https://ossie.apache.org/), formerly Open Semantic
Interchange (OSI), the vendor-neutral YAML specification for semantic-layer definitions. It takes
from Ossie one document per topic, names qualified from outside the document, and two scopes with
explicit rules for which one wins. The [plugin's README](plugins/knowledge/README.md) covers setup,
the scribe, the rule schema and its Ossie background in full. A rule in the demo's
`.claude/knowledge/checkout.yaml`:

```yaml
scope: project
topic: checkout
rules:
  - id: reserve-before-charge
    title: Reserve the copies before the card is charged
    applies_to:
      globs: ["orders/**/*.ts"]
    severity: blocking
    resident: true
    trigger: changing the order flow
    rule: Reserve every copy before the charge, and release the copies if the card is declined.
    rationale: Charging first let two readers pay for the last copy at once.
    source: "orders/checkout.ts:88, 2026-11-20"
```

The line it gets in the digest that every session starts with:

```markdown
## checkout
- [blocking] reserve-before-charge — Reserve every copy before the charge, and release the copies if the card is declined. · when: changing the order flow
```

### `sddflow`

`sddflow` runs spec-driven development with an owner-gated workflow. Sixteen agents review a
Brief, propose acceptance criteria and tickets, and check delivery, and they write only through a
guarded MCP server. A local page, started by the `sddflow` skill and bound to loopback, is the one
place where the owner confirms, accepts an estimate or rules on a finding, so no agent can sign
off for you. The [plugin's README](plugins/sddflow/README.md) covers the page, the guard and its
limits.

## Requirements and scope

- Linux, macOS and Windows. On Windows the plugins need Git for Windows, because their skills run commands in its Git Bash; the hooks also run where Claude Code falls back to PowerShell. CI runs the offline tests on all three.
- Python 3 for the hooks and scripts of `session`, `token-hygiene`, `planner-companion` and `knowledge`, and `node` for `token-hygiene`, `planner-companion` and `diagrams`. That means `python3` on macOS and Linux, and the `py` launcher or `python` from python.org on Windows, where the Microsoft Store alias does not count. `scenario-matrix` needs no Python.
- `scenario-matrix` needs `node` 20 or later and `npm` in the target project; the `browser` adapter downloads Chromium.
  Its adapters reach web products only, so a native desktop GUI is out of scope; see [`scenario-matrix`](#scenario-matrix).
- `sddflow` needs `node` `^22.18.0 || >=24.2.0` (its tests run on Node 22.23.4 and 24.21.0, and fail on 20) and `python3` is not required.
- `planner-companion` needs Claude Code 2.1.328 or later. Its page wakes the session through a background
  `Bash` watcher, which was proven on that version and is untested on older ones.
- `session`'s auto-clear is a mod: a TypeScript hooks module that Claude Code loads with the
  plugin, with no prompt or setting. If it does not load, for example on a Claude Code without
  mods or where an organization's plugin refuses it, `/session:handoff` still prints the pointer
  to paste by hand, and `claude --debug` logs the reason.
- The refine reviewer and the pivot gate shell out to `claude -p`, so the CLI must be on `PATH`.
- `token-hygiene`'s CSVs under `~/.claude/metrics/` carry no project column, so the metrics of
  every project that records them land in one dataset. To run the guards in every project, enable
  the plugin at user scope with `METRICS_DISABLE=1` in the user `env`, and set `METRICS_DISABLE=0`
  in the `env` of the one project whose metrics you want.
- `session`'s recall ingest archives the sessions of every project that enables the plugin, in
  `~/.claude/recall/`, whether or not the project ever writes a handoff note. To archive only some
  projects, set `RECALL_DISABLE=1` in the user `env` and `RECALL_DISABLE=0` in the `env` of each
  project you want archived.
- A `knowledge` rule's `check:` command can call any tool, such as `ast-grep`, and that tool must
  be installed where the check runs. When the tool is missing and the command prints no number,
  the check counts as inconclusive.
- Per-project state stays in the project: intent files in `.claude/intents/`, paired-role
  notes in `.claude/handoff.local*.md`, the dashboard in `docs/`, and the knowledge base in
  `.claude/knowledge/`, with its per-machine queue and ledger in the gitignored
  `.claude/knowledge/.local/`. The handoff hooks act only on a handoff note written or read, so
  they stay quiet in a project that never writes one.

---

Released under the [MIT licence](LICENSE). To work on the plugins themselves, see
[CONTRIBUTING.md](CONTRIBUTING.md).
