import copy
import json
import re
from html.parser import HTMLParser

from testsupport import HERE, fixture
from test_changes import ChangesTestCase

VOID = {"meta", "link", "br", "hr", "img", "input", "path", "rect", "circle", "line", "use", "stop", "polygon", "polyline", "ellipse"}


class Node:
    def __init__(self, tag, attrs, parent=None):
        self.tag, self.attrs, self.parent, self.children = tag, dict(attrs), parent, []

    def text(self):
        return "".join(c if isinstance(c, str) else c.text() for c in self.children)

    def walk(self):
        for c in self.children:
            if isinstance(c, Node):
                yield c
                yield from c.walk()

    def cls(self):
        return (self.attrs.get("class") or "").split()

    def find_all(self, tag=None, cls=None, **attrs):
        want = {k.replace("_", "-"): v for k, v in attrs.items()}

        def ok(n):
            if tag and n.tag != tag:
                return False
            if cls and cls not in n.cls():
                return False
            for k, v in want.items():
                if k not in n.attrs or (v is not True and n.attrs[k] != v):
                    return False
            return True
        return [n for n in self.walk() if ok(n)]

    def find(self, *a, **kw):
        found = self.find_all(*a, **kw)
        return found[0] if found else None

    def inside(self, tag):
        n = self.parent
        while n:
            if n.tag == tag:
                return True
            n = n.parent
        return False


class Page(HTMLParser):
    def __init__(self, html):
        super().__init__(convert_charrefs=True)
        self.root = Node("#root", {})
        self.cur = self.root
        self.feed(html)

    def handle_starttag(self, tag, attrs):
        n = Node(tag, attrs, self.cur)
        self.cur.children.append(n)
        if tag not in VOID:
            self.cur = n

    def handle_startendtag(self, tag, attrs):
        self.cur.children.append(Node(tag, attrs, self.cur))

    def handle_endtag(self, tag):
        n = self.cur
        while n is not self.root and n.tag != tag:
            n = n.parent
        if n is not self.root:
            self.cur = n.parent

    def handle_data(self, data):
        self.cur.children.append(data)


def one_domain(src):
    src = copy.deepcopy(src)
    src["domains"] = src["domains"][:1]
    src["flow"]["phaseDomains"] = {"Ask": "ask", "Store": "ask"}
    for coll in ("decisions", "scenarios"):
        for e in src[coll]:
            e["domain"] = "ask" if e.get("domain") else e.get("domain")
    return src


