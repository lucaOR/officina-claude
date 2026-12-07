## browser adapter

1. How is it stood up for real?

   It starts no service. `BrowseTheWeb` launches Chromium through Playwright the first time an actor needs a page, headless unless `SCN_HEADFUL=1`, and registers the close as a cleanup of the ability, so the browser closes when the ability is discarded, on every exit path of `scenario()`. Playwright is installed in the lib's own `node_modules` by the adapter's `npm` entry, and `npx playwright install chromium` fetches the browser itself. The import is dynamic, so a row that never opens a browser never loads Playwright.

2. How do you know it is ready, without waiting a fixed time?

   Every wait is on a condition with a timeout from `TIMEOUTS`. `Navigate.to` waits for `domcontentloaded`, and a flow's `expect-screen` waits for a named screen to be reached. A browser that cannot launch (no display for a headful run, a missing system library) fails the first call that needs a page, which turns the row BLOCKED rather than KO, because nothing was learned about the product.

3. What deterministic marker shows it processed something?

   A screen from `infra.env_registry.screens`. A `dom:<selector>` screen waits for a visible element and a `url:<regex>` screen waits for the page URL to match. `ScreenShows.the(screen)` answers true when the page is there and false when it never gets there, so `Ensure.that(ScreenShows.the('home'), isTrue())` is a KO and not a BLOCKED. On a KO, the ability's evidence is `page.png` and `browser.json` (console output, page errors, failed requests, and the start of every 4xx or 5xx body) in the evidence directory, and `TakeSnapshot.called(label)` numbers step shots for a rehearsal a person wants to read afterwards.

4. How do you force it to fail and undo that?

   `FailRequests.matching(matcher, { status, body })` answers every request the predicate accepts with a fixed status (500 by default) and lets all others through untouched. The predicate must pin the method as well as the path, so the read that renders a screen survives a fault on the write. The ability registers the removal of the interception as a cleanup, so a thrown assert cannot leak the fault into the next row, and discarding the ability lifts it.

5. What does it do that the others don't?

   It replays a flow, a list of plain lines under `infra.env_registry.flows`, against a real page. The built-in ops are `navigate {host}`, `type {param} into <field>`, `click "<label>"`, `expect-screen <screen>`, `include <flow>` and `raw`. A project adds ops of its own through the `browser.flowOps` hook, and rewrites a flow's lines through `browser.transformFlow`, so nothing about one product's sign-in lives in the adapter.

### Abilities, interactions and questions

| Name | Signature | Notes |
| --- | --- | --- |
| `BrowseTheWeb` | `BrowseTheWeb.using({ reg, row, scope })` | The ability to drive a page, and a persona ability: the project's cast gives it to an actor, as `actor.whoCan(BrowseTheWeb.using({ reg, row, scope }))`, and every actor that holds one gets a browser session of its own, so two actors never share a page, cookies or sign-in. A script never builds it. An actor the cast did not give it throws an `Inconclusive` that names the browser adapter. When several actors hold a page, each one's evidence is written to the same evidence directory, so the last page's `page.png` and `browser.json` stay. It opens the browser on the first call that needs a page, hands the page's screenshot and diagnostics over as evidence, and closes the browser, and lifts every fault it installed, when it is discarded. It receives the opaque `scope` of the project's `scope` hook and passes it to the project's hooks without reading it. |
| `Navigate` | `Navigate.to(alias, path)` | An interaction. Opens the host the alias names, through the `resolveHost` hook, with `path` appended. |
| `Click` | `Click.on(label)` | An interaction. Clicks the button with that accessible name, or else the element showing that text. |
| `Enter` | `Enter.theValue(value).into(field)` | An interaction. Fills the input whose name, type or id is `field`. |
| `TakeSnapshot` | `TakeSnapshot.called(label)` | An interaction. Takes a numbered step shot under the evidence `steps` directory. It takes nothing, and does not throw, when no page was opened or the shot fails. |
| `FailRequests` | `FailRequests.matching(matcher, { status, body })` | An interaction. Fails the requests a predicate accepts, until the ability is discarded. |
| `Flow` | `Flow.called(name, params, { stopAt })` | A task named `flow <name>`. Runs the flow's lines, then takes a note under the flow's name holding `{ url, ...what the project's ops put out }`. `stopAt` stops after the named `expect-screen`, and throws Inconclusive when the flow has no such screen. |
| `ScreenShows` | `ScreenShows.the(screen)` | A question. True when the page shows the screen, false when it does not get there. A screen the registry does not define throws Blocked. |

