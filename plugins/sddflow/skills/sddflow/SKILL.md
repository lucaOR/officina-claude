---
name: sddflow
description: Use when the owner works on an SDD initiative (a Brief, Criteria, epics, tickets under .claude/sddflow), asks for a persona's view, or asks for a scenario step such as checking Criteria, proposing epic Criteria, writing tickets or verifying. It makes the main session the router, so the session answers itself and dispatches a sddflow subagent only when a persona or a step is asked for.
---

# sddflow

The main session is the router. The initiative lives in files that the writer server (`mcp__plugin_sddflow_writer__*`) reads and writes. Subagents propose; the owner decides on the page.

## Setup

1. On first use, read `${CLAUDE_PROJECT_DIR}/.claude/settings.local.json` and look for `mcp__plugin_sddflow_writer__*` in `permissions.allow`.
2. If it is absent, ask the owner once whether to add it. Add it only on a yes: edit the file when it exists, and create it with the `Write` tool when it does not (Edit cannot create a file). On a no, go on and do not ask again in this session.
3. Call `list_initiatives` to see which initiatives the project has. When it lists none, or the owner asks for a new one, ask for a slug and a title and call `createInitiative`.
4. Start the page server: run `node "${CLAUDE_PLUGIN_ROOT}/skills/sddflow/scripts/page.mjs" start --project "${CLAUDE_PROJECT_DIR}"` with `Bash` and give the owner the `url` it prints, in one line. A running server is reused, so this is safe to repeat.
5. Then start the watcher in the background, as in "Watching the queue".

## Answering

Answer from the initiative: use `get_snapshot`, `get_brief`, `get_item` and `list_items`, plus the project's own knowledge. Dispatch only when the owner asks for a persona's view or for a scenario step.

## Dispatch protocol

1. Call `start_run` with the role or the action, the initiative, and `epic` when the request has one; give `focus` only with a role. Its answer lists `runs`, each with a run id and an `agent`.
2. Write the brief for each run. It holds the owner's request, the level and focus, the run id, and the project knowledge the request needs. It contains the line: "Call `get_context` with your run id first and pass `run` to every writer tool". It ends: "Reply in at most 5 lines; the detail is in the initiative".
3. Dispatch the `Agent` tool with `subagent_type` set to `sddflow:<agent>`, using the `agent` from the `start_run` answer with the `sddflow:` prefix added in front. Dispatch one per entry of `runs`, in order.
4. After each subagent returns, call `end_run` once per entry of `runs`, with `status` `done`. Do not wait to end them all at the end, because every open run of a job has its own clock. If the subagent errors, the owner interrupts, or the watchdog blocks the dispatch, call `end_run` with `status` `failed` and the reason in `note`.
5. Relay one or two lines to the owner. Never relay the proposals; they are on the page.

Grouping areas, splitting a Criterion and linking a ticket always use `action` (runClustering, proposeSplit, linkCriteria, recheckLinks, recheckTicket). A `role` run of the clusterer, splitter or linker applies nothing, and `end_run` says so.

## Specs and Brief reviews

- Brief review: call `start_run` with `role` `clarifier` and `review` set to true. Its answer carries a `text`; put that text in the brief for the clarifier. The review counts as done, and the Brief shows as reviewed, only when you end the run with `done` through `end_run`.
- Spec: dispatch the spec role first. It proposes requirement ids (`propose_spec`); relay those ids to the owner and ask which to approve. After the owner says so in the terminal, call `start_run` again with `role` `spec` and `approved_ids` set to the approved ids, then dispatch the spec agent again so it can call `write_spec`. `write_spec` refuses any id not in `approved_ids`.
- Some actions need `input` (for example proposeSplit takes the Criterion to split). Pass it to `start_run` as `input`; a queued job already carries its own.

## Text the owner dictates

When the owner dictates text (a Criterion, a Brief note, a ticket), write it through the text tools such as `addCriterion`, `editBrief` and `addBriefNote`. `editBrief` replaces the whole description, so call `get_brief` first and change only what the owner asked, with `initiative` and `epic` set.

## Follow-ups

Every follow-up begins with a new `start_run`, because the first run id has ended by then. Send the message with `SendMessage` to the same agent while it can be addressed, and put the new run id in the message. Otherwise dispatch a fresh agent with the earlier exchange in the brief. When the agent replies, call `end_run` as in the dispatch protocol, step 4.

## Watching the queue

The page queues jobs that need a Claude session. To serve them:

1. Run `node "${CLAUDE_PLUGIN_ROOT}/skills/sddflow/scripts/watch.mjs" --project "${CLAUDE_PROJECT_DIR}" --with-page` with `Bash` in the background.
2. When it prints `{"job":"<id>"}`, call `start_run` with `queue_job` set to that id, follow the dispatch protocol, then start watching again.
3. When it prints `{"idle":true}`, start it again silently.
4. When it prints `{"stopped":true}`, stop watching and tell the owner the page is closed.

The page server is stopped only when the owner asks: run `node "${CLAUDE_PLUGIN_ROOT}/skills/sddflow/scripts/page.mjs" stop --project "${CLAUDE_PROJECT_DIR}"`.

## Limits

- No sign-off tool exists. Say so when the owner asks for a sign-off, a confirmation or a view change, and point to the page.
- Sign-offs only on the page; never read `page-key` or call the page's routes.
- Do not try to edit `.claude/sddflow` or the state folder by hand. The guard refuses and the owner is told.
