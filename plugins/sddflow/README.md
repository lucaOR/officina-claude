# sddflow

Spec-driven development with an owner-gated workflow. Sixteen agents review a Brief, propose acceptance criteria and tickets and check delivery, and they write only through a guarded MCP server, so the owner alone decides. Install it from the `officina-claude` marketplace, or from npm as `@officina-claude/sddflow`.

## Install

In Claude Code:

```
/plugin marketplace add lucaOR/officina-claude
/plugin install sddflow@officina-claude
```

You can also get it from npm as `@officina-claude/sddflow`. The plugin needs Node `^22.18.0 || >=24.2.0`; the sources are plain JavaScript, so there is no build step, no runtime dependency and no `node_modules` at run time.

## Start

The `sddflow` skill starts the page server for the project with `skills/sddflow/scripts/page.mjs start` and gives you its URL. `page.mjs status` and `page.mjs stop` report and end it.

The page server listens on 127.0.0.1 only, makes a new key on every launch and keeps the key in the state folder. The URL carries the key once (`http://127.0.0.1:<port>/?key=<key>`): opening it sets a cookie (named by the port, so two projects' pages can stay open in one browser) and redirects to the plain address. The page refuses a request whose Host is not loopback, a write with no matching Origin, and an API call without the cookie; the static files hold no data and need only the Host check. It stops after four hours with no activity (`SDDFLOW_PAGE_IDLE_MS` changes that) or when you ask the session to stop it.

## The model

sddflow derives work in a chain with two levels of Criteria: the initiative, then its Criteria (`C1`, `C2`, ...),
then epics, each with its own Criteria, then the tickets of each epic. An epic is one domain of the work, such
as Import or Authentication. An initiative Criterion is an outcome statement that says when the initiative is done.
An epic Criterion is specific, and it `refines` at least one initiative Criterion. That link is required: an input
that would leave an epic Criterion refining nothing is refused with a 400. A ticket belongs to exactly one epic and
serves only that epic's Criteria.

Each epic is written and confirmed on its own. No rule in one epic reads another epic, so two epics never depend on
each other, and overlap between them is accepted. The gates:

1. **Initiative ready.** The Brief has been reviewed, no finding on it is open, and you confirmed it on the page. It stays
   ready while the Brief (description and references) is unchanged; a change to the Brief shows the initiative as
   changed until you confirm again. Until it is ready, no Criterion at either level can be confirmed.
2. **Criteria confirmed.** A Criterion can be confirmed once the initiative is ready and the checker of its level has
   run on the current Criteria. An initiative Criterion must also be satisfied: at least one epic Criterion refines
   it and no check against it is open. An epic Criterion must also be satisfied (it has a linked ticket and no
   open check) and every initiative Criterion it refines must be confirmed and not stale.
3. **Tickets.** A ticket is confirmed once the epic Criteria it serves are satisfied, confirmed and not stale. An
   epic is Criteria green when all its Criteria are.

A hole (an epic Criterion with no ticket, or a ticket serving none) is found from the links, so it is
not stored: it goes away when you link the ticket. A conflict, a "not enough" finding or a hole an agent proposes
is stored as a check (`K1`, `K2`, ...), and a Brief finding is an `F<n>`. You close a check or a finding with a
reason. There is no override. An open "not enough" check makes a Criterion not satisfied.

**Staleness runs downward only.** A confirmation holds a digest of the text confirmed. An epic Criterion's digest
covers its own text and the text of the initiative Criteria it refines, and a ticket's covers the epic Criteria it
serves. When an initiative Criterion's text changes, the epic Criteria that refine it show as needing
re-confirmation and the tickets serving them are paused. Changing what an epic Criterion refines also changes its
digest. An edit below never unconfirms anything above: editing an epic Criterion leaves the initiative Criterion
confirmed. It does make the initiative checker out of date, because its run covers the epic Criteria that refine the
initiative ones, and that blocks new confirmations of initiative Criteria until it runs again. Likewise each epic's
checker covers the initiative Criteria its Criteria refine. An initiative Criterion that an epic Criterion refines
cannot be removed; the refusal names the epic Criteria.

No agent creates a confirmation. The splitter, the checkers and the tickets agents only return proposals, and Claude writes the
text you dictate (an epic, a Criterion, a ticket) through the writer's text tools. A ticket starts as a draft that you confirm
on the page, and a draft with no links says "No Criteria linked" there.

**Folder layout.** All of this lives in the initiative folder, one subfolder per epic:

```
.claude/sddflow/initiative-<slug>/
  initiative-<slug>.md        title
  .memlog.md                  initiative-level decisions
  brief.toml  findings.toml   the Brief and its findings
  imports.toml                initiative Criteria
  model.toml                  initiative codes, confirmations, checks, checker run; top-level `format = 2`
  epics/E<n>/
    epic.toml                 title = "..."
    imports.toml              epic Criteria
    model.toml                codes, ticket links, refines, areas, requirement relations, confirmations, checks
    findings.toml  requirements.md  time.toml  .memlog.md
    tickets/
```

The epic list is the `epics/E<n>` folders that have a readable `epic.toml` (`listEpics`), and the title of an epic lives only in its `epic.toml`. A folder without a readable `epic.toml` is not listed, but its code still counts for the next one, as below. Epic codes
`E1`, `E2`, ... are per initiative and never reused: the next code is one above the highest `epics/E<n>` folder,
with or without an `epic.toml`. The `format = 2` marker tells a new initiative from an old one: a folder written by an older model has no marker, so sddflow lists it as "old format" and never opens or writes it.
Each folder has its own lock; a write that reads the initiative to decide an epic write takes the initiative lock first and then the epic's.

## How items are named

An initiative Criterion shows bare: `C1`, `C2`, with checks `K1` and findings `F1`. Everything that belongs to an epic
shows qualified, on every page including the epic's own pages: `E1.C3`, `E1.T4`, `E1.K2`, `E1.R1`. So an initiative
Criterion and an epic Criterion can always be told apart, even side by side. Epics are `E1`, `E2`, ... Imported
items keep stored ids such as `P1` and `C1`, but sddflow shows the code stored in `model.toml`, so the stored id and
the code can differ (the item stored as `C1` may show as `C24`). sddflow never rewrites a `C<n>` found in free text.
Agents are given the same codes (`C3`, `E1.C3`), their tools take and return codes, and the writer translates them to the
stored ids, so a code means the same item to you and to an agent. A check is attached to an item by its stored id,
never by its code.

## The page

The page is a single-page view of one project's initiatives, served by `src/page/server.mjs`. A sidebar lists the initiatives and a
queue panel shows the jobs waiting for a Claude session ("Waiting for a Claude session" plus a prompt to paste into the terminal when no session is watching), with Retry on a
failed or expired job. The views of an initiative:

- **Dashboard**: what needs your attention, and the next step, summed over the epics.
- **Initiative**: the Brief, whether it is ready, and the first confirmation.
- **Criteria**: the initiative Criteria with their state and the epics that refine them, a page per Criterion, and the checks.
- **Epics**: each epic's state, and its page with the epic Criteria, tickets, requirements and lanes.
- **Graphs**: the overview (initiative Criterion, epic Criterion, ticket, with `refines` edges), the Criterion lanes, a requirements
  graph per Criterion and the delivery graph, which draws one epic you pick as its areas and tickets, in the overview's style.

Buttons on the page queue a job (check the Criteria, cluster areas, propose epic Criteria, link a ticket) for the Claude session that
watches the queue. The page itself writes only queue files and its own launch files in the state folder.

## What only you can do

Agents have no tool for any of these; they exist only on the page:

- mark a ticket done or dropped
- confirm the initiative, a Criterion (at either level) or a ticket
- accept an estimate (agents can only propose one)
- log time
- change or clear a ticket's unknown (`setUnknown`). The tickets agent's `record_unknown` can only record an
  unknown on a ticket that has none, and is blocked until the initiative is confirmed. The Verify agent also sets or clears
  an unknown as a result of a verdict.
- rule on or defer a contradicted Criterion, and close a check or a legacy finding
- remove a Criterion you added (`removeCriterion`)
- delete an initiative
- delete an epic
- delete a ticket

A delete stops the matching agent runs and removes their queued jobs, though an agent may finish its current step. What was deleted
goes into the project's state folder under `archive/` (it is never hard-deleted), and the state folder is
`$SDDFLOW_STATE_DIR/<project hash>`, else `$XDG_STATE_HOME/sddflow/<project hash>`, else `~/.local/state/sddflow/<project hash>`.
An initiative goes to `archive/initiatives/<slug>-<stamp>` and an epic to `archive/epics/<slug>-E<n>-<stamp>`. To recover one,
move it back by hand while no page action or agent run is in progress, and rename it so the stamp is gone: an initiative to
`.claude/sddflow/initiative-<slug>/`, and an epic to `epics/E<n>/` inside its initiative folder. A deleted ticket is not a folder: its
entry in `archive/tickets/` is a `ticket.json` copy of the row and of what referred to it, and you re-enter that data by hand. A
deleted epic or ticket id is never issued again.

Agent runs are not written into the initiative folder. Each run's record and each queued job live in the project's state folder
(`$SDDFLOW_STATE_DIR/<project hash>`, else `$XDG_STATE_HOME/sddflow/<project hash>`, else `~/.local/state/sddflow/<project hash>`).

## As a Claude Code plugin

The plugin gives the main session a `sddflow` skill, a writer MCP server and 16 agents. Claude can read and propose in an initiative from the terminal, and the skill starts the page. It needs Node `^22.18.0 || >=24.2.0`, and the page listens on loopback only (127.0.0.1).
- The page is where you read an initiative and sign off. The skill starts it with `skills/sddflow/scripts/page.mjs start`; `page.mjs status` and `page.mjs stop` report and end it.
- Add `mcp__plugin_sddflow_writer__*` to `permissions.allow` in `.claude/settings.local.json`. A plugin cannot ship an allow rule; the skill offers to add it once.
- Sign-offs (confirming, accepting an estimate, ruling on a finding) exist only on the page. The writer has no tool for them.
- `write_spec` ids come from the main session: the owner approves them in the terminal and the session passes them to `start_run`.
- A PreToolUse guard keeps `.claude/sddflow` and the state folder to the writer tools, in the main session as well as in subagents. It lets one simple `git` command (`status`, `diff`, `log`, `show`, `add`, `commit`, `ls-files`, `check-ignore`, `blame`) name the initiative folder, because initiative files are committed to git.
- It makes bypassing hard, not impossible: Claude in the session has a shell. The guard's Bash rule is best-effort, so it does not catch a path split across a `cd`, a path built from shell variables, or a URL split across variables.
- `page.mjs start` prints the key URL into the session, so the key reaches Claude's context. The guard's route rule on the page's action routes, and its refusal to read `page-key` and `page.json`, are what keep Claude from signing off through the page.
- The page makes a new key on every launch. Opening the URL once sets a cookie, and the page refuses a request whose Host is not loopback, a write with no matching Origin, and an API call without the cookie.
- The writer's run checks still gate every writer tool call.
- Dev only: running `claude` from inside this plugin's folder makes the root `.mcp.json` fail as a project server, because `${CLAUDE_PLUGIN_ROOT}` is expanded only for the plugin.
