# Contributing

This page is for work on the plugins themselves. To install and use them, see the
[README](README.md).

## Develop

A fresh clone of this repo needs `npm ci` in `plugins/scenario-matrix` before `bin/test`,
because the runtime test assembly symlinks that package's `node_modules`.

CI (`.github/workflows/test.yml`) runs `bin/test` on Linux, macOS and Windows, the last under
Git Bash with `PYTHON=python` and `PYTHONUTF8=1`.

```
claude --plugin-dir plugins/session        # load a plugin from this checkout
bin/test                                   # every offline test (stdlib unittest, no model calls)
PYTHON=python bin/test                     # the same with another interpreter, as on Windows
claude plugin validate .                   # marketplace manifest
claude plugin validate plugins/<name>      # one plugin
```

Tests make their temp folders with a helper that removes them, so that a test file run on its own leaves
nothing in the temp dir. Node tests use `tempDir(prefix)`, which deletes the folder when the process exits:
`sddflow` has it in `tests/helpers/tmp.mjs`, `diagrams` in `test/tmp.mjs`, and `scenario-matrix` in
`runtime/core/test/support/tmp.mjs`, which installed runtime tests import as `./support/tmp.mjs`. Python tests
register each `tempfile.mkdtemp()` folder with `unittest.addModuleCleanup` or `addCleanup`.

Path rules that keep a plugin portable:

- Inside a `SKILL.md`, refer to the skill's own files as `${CLAUDE_SKILL_DIR}/...`.
- Inside an agent or a `hooks/hooks.json`, refer to plugin files as `${CLAUDE_PLUGIN_ROOT}/...`.
- Never reach into the project's `.claude/` for code. Only the project's data lives there.
- Hook scripts find the project through `$CLAUDE_PROJECT_DIR` and fail open. The exception is the `sddflow` guard, which fails closed by design (exit 2).
- Run Python through the plugin's launcher `hooks/run-py.cmd`, never as `python3 …`, because on
  Windows `python3` is often the Microsoft Store alias, which only prints an install hint. The
  launcher is a sh/cmd polyglot: it finds `python3` on macOS and Linux, and `py -3` or `python` on
  Windows, and it sets `PYTHONUTF8=1`. A hook command uses the sh/PowerShell polyglot form that
  `tools/run-py.test.mjs` pins. A skill or agent line reads
  `sh "${CLAUDE_PLUGIN_ROOT}/hooks/run-py.cmd" <script path from the plugin root> [args]`.
  A plugin that gains its first Python hook or script copies `tools/run-py.cmd` to its own
  `hooks/run-py.cmd`, and the test fails on a missing or drifted copy.
- Windows rules the tests have caught: a test that starts Python uses `sys.executable`, and a test
  that isolates the home sets both `HOME` and `USERPROFILE`, because Python's `Path.home()` and
  Node's `os.homedir()` read `USERPROFILE` there. A path that is stored, compared or shown is in
  POSIX form. A file is closed before it is deleted or renamed, sqlite connections included.
  Claude Code's project slug replaces every character that is not a letter or digit with `-`.
- To share code between plugins, copy it with a generator, not a link: installing a plugin copies
  only its own directory, so a symlink that points outside it breaks. `planner-companion` gets the
  renderer this way: `skills/plan/scripts/lib/diagram` and `reference/diagram-rows.md` are generated
  copies of `plugins/diagrams/lib` and that plugin's `rows.md`. After editing either source, run
  `node tools/sync-diagram.mjs`, and verify with `node tools/sync-diagram.mjs --check`, which exits 1 on drift.

`scenario-matrix`'s `no-project-names` test keeps project-specific names out of the plugin,
`knowledge`'s `scripts/test_skill_refs.py`, `token-hygiene`'s `hooks/test_hooks_json.py` and
`sddflow`'s `tests/plugin/project-terms.test.mjs` do the same for every file of their plugin.
All four read the names from a gitignored `.project-terms` file at the repo root, one term per line,
and skip that check when the file is absent.

`sddflow`'s tests run under `bin/test` like the others, which therefore needs Node `^22.18.0 || >=24.2.0`. Its sixteen agents are generated, so after
changing their sources run `node plugins/sddflow/tools/build-agents.mjs`; `tests/plugin/agents`
fails when the files drift. To refresh the vendored `smol-toml`, run `npm i --no-save smol-toml@1.9.1`
in `plugins/sddflow`, then `node tools/vendor-deps.mjs` there, then delete `node_modules`.

