import json
import re
import subprocess
import urllib.request

import test_server
from test_changes import ChangesTestCase
from testsupport import HERE

CLIENT = HERE / "page" / "client.js"
CSS = HERE / "page" / "page.css"


class ClientTest(ChangesTestCase):
    """The page client: it must parse, call only this server's /api/, and ship inside the served page."""

    # Reuse the server helpers without inheriting (and re-running) ServerTest's own tests.
    def env(self):
        env = super().env()
        env["PLANNING_PORT"] = "0"
        return env

    start = test_server.ServerTest.start
    kill_server = test_server.ServerTest.kill_server

    def test_client_parses(self):
        r = subprocess.run(["node", "--check", str(CLIENT)], capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stderr)

    def test_client_calls_only_its_own_api(self):
        text = CLIENT.read_text()
        calls = re.findall(r"fetch\(\s*([^,)]*)", text)
        self.assertTrue(calls, "client.js makes no fetch call")
        for arg in calls:
            self.assertRegex(arg.strip(), r"""^(['"`]/api/|api\()""", f"fetch({arg}) does not start with /api/")
        self.assertNotRegex(text, r"""['"`]https?://""")

    def test_ask_inside_a_step_neither_toggles_nor_hides_its_wait_note(self):
        text = CLIENT.read_text()
        self.assertRegex(text, r"const ask = t\.closest\('button\.ask'\);\s*if \(ask\) \{\s*const host = askHostOf\(ask\);")
        self.assertNotIn("event.preventDefault(); // an Ask inside a <summary>", text)
        self.assertRegex(text, r"if \(host\.tagName === 'DETAILS'\) host\.open = true;")

    def test_diagram_nodes_and_phases_are_keyboard_operable(self):
        text = CLIENT.read_text()
        prep = re.search(r"function prepareDiagrams\(\) \{.*?\n  \}\n", text, re.S).group(0)
        for needle in ("setAttribute('role', 'group')", "setAttribute('tabindex', '0')", "setAttribute('role', 'button')",
                       "'Ask about ' + nodeLabel(node)", "setAttribute('role', 'link')"):
            self.assertIn(needle, prep)
        self.assertRegex(text, r"linkTerms\(\);")
        self.assertLess(text.index("    prepareDiagrams();"), text.index("    linkTerms();"))
        keys = re.search(r"function onKeydown\(event\) \{.*?\n  \}\n", text, re.S).group(0)
        self.assertIn("[data-segment-id]", keys)
        self.assertIn("[data-node-id]", keys)
        css = CSS.read_text()
        self.assertIn(".diagram [data-node-id]:focus-visible .dg-shape", css)

    def test_tabs_mark_current_and_keep_history(self):
        text = CLIENT.read_text()
        show = re.search(r"function showTab\(id\) \{.*?\n  \}\n", text, re.S).group(0)
        self.assertIn("setAttribute('aria-current', 'page')", show)
        self.assertIn("removeAttribute('aria-current')", show)
        self.assertIn("history.pushState(null, '', '#'", text)
        click = re.search(r"function onClick\(event\) \{.*?\n  \}\n", text, re.S).group(0)
        for link in ("tabLinkEl.dataset.tabLink", "tabEl.dataset.tab", "codeEl.dataset.code"):
            self.assertIn(f"pushHash({link})", click)
        self.assertRegex(text, r"addEventListener\('hashchange', \(\) => \{ if \(!route\(location\.hash\)\) \{ showTab\('overview'\)")
        jump = re.search(r"function jump\(id\) \{.*?\n  \}\n", text, re.S).group(0)
        self.assertIn("target.focus({ preventScroll: true })", jump)
        self.assertIn("'navigation')[0]?.type === 'reload'", text)

    def test_names_for_toast_dialog_and_paused_overlay(self):
        text = CLIENT.read_text()
        toast = re.search(r"function toast\(.*?\n  \}\n", text, re.S).group(0)
        self.assertNotIn("aria-label", toast)
        self.assertIn("text: 'Close'", toast)
        self.assertIn("dlg.setAttribute('aria-labelledby', 'pl-dialog-title')", text)
        self.assertIn("id: 'pl-dialog-title'", text)
        paused = re.search(r"function showPaused\(\) \{.*?\n  \}\n", text, re.S).group(0)
        for needle in ("'aria-labelledby': 'pl-paused-title'", "id: 'pl-paused-title'", "paused.focus()"):
            self.assertIn(needle, paused)

    def test_phone_layout_rules(self):
        css = CSS.read_text()
        for needle in (".table-scroll{overflow-x:auto", "min-width:var(--dg-w,0)", "nav.tabs{flex-wrap:nowrap;overflow-x:auto",
                       "@media (pointer:coarse){", "inset:-6px -4px", ".primary,.secondary{min-height:44px}", "dg-key text{font-size:11px}",
                       ".step-item>.ask{position:absolute"):
            self.assertIn(needle, css)

    def test_reload_keeps_opened_steps_open(self):
        text = CLIENT.read_text()
        save = re.search(r"function saveView\(\) \{.*?\n  \}\n", text, re.S).group(0)
        restore = re.search(r"function restoreView\(\) \{.*?\n  \}\n", text, re.S).group(0)
        for needle in ("$$('details.steps[open]')", "$$('details.step[open]')"):
            self.assertTrue(needle in save, f"saveView does not save {needle}")
        for needle in ("view.stepLists", "view.steps"):
            self.assertTrue(needle in restore, f"restoreView does not read {needle}")

    def test_step_rows_show_an_expand_marker(self):
        css = CSS.read_text()
        for needle in ("details.step>summary::before{", "details.step[open]>summary::before{",
                       "details.step>summary::-webkit-details-marker{display:none}"):
            self.assertTrue(needle in css, f"page.css lacks {needle}")

    def node_eval(self, source, expr):
        r = subprocess.run(["node", "-e", f"{source}\nconsole.log(JSON.stringify({expr}));"], capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stderr)
        return json.loads(r.stdout)

    def test_header_missing_reads_as_plain_words_for_the_user(self):
        text = CLIENT.read_text()
        block = re.search(r"  const HEADER_WORDS = .*?\n  function describe\(res\) \{.*?\n  \}\n", text, re.S).group(0)
        res = '{status: 422, ok: false, data: {diagnostics: [%s]}}'
        missing = lambda f: '{code: "header-missing", path: "%s", message: "the real plan needs %s"}' % (f, f)
        self.assertEqual(self.node_eval(block, "describe(%s)" % (res % ",".join(map(missing, ["architecture", "techStack"])))),
                         "Claude hasn't written the architecture and tech stack yet. Ask Claude to add them.")
        self.assertEqual(self.node_eval(block, "describe(%s)" % (res % missing("goal"))),
                         "Claude hasn't written the goal yet. Ask Claude to add it.")
        other = '{code: "x", path: "decisions[D9]", message: "bad"}'
        self.assertEqual(self.node_eval(block, "describe(%s)" % (res % other)), "decisions[D9]: bad")

    def test_create_checks_the_header_before_its_confirm_and_lists_open_decisions(self):
        text = CLIENT.read_text()
        body = re.search(r"async function doUpdateReal\(button\) \{.*?\n  \}\n", text, re.S).group(0)
        checks = body.index("button.dataset.missing")
        confirm = body.index("title: label + '?'")
        self.assertLess(checks, confirm, "the missing header is checked after the confirm")
        self.assertLess(body.index("return;", checks), confirm, "a missing header does not stop before the confirm")
        for needle in ("button.dataset.planFile", "button.dataset.open", "items: open.map(", "You can update the real plan again"):
            self.assertIn(needle, body)

    def block(self, start, end):
        return re.search(start + r".*?" + end, CLIENT.read_text(), re.S).group(0)

    def test_presets_follow_the_kind_of_target(self):
        block = self.block(r"  const PRESET_TEXT = ", r"const withPreset = [^\n]*\n")
        sets = self.node_eval(block, "Object.fromEntries(['D4','option:D4.a','T1','step:T1.2','S1','node:flow.x','rule:1','summary:2','check:ask.1','focus:1'].map(t => [t, presetsFor(t)]))")
        why = "Why this option?"
        for target in ("D4", "option:D4.a"):
            self.assertIn(why, sets[target])
        for target in ("T1", "step:T1.2", "S1", "node:flow.x", "rule:1", "summary:2", "check:ask.1", "focus:1"):
            self.assertNotIn(why, sets[target], target)
            self.assertIn("Explain it like I'm new", sets[target], target)

    def test_a_preset_is_inserted_not_substituted(self):
        block = self.block(r"  const PRESET_TEXT = ", r"const withPreset = [^\n]*\n")
        self.assertEqual(self.node_eval(block, "withPreset('', 'Why?')"), "Why?")
        self.assertEqual(self.node_eval(block, "withPreset('   ', 'Why?')"), "Why?")
        self.assertEqual(self.node_eval(block, "withPreset('my note  ', 'Why?')"), "my note\nWhy?")

    def test_ask_popover_returns_focus_keeps_tab_and_explains_its_toggle(self):
        text = CLIENT.read_text()
        close = self.block(r"function closePopover\(restore = false\) \{", r"\n  \}\n")
        self.assertIn("anchor.focus(", close)
        self.assertRegex(text, r"closePopover\(true\)")
        self.assertRegex(text, r"root\.addEventListener\('keydown', event => trapTab\(event, root\)\)")
        self.assertIn("Change request: Claude edits the plan, and you can undo it.", text)

    def test_every_open_disclosure_is_saved_under_a_stable_key(self):
        text = CLIENT.read_text()
        save = self.block(r"function saveView\(\) \{", r"\n  \}\n")
        restore = self.block(r"function restoreView\(\) \{", r"\n  \}\n")
        for needle in ("open: $$(OTHER_DETAILS + '[open]').map(detailsKey)", "actor: acting"):
            self.assertIn(needle, save)
        self.assertIn("detailsKey(d)", restore)
        self.assertIn("restoreFocus(view.actor)", restore)
        key = self.block(r"  function detailsKey\(details\) \{", r"\n  \}\n")
        self.assertNotIn("index", key.lower(), "the key must not be a DOM index")

    def test_the_acting_element_is_recorded_with_card_fallback(self):
        block = self.block(r"  const cardOf = ", r"(?=  function restoreFocus)")
        dom = """
        const mk = (attrs, closest) => ({ dataset: attrs, closest: sel => closest[sel] || null, matches: () => false });
        const card = { id: 'D4' };
        const pick = mk({ pick: 'D4', option: 'b' }, {});
        pick.closest = sel => ({ 'button.pickbtn': pick, 'article[id],.mini[id]': card })[sel] || null;
        const esc = v => v;
        const $ = () => null;
        """
        actor = self.node_eval(dom + block, "actorOf(pick)")
        self.assertEqual(actor["tries"], ['button.pickbtn[data-pick="D4"][data-option="b"]', "#D4"])

    def test_pick_is_locked_while_it_is_sent_and_the_line_is_stored_on_reload(self):
        text = CLIENT.read_text()
        save = self.block(r"function saveView\(\) \{", r"\n  \}\n")
        self.assertIn("if (inflight) storeLast(inflight)", save)
        pick = self.block(r"async function doPick\(button\) \{", r"\n  \}\n")
        self.assertLess(pick.index("b.disabled = true"), pick.index("await api('pick'"))
        self.assertIn("b.disabled = false", pick)
        self.assertNotIn("toast('Picked", text)
        start = self.block(r"function start\(\) \{", r"\n  \}\n")
        self.assertLess(start.index("restoreLast()"), start.index("restoreView()"))

    LAST_STUB = """
        const store = new Map();
        global.sessionStorage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k) };
        const LAST_KEY = 'planning-last-action';
        const box = { kids: [], replaceChildren(...k) { this.kids = k; } };
        const live = { textContent: '' };
        const summary = { focused: 0, focus() { this.focused++; } };
        const log = [];
        const $ = sel => ({ '[data-lastact]': box, '[data-announce]': live, 'details.drawer > summary': summary })[sel] || null;
        const el = (tag, props = {}) => ({ tag, ...props });
        global.setTimeout = fn => { log.push(fn); };
        let inflight = null;
    """

    def last_block(self):
        text = CLIENT.read_text()
        return self.block(r"  const clock = ", r"(?=  // The first Ask, thread button)")

    def test_local_time_format_for_a_fixed_date(self):
        code = self.LAST_STUB + self.last_block()
        out = self.node_eval(code, """(() => {
          const d = new Date(2026, 11, 5, 9, 7);
          const old = new Date(2026, 0, 2, 18, 30);
          return { clock: clock(d), same: when(new Date()) === clock(new Date()), older: when(old).startsWith('Jan 2') || when(old).includes('2'), has: when(old).endsWith(clock(old)) };
        })()""")
        self.assertRegex(out["clock"], r"09[:.]07")
        self.assertTrue(out["same"])
        self.assertTrue(out["has"])

    def test_localize_times_rewrites_every_time_node(self):
        code = self.LAST_STUB + self.last_block() + """
        const nodes = [{ a: '2026-12-05T09:07:00Z' }, { a: 'nonsense' }].map(o => ({ getAttribute: () => o.a, textContent: 'orig', title: '' }));
        const $$ = () => nodes;
        """
        out = self.node_eval(code, "(localizeTimes(), nodes.map(n => [n.textContent, n.title]))")
        self.assertNotEqual(out[0][0], "orig")
        self.assertEqual(out[0][1], "2026-12-05T09:07:00Z")
        self.assertEqual(out[1], ["orig", ""])

    def test_the_stored_line_is_in_the_dom_at_load_and_a_fresh_one_is_said_once(self):
        code = self.LAST_STUB + self.last_block()
        out = self.node_eval(code, """(() => {
          const res = {};
          announce('Picked B for D4 · sent to Claude');
          res.storedFresh = JSON.parse(store.get(LAST_KEY)).fresh;
          res.liveAfterAnnounce = live.textContent;
          box.kids = []; log.length = 0;
          restoreLast();                                  // the reload after the Pick
          res.shownAtLoad = box.kids.length > 0;           // synchronously, before any timer
          res.liveAtLoad = live.textContent;
          log.forEach(fn => fn());
          res.liveAfterTimer = live.textContent;
          res.flagAfter = JSON.parse(store.get(LAST_KEY)).fresh;
          live.textContent = ''; box.kids = []; log.length = 0;
          restoreLast();                                  // a later reload, Claude's own
          res.shownAgain = box.kids.length > 0;
          log.forEach(fn => fn());
          res.liveAfterSecond = live.textContent;
          return res;
        })()""")
        self.assertTrue(out["storedFresh"])
        self.assertEqual(out["liveAfterAnnounce"], "")
        self.assertTrue(out["shownAtLoad"])
        self.assertEqual(out["liveAtLoad"], "")
        self.assertEqual(out["liveAfterTimer"], "Picked B for D4 · sent to Claude")
        self.assertFalse(out["flagAfter"])
        self.assertTrue(out["shownAgain"])
        self.assertEqual(out["liveAfterSecond"], "")

    def test_dismiss_moves_focus_to_the_changes_summary_before_removing_itself(self):
        code = self.LAST_STUB + self.last_block()
        out = self.node_eval(code, """(() => {
          announce('Resolved the thread');
          const button = box.kids[1];
          const order = [];
          box.replaceChildren = () => order.push('removed:' + summary.focused);
          button.onclick();
          return { order, stored: store.has(LAST_KEY) };
        })()""")
        self.assertEqual(out["order"], ["removed:1"])
        self.assertFalse(out["stored"])

    def test_a_malformed_hash_names_nothing_instead_of_throwing(self):
        block = self.block(r"  function hashId\(hash\) \{", r"\n  \}\n")
        self.assertEqual(self.node_eval(block, "['#%E0', '#store', '#a%20b', '', undefined].map(hashId)"), ["", "store", "a b", "", ""])
        text = CLIENT.read_text()
        self.assertNotIn("decodeURIComponent(location.hash", text)
        self.assertEqual(text.count("decodeURIComponent("), 1)

    TERMS = r"""
        const WORD_CHAR = /[\p{L}\p{N}_]/u;
    """

    def test_terms_skip_sentence_starts_and_headings_and_link_mid_sentence_names(self):
        text = CLIENT.read_text()
        block = self.block(r"  const termPattern = ", r"(?=  function linkTerms)")
        pattern = "termPattern(['Store', 'Redis'])"
        run = lambda value, prev=False: self.node_eval(self.TERMS + block, "termMatches(%s, %s, %s).map(m => [m[0], m.index])" % (json.dumps(value), pattern, "true" if prev else "false"))
        self.assertEqual(run("Store answers in memory"), [])
        self.assertEqual(run("  Store answers"), [])
        self.assertEqual(run("It is saved. Store answers later"), [])
        self.assertEqual(run("Really? Store it"), [])
        self.assertEqual(run("Answers go to the Store, then Redis"), [["Store", 18], ["Redis", 30]])
        self.assertEqual(run("Store answers", prev=True), [["Store", 0]])  # follows inline markup: mid-sentence
        self.assertEqual(run("the store is not Redisx"), [])
        no_terms = re.search(r"const NO_TERMS_IN = '([^']*)'", text).group(1).split(",")
        for selector in ("h2", "h3", "h4", ".ctitle"):
            self.assertIn(selector, no_terms)
        linker = self.block(r"function linkTerms\(\) \{", r"\n  \}\n")
        self.assertIn("'gu'", block)
        self.assertNotIn("toLowerCase", linker + block)

    def test_paused_overlay_blocks_the_page_and_names_the_reopen_command(self):
        paused = self.block(r"function showPaused\(\) \{", r"\n  \}\n")
        self.assertIn("/planner-companion:plan reopen ", paused)
        self.assertIn("part.inert = true", paused)
        self.assertIn("dataset.planDir", paused)

    def test_styles_keep_text_pairs_and_focus_on_tokens(self):
        css = CSS.read_text()
        rules = css.split("\n")[2:]  # past the two token lines
        self.assertNotRegex("\n".join(r for r in rules if not r.startswith(".pl-paused")), r"#[0-9a-fA-F]{3,6}\b",
                            "a component rule hardcodes a colour")
        for needle in ("color-scheme:light dark", "--on-accent:#fff", "--on-accent:#0b1020",
                       ":focus-visible{outline:2px solid var(--focus)", ".thread.resolved{color:var(--muted)}"):
            self.assertIn(needle, css)
        self.assertRegex(css, r"\.primary\{[^}]*color:var\(--on-accent\)")
        self.assertRegex(css, r"\.pl-actions button\.primary\{[^}]*color:var\(--on-accent\)")
        self.assertRegex(css, r"\.pl-pop textarea\{[^}]*border:1px solid var\(--edge\)")
        self.assertRegex(css, r'\.pl-toggle button\[aria-pressed="true"\]\{[^}]*border:2px')
        self.assertNotRegex(css, r"\.did\{[^}]*--accent")
        self.assertNotRegex(css, r"\.box\{[^}]*border-left")
        self.assertNotIn("opacity:.75", css)

    def test_served_page_inlines_the_client(self):
        self.start()
        req = urllib.request.Request(f"http://{self.host}/", headers={"Cookie": f"planning-key-{self.port}={self.key}"})
        with urllib.request.urlopen(req, timeout=60) as r:
            html = r.read().decode()
        marker = re.search(r"CLIENT_MARKER = '([^']+)'", CLIENT.read_text()).group(1)
        self.assertIn(marker, html)