class PageTest(ChangesTestCase):
    n_plans = 0

    def load(self, src):
        """A fresh plan folder holding src (via an author patch); returns its path."""
        PageTest.n_plans += 1
        old, self.dir = self.dir, self.init_plan(f"variant{PageTest.n_plans}")
        patch = {"set": {k: v for k, v in src.items() if k not in ("decisions", "tasks", "scenarios", "slug")},
                 "upsert": src["decisions"] + src["tasks"] + src["scenarios"]}
        self.apply(patch, kind="author")
        return self.dir

    def render(self, src=None, raw=False):
        if src is not None:
            self.load(src)
        out = self.tmp / "page.html"
        r = self.cli("render", self.dir, "--out", out)
        self.assertEqual(r.returncode, 0, r.stderr + r.stdout)
        html = out.read_text()
        return html if raw else Page(html).root

    def page(self):
        return self.render()

    def ask_server_up(self):
        info = self.state_dir(self.dir) / "server-info.json"
        info.parent.mkdir(parents=True, exist_ok=True)
        info.write_text(json.dumps({"port": 1, "key": "k", "pid": 1}))

    def card(self, code, root=None):
        root = root or self.page()
        found = root.find(id=code)
        self.assertIsNotNone(found, f"no element with id={code}")
        return found

    def test_tabs(self):
        root = self.page()
        self.assertEqual([n.attrs["data-tab"] for n in root.find_all(data_tab=True)],
                         ["overview", "ask", "store", "entities", "index"])
        self.assertEqual(sorted(n.attrs["data-tab-panel"] for n in root.find_all(data_tab_panel=True)),
                         sorted(["overview", "ask", "store", "entities", "index"]))

    def test_one_domain_has_no_domain_tabs(self):
        root = self.render(one_domain(fixture()))
        self.assertEqual([n.attrs["data-tab"] for n in root.find_all(data_tab=True)], ["overview", "entities", "index"])
        overview = root.find(data_tab_panel="overview")
        for code in ("D1", "D2", "D4", "S1", "S2"):
            self.assertIsNotNone(overview.find(id=code), code)
        self.assertIsNotNone(overview.find(data_ask_target="check:ask.1"))
        self.assertIsNotNone(overview.find(data_diagram="domain-ask"))
        for link in overview.find_all(cls="phase-link"):
            self.assertEqual(link.attrs["href"], "#overview")

    def test_card_slots_and_hidden_footer(self):
        card = self.card("D1").text()
        self.assertIn("At scale / if it fails", card)
        self.assertIn("Data from", card)
        self.assertIn("Left empty: User sees, Names, Drags along, Terms", card)

    def test_slot_shown_when_present_and_dropped_from_footer(self):
        src = fixture()
        src["decisions"][0]["slots"]["userSees"] = "A 400 banner."
        card = self.card("D1", self.render(src)).text()
        self.assertIn("A 400 banner.", card)
        self.assertIn("Left empty: Names, Drags along, Terms", card)

    def test_more_context_is_collapsed(self):
        more = self.card("D1").find("details", cls="more")
        self.assertIsNotNone(more)
        self.assertNotIn("open", more.attrs)
        self.assertIn("src/Ask.php:12", more.text())
        self.assertIsNotNone(more.find("a", cls="code", data_code="T1"))

    def test_codes_link_with_their_meaning(self):
        root = self.page()
        panel = root.find(data_tab_panel="overview")
        links = [a for a in panel.find_all("a", cls="code") if a.attrs["data-code"] == "D4"]
        self.assertTrue(links)
        for a in links:
            self.assertEqual((a.attrs["href"], a.attrs["title"]), ("#D4", "D4: Retention of answers"))
        t1 = [a for a in root.find_all("a", cls="code") if a.attrs["data-code"] == "T1"]
        self.assertEqual({a.attrs["title"] for a in t1}, {"T1: Accept questions"})

    def test_open_card_offers_picks(self):
        card = self.card("D4")
        picks = card.find_all("button", data_pick="D4")
        self.assertEqual([b.attrs["data-option"] for b in picks], ["a", "b"])
        # Every option gets the same Pick: the page does not vote for Claude's suggestion.
        self.assertEqual({(tuple(b.cls()), b.text()) for b in picks}, {(("pickbtn",), "Pick")})
        self.assertEqual(self.card("D1").find_all("button", data_pick=True), [])

    def test_open_card_is_marked_open_and_shows_the_suggestion_as_a_neutral_chip(self):
        root = self.page()
        d4 = self.card("D4", root)
        self.assertEqual(d4.find("header").find(cls="openmark").text(), "Open · pick one")
        rows = d4.find_all(cls="opt")
        self.assertEqual([r.attrs["data-opt-state"] for r in rows], ["open", "open"])
        self.assertEqual([("data-suggested" in r.attrs) for r in rows], [False, True])
        self.assertEqual(rows[1].find(cls="suggest").text(), "Claude suggests")
        self.assertIsNone(rows[0].find(cls="suggest"))
        self.assertIsNone(d4.find(cls="tag"))
        d2 = self.card("D2", root)
        self.assertIsNone(d2.find(cls="openmark"))
        self.assertIsNone(d2.find(cls="suggest"))
        self.assertEqual([r.attrs["data-opt-state"] for r in d2.find_all(cls="opt")], ["picked", "alt"])

    def test_create_button_waits_for_open_decisions(self):
        root = self.page()
        button = root.find("button", data_action="update-real")
        self.assertEqual((button.cls(), button.text()), (["secondary"], "Create the real plan"))
        self.assertEqual((button.attrs["data-open"], button.attrs["data-missing"]), ("D4", ""))
        self.assertTrue(button.attrs["data-plan-file"].endswith("plan.md"), button.attrs["data-plan-file"])
        note = root.find(cls="titlebar").find(cls="open-note")
        self.assertEqual(note.text(), "1 open decision: D4")
        self.assertIsNotNone(note.find("a", cls="code", data_code="D4"))
        self.cli_json("pick", self.dir, "D4", "b")
        root = self.page()
        button = root.find("button", data_action="update-real")
        self.assertEqual((button.cls(), button.attrs["data-open"]), (["primary"], ""))
        self.assertIsNone(root.find(cls="open-note"))

    def test_open_note_names_at_most_five_decisions(self):
        src = fixture()
        d4 = next(d for d in src["decisions"] if d["id"] == "D4")
        extra = [dict(d4, id=f"D{n}", title=f"Open {n}") for n in range(5, 11)]
        src["decisions"] += extra
        src["counters"]["D"] = 10
        note = self.render(src).find(cls="open-note")
        self.assertEqual(note.text(), "7 open decisions: D4, D5, D6, D7, D8 and 2 more")

    def test_missing_header_is_on_the_button_before_the_confirm(self):
        src = fixture()
        src["architecture"] = ""
        del src["techStack"]
        d4 = next(d for d in src["decisions"] if d["id"] == "D4")
        d4.update(state="settled", pick="b", whyPick="Bounded size.")
        root = self.render(src)
        button = root.find("button", data_action="update-real")
        self.assertEqual((button.cls(), button.attrs["data-missing"]), (["secondary"], "architecture techStack"))
        self.assertEqual(root.find(cls="open-note").text(), "Claude hasn't written the plan header yet")
        head = root.find(data_tab_panel="overview").find("dl", cls="plan-head")
        self.assertEqual([n.text() for n in head.find_all("dt")], ["Goal"])

    def test_overview_shows_the_plan_header(self):
        head = self.page().find(data_tab_panel="overview").find("dl", cls="plan-head")
        self.assertEqual([n.text() for n in head.find_all("dt")], ["Goal", "Architecture", "Tech stack"])
        self.assertEqual(head.find_all("dd")[2].text(), "Node, SQLite")

    def test_index_strikes_a_removed_code(self):
        index = self.page().find(data_tab_panel="index")
        row = index.find("tr", id="D3")
        self.assertIsNotNone(row)
        self.assertIsNotNone(row.find("s"))
        self.assertIn("replaced by D4", row.text())
        self.assertIsNotNone(row.find("a", cls="code", data_code="D4"))
        live = [r for r in index.find_all("tr") if "Reject empty questions" in r.text()][0]
        self.assertIsNone(live.find("s"))
        self.assertIsNone(live.attrs.get("id"))
        self.assertIsNone(self.page().find(cls="card", id="D3"))

    def test_changed_card_shows_old_pick(self):
        self.cli_json("pick", self.dir, "D2", "b")
        root = self.page()
        d2 = self.card("D2", root)
        old = d2.find("s", cls="old-pick")
        self.assertIn("SQLite", old.text())
        self.assertIn("Files", d2.find(cls="opt", data_opt_state="picked").text())
        self.assertIn("changed", d2.find(cls="changed").text())
        t2 = self.card("T2", root)
        self.assertIn("re-check", t2.find(cls="recheck").text())
        self.assertIsNone(self.card("D1", root).find(cls="changed"))

    def test_old_pick_hidden_when_back_to_the_real_pick(self):
        self.cli_json("pick", self.dir, "D2", "b")
        self.cli_json("pick", self.dir, "D2", "a")
        d2 = self.card("D2")
        self.assertIsNone(d2.find("s", cls="old-pick"))

    def test_every_element_is_askable(self):
        targets = {n.attrs["data-ask-target"] for n in self.page().find_all(data_ask_target=True)}
        for t in ("D1", "D4", "T1", "T2", "S1", "S2", "rule:1", "summary:1", "summary:3", "check:ask.1",
                  "check:store.1", "focus:1"):
            self.assertIn(t, targets)

    def test_summary_rules_and_checks_carry_a_row_end_ask(self):
        root = self.page()
        for target in ("summary:1", "rule:1", "check:ask.1", "focus:1"):
            row = root.find("li", data_ask_target=target)
            self.assertIsNotNone(row, target)
            self.assertIsNotNone(row.find("button", cls="ask"), target)

    def test_pending_list_item_keeps_a_thin_left_rule_not_a_box(self):
        css = (HERE / "page" / "page.css").read_text()
        self.assertRegex(css, r"li\[data-pending\]\{border-left:2px dashed var\(--edge\)")
        self.assertNotRegex(css, r"li\[data-pending\]\s*[,{][^}]*border-style:dashed")
        self.assertIn("@media (hover:hover){li>.ask,.opt>.ask{opacity:0}", css)

    def test_cards_can_take_focus_and_a_last_action_live_region_exists_before_it_fills(self):
        root = self.page()
        self.assertEqual(self.card("D4", root).attrs.get("tabindex"), "-1")
        self.assertEqual(self.card("T1", root).attrs.get("tabindex"), "-1")
        live = root.find(data_lastact=True)
        self.assertEqual(live.children, [])
        announce = root.find(data_announce=True)
        self.assertEqual(announce.attrs["role"], "status")
        self.assertEqual(announce.attrs["aria-live"], "polite")
        self.assertEqual(announce.children, [])
        self.assertNotIn("aria-live", live.attrs)

    def test_pick_button_names_its_option_and_body_names_the_plan_folder(self):
        root = self.page()
        pick = self.card("D4", root).find("button", cls="pickbtn")
        self.assertTrue(pick.attrs["data-option-label"])
        self.assertIn("data-plan-dir", root.find("body").attrs)

    def test_every_option_is_askable_on_open_and_settled_cards(self):
        root = self.page()
        for code in ("D2", "D4"):  # D2 is settled, D4 is open
            for key in "ab":
                row = self.card(code, root).find(data_ask_target=f"option:{code}.{key}")
                self.assertIsNotNone(row, f"option:{code}.{key}")
                self.assertIn("opt", row.cls())
                self.assertIsNotNone(row.find("button", cls="ask"))

    def test_option_ask_label_names_decision_option_and_label(self):
        row = self.card("D4").find(data_ask_target="option:D4.b")
        self.assertEqual(row.attrs["data-ask-label"], "D4 · option b · 30 days")

    def test_option_thread_sits_under_its_option(self):
        self.ask_server_up()
        self.cli_json("ask", self.dir, "comment", "option:D2.b", "why not b?")
        card = self.card("D2")
        row_b = card.find(data_ask_target="option:D2.b")
        self.assertIsNotNone(row_b.find(data_thread="t1"))
        self.assertIsNone(card.find(data_ask_target="option:D2.a").find(data_thread="t1"))
        self.assertIn("data-pending", row_b.attrs)
        self.assertNotIn("data-pending", card.attrs)

    def test_thread_on_a_missing_option_goes_to_other_threads(self):
        self.ask_server_up()
        self.cli_json("ask", self.dir, "comment", "option:D4.z", "lost?")
        other = self.page().find(data_tab_panel="overview").find(cls="other-threads")
        self.assertIsNotNone(other.find(data_thread="t1"))

    def test_option_label_is_escaped_in_its_ask_label(self):
        s = fixture()
        next(d for d in s["decisions"] if d["id"] == "D4")["options"][1]["label"] = '<b>"30" & up</b>'
        row = self.card("D4", self.render(s)).find(data_ask_target="option:D4.b")
        self.assertEqual(row.attrs["data-ask-label"], 'D4 · option b · <b>"30" & up</b>')
        self.assertIsNone(row.find("b"))

    def test_task_steps_are_a_closed_list_of_askable_titles(self):
        steps = self.card("T1").find("details", cls="steps")
        self.assertNotIn("open", steps.attrs)
        self.assertEqual(steps.find("summary").text().strip(), "Steps (1)")
        step = steps.find("details", data_ask_target="step:T1.1")
        self.assertNotIn("open", step.attrs)
        self.assertEqual(step.attrs["data-ask-label"], "T1 · step 1 · Write the failing test")
        head = step.find("summary")
        self.assertIn("Write the failing test", head.text())
        self.assertIsNone(head.find("button"), "an interactive control sits inside the summary")
        ask = step.parent.find("button", cls="ask")
        self.assertEqual(ask.attrs["data-ask-for"], "step:T1.1")
        self.assertFalse(ask.inside("summary"))

    def test_every_ask_and_pick_names_what_it_is_about(self):
        root = self.page()
        asks = root.find_all("button", cls="ask")
        self.assertTrue(asks)
        for b in asks:
            self.assertTrue(b.attrs.get("aria-label", "").startswith("Ask about "), b.attrs)
        names = [b.attrs["aria-label"] for b in asks]
        self.assertEqual(len(names), len(set(names)), "two Ask buttons share one name")
        self.assertIn("Ask about D4, option b, 30 days", names)
        picks = root.find_all("button", cls="pickbtn")
        self.assertTrue(picks)
        for b in picks:
            self.assertEqual(b.attrs["aria-label"], f"Pick {b.attrs['data-option-label']} for {b.attrs['data-pick']}")
            self.assertEqual(b.text().strip(), "Pick")

    def test_active_tab_is_marked_current_and_the_nav_is_named(self):
        root = self.page()
        current = [n.attrs["data-tab"] for n in root.find_all(data_tab=True) if n.attrs.get("aria-current") == "page"]
        self.assertEqual(current, ["overview"])
        self.assertTrue(root.find("nav", cls="tabs").attrs.get("aria-label"))

    def test_heading_levels_never_skip(self):
        root = self.page()
        for panel in root.find_all(data_tab_panel=True):
            levels = [int(n.tag[1]) for n in panel.walk() if n.tag in ("h1", "h2", "h3", "h4")]
            last = 1
            for lv in levels:
                self.assertLessEqual(lv, last + 1, f"{panel.attrs['data-tab-panel']}: h{lv} after h{last}")
                last = lv
        domain = root.find(data_tab_panel="ask")
        self.assertEqual({n.tag for n in domain.find_all(cls="ctitle")}, {"h3"})
        self.assertEqual({n.tag for n in root.find(data_tab_panel="overview").find_all(cls="ctitle")}, {"h4"})

    def test_index_table_scrolls_in_its_own_labelled_box(self):
        box = self.page().find(data_tab_panel="index").find(cls="table-scroll")
        self.assertEqual((box.attrs["role"], box.attrs["tabindex"]), ("region", "0"))
        self.assertTrue(box.attrs.get("aria-label"))
        self.assertIsNotNone(box.find("table"))

    def test_diagram_svg_carries_its_drawn_width_as_a_floor(self):
        svg = self.page().find(data_diagram="flow").find("svg")
        self.assertRegex(svg.attrs["style"], r"^--dg-w:\d+(\.\d+)?px$")

    def test_step_body_shows_code_run_and_expected(self):
        step = self.card("T1").find(data_ask_target="step:T1.1")
        self.assertEqual(step.find("pre").text(), "assertSame(400, $r->status());")
        self.assertFalse(step.find("pre").inside("summary"))
        for part in ("An empty question is rejected.", "Run: php artisan test", "Expected: FAIL"):
            self.assertIn(part, step.text())

    def test_task_without_steps_has_no_steps_section(self):
        s = fixture()
        s["tasks"][1]["steps"] = []
        self.assertIsNone(self.card("T2", self.render(s)).find(cls="steps"))

    def test_step_thread_opens_its_step(self):
        self.ask_server_up()
        self.cli_json("ask", self.dir, "comment", "step:T1.1", "why php?")
        card = self.card("T1")
        self.assertIn("open", card.find("details", cls="steps").attrs)
        step = card.find(data_ask_target="step:T1.1")
        self.assertIn("open", step.attrs)
        self.assertIn("data-pending", step.attrs)
        self.assertIsNotNone(step.find(data_thread="t1"))

    def test_resolved_step_thread_leaves_the_step_closed(self):
        self.ask_server_up()
        self.cli_json("ask", self.dir, "comment", "step:T1.1", "why php?")
        self.cli_json("answer", self.dir, "q1", "--text", "the fixture is php")
        self.cli_json("resolve", self.dir, "t1")
        step = self.card("T1").find(data_ask_target="step:T1.1")
        self.assertNotIn("open", step.attrs)
        self.assertIsNotNone(step.find(data_thread="t1"))

    def test_thread_on_a_missing_step_goes_to_other_threads(self):
        self.ask_server_up()
        self.cli_json("ask", self.dir, "comment", "step:T1.9", "lost?")
        other = self.page().find(data_tab_panel="overview").find(cls="other-threads")
        self.assertIsNotNone(other.find(data_thread="t1"))

    def test_step_text_is_escaped(self):
        s = fixture()
        step = s["tasks"][0]["steps"][0]
        step["title"] = '<img src=x onerror=alert(3)> "t"'
        step["code"]["text"] = "</code><script>alert(4)</script>"
        html = self.render(s, raw=True)
        self.assertNotIn("<img src=x onerror=alert(3)>", html)
        self.assertNotIn("<script>alert(4)", html)
        el = self.card("T1", Page(html).root).find(data_ask_target="step:T1.1")
        self.assertEqual(el.attrs["data-ask-label"], 'T1 · step 1 · <img src=x onerror=alert(3)> "t"')
        self.assertEqual(el.find("pre").text(), "</code><script>alert(4)</script>")

    def test_pending_question_marks_its_element(self):
        self.ask_server_up()
        self.cli_json("ask", self.dir, "comment", "D1", "why?")
        root = self.page()
        self.assertIn("data-pending", self.card("D1", root).attrs)
        self.assertNotIn("data-pending", self.card("D2", root).attrs)

    def test_waiting_marker_matches_the_client(self):
        self.ask_server_up()
        self.cli_json("ask", self.dir, "comment", "D1", "why?")
        rendered = self.card("D1").find(cls="wait").text()
        client = re.search(r"class: 'wait', text: '([^']+)'", (HERE / "page" / "client.js").read_text()).group(1)
        self.assertEqual((rendered, client), ("Waiting for Claude.", "Waiting for Claude."))

    def test_phases_link_to_their_domain(self):
        panel = self.page().find(data_tab_panel="overview")
        links = {a.text().strip(): a for a in panel.find_all("a", cls="phase-link")}
        self.assertEqual(links["Ask"].attrs["data-tab-link"], "ask")
        self.assertEqual(links["Store"].attrs["data-tab-link"], "store")
        self.assertEqual(links["Store"].attrs["href"], "#store")

    def test_task_cards_under_the_task_graph(self):
        panel = self.page().find(data_tab_panel="overview")
        self.assertIsNotNone(panel.find(data_diagram="tasks"))
        self.assertIsNotNone(panel.find("article", id="T1"))
        self.assertIsNotNone(panel.find("article", id="T2"))

    def test_diagram_ids_are_prefixed_per_spec(self):
        html = self.render(raw=True)
        for prefix in ("pl-flow-", "pl-domain-ask-", "pl-domain-store-", "pl-entities-", "pl-tasks-"):
            self.assertIn(f'id="{prefix}', html, prefix)

    def test_broken_diagram_does_not_blank_page(self):
        s = fixture()
        s["domains"][0]["diagram"]["rows"] = [["a > missing", ""]]
        html = self.render(s, raw=True)
        self.assertIn('class="diagram-error"', html)
        self.assertIn('id="D1"', html)

    def test_phase_bands_and_node_attributes_for_hover(self):
        html = self.render(raw=True)
        self.assertIn("data-segment-id=", html)
        self.assertIn("data-node-id=", html)

    def test_cards_list_their_nodes(self):
        self.assertEqual(self.card("D1").attrs["data-nodes"], "api")

    def test_thread_sits_inside_its_element_with_inert_controls(self):
        self.ask_server_up()
        self.cli_json("ask", self.dir, "comment", "D1", "why?")
        self.cli_json("answer", self.dir, "q1", "--text", "because", "--suggest-change")
        root = self.page()
        thread = self.card("D1", root).find(data_thread="t1")
        self.assertIsNotNone(thread)
        self.assertIn("because", thread.text())
        self.assertIsNotNone(thread.find(data_action="resolve"))
        self.assertIn("suggested", thread.find(data_action="to-change").cls())

    def test_to_change_not_suggested_without_a_suggestion(self):
        self.ask_server_up()
        self.cli_json("ask", self.dir, "comment", "D1", "why?")
        thread = self.page().find(data_thread="t1")
        self.assertNotIn("suggested", thread.find(data_action="to-change").cls())

    def test_resolved_thread_is_collapsed(self):
        self.ask_server_up()
        self.cli_json("ask", self.dir, "comment", "D1", "why?")
        self.cli_json("resolve", self.dir, "t1")
        thread = self.page().find(data_thread="t1")
        self.assertEqual(thread.tag, "details")
        self.assertNotIn("open", thread.attrs)

    def test_node_thread_renders_below_its_diagram(self):
        self.ask_server_up()
        self.cli_json("ask", self.dir, "comment", "node:domain-ask.api", "what is this?")
        fig = self.page().find(data_diagram="domain-ask")
        self.assertIsNotNone(fig.find(data_thread="t1"))

    def test_unplaced_thread_goes_to_other_threads(self):
        self.ask_server_up()
        self.cli_json("ask", self.dir, "comment", "D99", "lost?")
        root = self.page()
        other = root.find(data_tab_panel="overview").find(cls="other-threads")
        self.assertIsNotNone(other.find(data_thread="t1"))

    def test_changes_drawer_lists_newest_first_with_undo(self):
        self.cli_json("pick", self.dir, "D2", "b")
        self.cli_json("pick", self.dir, "D4", "a")
        rows = self.page().find_all(data_change=True)
        self.assertEqual([r.attrs["data-change"] for r in rows], ["c2", "c1"])
        self.assertIn("D4", rows[0].text())
        self.assertIsNotNone(rows[0].find(data_action="undo"))
        self.assertIsNotNone(rows[1].find("a", cls="code", data_code="D2"))

    def test_update_button(self):
        self.assertIsNotNone(self.page().find(data_action="update-real"))

    def test_changes_drawer_count_and_empty_text_follow_the_real_plan(self):
        drawer = self.page().find("details", cls="drawer")
        self.assertIsNone(drawer.find(cls="badge"))
        self.assertIn("No changes yet.", drawer.text())
        self.cli_json("pick", self.dir, "D4", "b")
        self.assertEqual(self.page().find("details", cls="drawer").find(cls="badge").text(), "1")
        self.cli_json("update", self.dir)
        root = self.page()
        drawer = root.find("details", cls="drawer")
        self.assertIsNone(drawer.find(cls="badge"))
        self.assertIn("No changes since the real plan.", drawer.text())
        self.assertEqual(root.find("button", data_action="update-real").text(), "Update the real plan")

    def test_source_text_is_escaped(self):
        s = fixture()
        s["decisions"][0]["title"] = '<img src=x onerror=alert(1)> "q"'
        s["summary"][0] = "<script>alert(2)</script>"
        html = self.render(s, raw=True)
        self.assertNotIn("<img src=x", html)
        self.assertNotIn("<script>alert(2)", html)
        root = Page(html).root
        self.assertIn('<img src=x onerror=alert(1)> "q"', self.card("D1", root).text())

    def test_no_anchor_inside_an_anchor(self):
        self.ask_server_up()
        self.cli_json("pick", self.dir, "D2", "b")
        self.cli_json("ask", self.dir, "comment", "D1", "see D2")
        html = self.render(raw=True)
        outer = self

        class Check(HTMLParser):
            depth = 0
            bad = []

            def handle_starttag(self, tag, attrs):
                if tag != "a":
                    return
                if self.depth:
                    self.bad.append(dict(attrs).get("class") or dict(attrs).get("href"))
                self.depth += 1

            def handle_endtag(self, tag):
                if tag == "a" and self.depth:
                    self.depth -= 1
        check = Check()
        check.feed(html)
        outer.assertEqual(check.bad, [])
        tile = Page(html).root.find(cls="tile")
        self.assertNotEqual(tile.tag, "a")
        self.assertIsNotNone(tile.find("a", data_tab_link=True))

    def test_thread_message_and_change_summary_are_escaped(self):
        self.ask_server_up()
        payload = "<img src=x onerror=alert(1)>"
        self.cli_json("ask", self.dir, "comment", "D1", payload)
        self.cli_json("answer", self.dir, "q1", "--text", payload)
        d4 = dict(next(d for d in fixture()["decisions"] if d["id"] == "D4"), title="Retitled")
        self.apply({"upsert": [d4]}, summary=payload)
        html = self.render(raw=True)
        self.assertNotIn("<img src=x", html)
        thread = Page(html).root.find(data_thread="t1")
        self.assertIn(payload, thread.text())
        row = Page(html).root.find(data_change=True)
        self.assertIn(payload, row.text())

    def test_page_is_self_contained(self):
        html = self.render(raw=True)
        self.assertNotRegex(html, r'(?:src|href)="https?://')
        self.assertNotIn("@import", html)
        self.assertNotIn("<link", html)
        self.assertEqual(Page(html).root.find_all("script", src=True), [])

    def test_render_keeps_no_diagram_cache(self):
        self.render()
        self.assertFalse((self.state_dir(self.dir) / "diagrams").exists())

    def test_help_lists_render(self):
        self.assertRegex(self.cli("--help").stdout, r"(?m)^render\s")

    # ---- polish (wave 4) ----

    def test_a_figure_drops_its_caption_when_the_heading_above_says_the_same(self):
        root = self.page()
        flow = root.find("figure", data_diagram="flow")
        self.assertIsNone(flow.find("figcaption"))
        self.assertEqual(flow.attrs["aria-label"], "Question to stored answer")
        self.assertIsNone(root.find("figure", data_diagram="tasks").find("figcaption"))
        src = fixture()
        src["domains"][0]["diagram"]["title"] = "Accepting a question"
        caption = self.render(src).find(data_tab_panel="ask").find("figure").find("figcaption")
        self.assertEqual(caption.text(), "Accepting a question")

    def test_a_domain_has_one_name_in_tab_tile_heading_and_index(self):
        root = self.page()
        self.assertEqual([a.text().split(" D")[0] for a in root.find_all("a", data_tab=True)][1:3], ["ask", "store"])
        names = [a.text() for a in root.find_all(cls="tile") for a in a.find_all("a", data_tab_link=True)]
        self.assertEqual(names, ["ask", "store"])
        panel = root.find(data_tab_panel="ask")
        self.assertEqual(panel.find("h2").text(), "ask")
        self.assertIn("How is a question accepted?", panel.find(cls="meta").text())
        where = [a.text() for a in root.find(data_tab_panel="index").find_all("a", data_tab_link=True)]
        self.assertIn("ask", where)
        self.assertNotIn("Ask", where)

    def test_a_domain_slug_prints_as_written(self):
        src = fixture()
        src["domains"][0]["id"] = "api"
        for d in src["decisions"] + src["scenarios"]:
            if d.get("domain") == "ask":
                d["domain"] = "api"
        src["flow"]["phaseDomains"] = {"Ask": "api", "Store": "api"}
        root = self.render(src)
        self.assertEqual(root.find(data_tab_panel="api").find("h2").text(), "api")

    def test_ids_with_leading_zeros_print_as_written(self):
        src = fixture()
        extra = copy.deepcopy(next(d for d in src["decisions"] if d["id"] == "D4"))
        extra["id"] = "D05"
        extra["title"] = "A second question"
        src["decisions"].append(extra)
        root = self.render(src)
        self.assertIsNotNone(root.find(id="D05"))
        self.assertIn("D4–D05", root.find(data_tab_panel="store").find(cls="meta").text())
        self.assertIn("D4–D05", root.find("a", data_tab="store").find(cls="sub").text())

    def test_a_decision_without_a_state_reads_as_open_like_plan_md(self):
        src = fixture()
        for d in src["decisions"]:
            if d["id"] == "D4":
                d.pop("state", None)
        root = self.render(src)
        self.assertEqual(self.card("D4", root).attrs["data-state"], "open")
        row = [r for r in root.find(data_tab_panel="index").find_all("tr") if r.text().startswith("D4") and "Removed" not in r.text()][0]
        self.assertIn("Open", row.text())
        self.assertNotIn("Settled", row.text())
        self.assertIn("open decision", root.find(cls="create").text())

    def test_decision_sets_read_the_same_in_tab_meta_and_tile(self):
        root = self.page()
        tab = root.find("a", data_tab="store").find(cls="sub").text()
        meta = root.find(data_tab_panel="store").find(cls="meta").text()
        tile = root.find_all(cls="tile")[1].find(cls="m").text()
        self.assertEqual(tab, "D2, D4")
        self.assertIn("2 decisions · D2, D4", meta)
        self.assertEqual(tile, "2 decisions · D2, D4")
        src = fixture()
        next(d for d in src["decisions"] if d["id"] == "D1")["domain"] = "store"
        root = self.render(src)
        self.assertEqual(root.find("a", data_tab="store").find(cls="sub").text(), "D1–D2, D4")
        self.assertEqual(root.find_all(cls="tile")[1].find(cls="m").text(), "3 decisions · D1–D2, D4")
        src = fixture()
        for d in src["decisions"]:
            if d["id"] == "D4":
                d["domain"] = "ask"
        self.assertIn("1 decision · D2", self.render(src).find(data_tab_panel="store").find(cls="meta").text())

    def test_index_says_which_decisions_are_open_and_which_are_settled(self):
        rows = {r.find("a").text(): r for r in self.page().find(data_tab_panel="index").find_all("tr") if r.find("a")}
        self.assertIsNotNone(rows["D4"].find(cls="openmark"))
        self.assertEqual(rows["D4"].find(cls="openmark").text(), "Open")
        self.assertEqual(rows["D1"].find(cls="settledmark").text(), "Settled")
        self.assertEqual(rows["T1"].find_all("td")[2].text(), "")

    def test_card_footer_and_option_asks_stay_quiet(self):
        css = (HERE / "page" / "page.css").read_text()
        self.assertIn("li>.ask,.opt>.ask{opacity:0}", css)
        self.assertNotRegex(css, r"\.hidden-list\{[^}]*border-top")
        self.assertNotIn("Hidden:", self.card("D1").text())

    def test_a_code_block_has_one_border(self):
        css = (HERE / "page" / "page.css").read_text()
        self.assertRegex(css, r"\npre\{[^}]*border:1px solid var\(--line\)")
        self.assertRegex(css, r"\npre code\{[^}]*border:0")

    def test_change_times_fall_back_to_marked_utc_for_the_client_to_localise(self):
        self.cli_json("pick", self.dir, "D4", "b")
        stamp = self.page().find("details", cls="drawer").find("time")
        self.assertRegex(stamp.text(), r"^\d{4}-\d\d-\d\d \d\d:\d\d UTC$")
        self.assertRegex(stamp.attrs["datetime"], r"Z$")

    def test_type_sizes_are_rem_steps_from_the_tokens(self):
        css = (HERE / "page" / "page.css").read_text()
        steps = dict(re.findall(r"--fs-(xs|sm|md|base|lg|xl):([\d.]+rem)", css))
        self.assertEqual(len(steps), 6)
        sizes = re.findall(r"font-size:([^;}]+)", css)
        for value in sizes:
            self.assertTrue(re.fullmatch(r"var\(--fs-(xs|sm|md|base|lg|xl)\)|inherit|11px", value), value)
        self.assertEqual([v for v in sizes if v == "11px"], ["11px"], "only the diagram key text keeps a px size")
        self.assertIn("font:var(--fs-base)/1.5", css)