### Refine eval

`plugins/session/skills/refine/eval/` replays interview scenarios against a worktree of a
project that has the `session` plugin enabled. Pass the project to the scorer with
`score_scenario.py <stream> --expect ... --project <worktree>`.

## README images

Apart from the pixel-art logo, every image in the README is real plugin output. The plugins
render the images from demo data: the diagram specs and the plan in `.github/assets/src/`, and
the synthetic transcripts that `tools/readme/transcripts.mjs` writes. The demo is a small
bookshop's checkout, and the metrics project is `/demo/bookshop`. `bin/readme-shots`
regenerates the images:

```
bin/readme-shots                                       # finds Chromium on its own
CHROME=/path/to/chrome-headless-shell bin/readme-shots # or uses this one
```

It writes these files into `.github/assets/`:

- `checkout-sequence`, `catalogue-erd` and `handoff-loop`, each as a `-light.svg` and a
  `-dark.svg`. The `diagrams` plugin's CLI renders each spec in `src/`, and the script then pins
  the SVG to one theme and paints a solid background, so that a `<picture>` element can pick
  the file that matches the visitor's GitHub theme.
- `plan-light.webp` and `plan-dark.webp`, a 1280x1090 screenshot of the plan page's stock tab,
  which shows the decision cards and the thread that `src/plan-thread.json` asks and answers.
  The script builds the plan with `planner-companion`'s `planning.mjs` from `src/plan.json` and
  `src/plan-thread.json`, in a temporary folder with its own `HOME`. It opens the page at
  `#stock`, which the page itself turns into that tab, and fails when the answered card does
  not fit in the capture.
- `dashboard-light.webp` and `dashboard-dark.webp`, a 1280x900 screenshot of the token
  dashboard. The script writes seeded synthetic transcripts for `/demo/bookshop` and runs
  `token-hygiene`'s `SessionEnd` hook and dashboard builder over them. Both run with `HOME` set
  to a temporary folder, so your own `~/.claude/metrics` never reaches the image. They also run
  with `TZ=UTC` and without any `METRICS_*` variable, so the image is the same wherever you run
  the script.
- `social-preview.png`, a 1280x640 screenshot of `src/social.html`. This file is gitignored.
  Upload it by hand in the repository's Settings > General > Social preview.
- `logo.svg`, the pixel-art logo at the top of the README: the Claude Code mascot in a hard hat.
  `tools/readme/logo.mjs` holds its pixel grid and writes the SVG, which is transparent so one
  file serves both themes. `tools/readme/logo.test.mjs` checks that the committed file matches
  the generator, that the hat is as wide as the mascot, and that the file stays small.
- `wordmark-light.svg` and `wordmark-dark.svg`, the title under the logo, with `-claude` in
  terracotta. GitHub strips colour from HTML text, so the title is an SVG that a `<picture>`
  element picks by theme. `wordmarkSvg()` in `tools/readme/logo.mjs` writes both.

The screenshots need a headless Chromium. The script uses the binary that `CHROME` names. When
`CHROME` is unset or names no file, it takes the newest `chromium_headless_shell-*` build in the
Playwright cache, which is `~/.cache/ms-playwright` on Linux and `~/Library/Caches/ms-playwright`
on macOS. Failing that, it looks on `PATH` for `chromium`, `chromium-browser`, `google-chrome`
and `google-chrome-stable`, in that order. It starts the browser before it writes anything, so
when it finds none, or the one it finds does not start, it exits with a message and
`.github/assets/` stays as it was. It drives the browser over the DevTools protocol with a US
English locale, so the dashboard's dates read the same on every machine. It sets the colour
scheme before each page loads, because the dashboard draws its charts on load.

The script ends by printing the size of each image and the total of all but
`social-preview.png`. It exits with an error when that total is over the budget of 1,000,000
bytes. `readme.test.mjs` applies the same budget to everything under `.github/assets/`, the
sources included, except `social-preview.png`.

`tools/readme/readme.test.mjs` guards the README and this page. It checks that every local link
and image exists, that every anchor matches a heading, that each marketplace plugin has a
section and is counted in the plugins badge, that every `<picture>` pairs a `-dark` source with
a `-light` fallback, and that the assets stay under the budget. It also reads `.project-terms`,
when the file exists, and fails on any project term in the docs or in the asset sources. Its
failure message names the file and the line, never the term.