### Raw levers

| Lever | Signature | Notes |
| --- | --- | --- |
| `openBrowser` | `openBrowser(lever, { launchOptions, contextOptions })` | Returns `{ browser, context, page }` and fills `page`, `browser` and `browserLog` on the lever context it is given, whose `cleanups` list receives the close. The launch is timed as an `openBrowser` span, and every `page.waitForLoadState` as a `loadState:<state>` span, a swallowed timeout included. |
| `runFlow` | `runFlow(reg, page, name, params, { scope, stopAt })` | Replays a flow and returns `{ url, ...state.out }`. `page` is a page, null for a flow of browser-free ops only, or a function that opens the page when a step first needs one. |
| `screenshot` | `screenshot(lever, dir)` | Returns the path of `page.png`, or null when there is no page. It is `BrowseTheWeb`'s evidence. |
| `snap` | `snap(lever, label)` | Numbered step shots under the evidence `steps` directory. Returns null rather than throwing. |
| `TIMEOUTS`, `LAUNCH_OPTIONS`, `CONTEXT_OPTIONS` | frozen objects | The defaults the waits and `openBrowser` start from. |

### Registry keys

```yaml
infra:
  env_registry:
    hosts:
      app: app.example.test
    flows:
      sign-in:
        - navigate {app}
        - type {id} into email
        - type {password} into password
        - click "Sign in"
        - expect-screen home
    screens:
      home: 'url:^https://{host:app}/home'
      form: 'dom:input[name="email"]'
```

`flows` is a mapping of flow name to a list of lines, and `screens` is a mapping of screen name to a `dom:` or `url:` assertion. The accessors are `flow(name)` and `screen(name, { scope })`, and both throw Blocked for a name that does not exist. A `{host:<kind>}` in a screen is resolved through the `resolveHost` hook with `use: 'marker'`, and its dots are escaped because a screen value is a regular expression.

### Hooks

| Hook | Shape | Notes |
| --- | --- | --- |
| `browser.flowOps` | `{ [op]: { run(step, env), browserFree?, consumes? } }` | A project op. `env` is `{ page, reg, flow, params, scope, state }`, and what an op puts in `state.out` is merged into the result of the flow. An op without `browserFree` is refused when there is no page, and one with it gets the page only when an earlier step already opened it. A name that equals a built-in op is refused. |
| `browser.transformFlow` | `(lines, { name, scope, reg }) -> string[]` | Rewrites a flow's raw lines, including the lines of a flow pulled in by `include`. |
| `resolveHost` | `(alias, { scope, reg, use, params }) -> string` | `navigate` calls it with `use: 'navigate'` and an extra `params`, and a hook can refuse a navigation it cannot perform by throwing. A `{host:<kind>}` in a screen calls it with `use: 'marker'`, and the returned value is substituted into the screen pattern as a host name, with its dots escaped by the adapter. The default is `reg.host(alias)`, with `https://` added when the value has no scheme. |
| `browser.prepareContext` | `async (browserContext) -> void` | Awaited once per `openBrowser`, after the BrowserContext is created and before its page opens, so a route or init script it installs covers the page's first request. The default does nothing. |

An op's `consumes` lists the params that only that op applies. When one of them is passed and the flow never reached the op, the flow throws Inconclusive, because it ran untouched and a fail-closed assert downstream would test nothing.

The scope is whatever the project's `scope` hook returned for the actor, and it is null when the cast gave none. The adapter has no default scope, so a project's hooks decide what null means.

### Other contributions

- Cast: `BrowseTheWeb` is a persona ability, not an environment one, so the adapter contributes no `environment`. The cast gives it to each actor that browses, and it opens no browser until it is asked for a page.
- Check: `check.ops` reports an `expect-screen` that names no screen, and a leftover `login:` op, which 0.3.0 removed. The op's replacement is to name the row's actor and call `Flow.called` in the script.
- Detection: a `playwright.config.*` file, a `playwright` or `@playwright/test` dependency in a `package.json`, or a `flows` key in the registry.
- Install: `playwright` through npm, `npx playwright install chromium`, and the Debian package `libasound2t64`.
