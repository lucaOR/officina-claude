# sddflow

Spec-driven development with an owner-gated workflow. Sixteen agents review a Brief, propose acceptance criteria and tickets and check delivery, and they write only through a guarded MCP server, so the owner alone decides. Install it from the `officina-claude` marketplace, or from npm as `@officina-claude/sddflow`.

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
