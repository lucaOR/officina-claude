// Adapted from superpowers (MIT), Copyright (c) 2025 Jesse Vincent
// The plan page's browser client. It binds to the markup lib/page.mjs renders and holds no plan
// state: every action is a same-origin JSON POST to /api/, and the WebSocket only pushes "reload".
// The page keeps view state (open tab, scroll, open threads) in sessionStorage across a reload.
(function () {
  'use strict';
  const CLIENT_MARKER = 'planning-page-client-v1';
  const VIEW_KEY = 'planning-view';
  const MIN_RECONNECT_MS = 500;
  const MAX_RECONNECT_MS = 30000;
  const PAUSED_AFTER_MS = 15000; // show the "paused" overlay after this long disconnected
  const HIGHLIGHT_MS = 1500;
  const LAST_KEY = 'planning-last-action';

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
  const esc = value => (window.CSS && CSS.escape ? CSS.escape(value) : String(value).replace(/["\\]/g, '\\$&'));

  function el(tag, props = {}, ...children) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(props)) {
      if (key === 'class') node.className = value;
      else if (key === 'text') node.textContent = value;
      else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
      else node.setAttribute(key, value);
    }
    for (const child of children.flat()) if (child) node.append(child);
    return node;
  }

  // ---- talking to the server ---------------------------------------------------------------

  /** POST a JSON body to /api/<name>; resolves to { status, ok, data } and never throws on HTTP errors. */
  async function api(name, body) {
    let response;
    try {
      response = await fetch('/api/' + name, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify(body || {}),
      });
    } catch (err) {
      return { status: 0, ok: false, data: { error: 'The plan server cannot be reached (' + err.message + ').' } };
    }
    let data = {};
    try { data = await response.json(); } catch { /* an error page without a JSON body */ }
    return { status: response.status, ok: response.ok, data };
  }

  // The plan.md header fields by the words the page uses for them. Only Claude can write them.
  const HEADER_WORDS = { goal: 'goal', architecture: 'architecture', techStack: 'tech stack' };
  const andList = words => (words.length < 2 ? words.join('') : words.slice(0, -1).join(', ') + ' and ' + words[words.length - 1]);

  function headerMissingText(fields) {
    const them = fields.length === 1 ? 'it' : 'them';
    return 'Claude hasn\'t written the ' + andList(fields.map(f => HEADER_WORDS[f] || f)) + ' yet. Ask Claude to add ' + them + '.';
  }

  /** The text to show for a failed response: 422 diagnostics, 409 conflict, or the server's error. */
  function describe(res) {
    const d = res.data || {};
    if (Array.isArray(d.diagnostics) && d.diagnostics.length) {
      const header = d.diagnostics.filter(x => x.code === 'header-missing').map(x => x.path);
      const rest = d.diagnostics.filter(x => x.code !== 'header-missing').map(x => (x.path ? x.path + ': ' : '') + x.message);
      return [...(header.length ? [headerMissingText(header)] : []), ...rest].join('\n');
    }
    if (d.error) return d.error;
    if (res.status === 409) return 'That conflicts with a later change.';
    if (res.status === 403) return 'The server refused the request. Reopen the page from the full URL your coding agent gave you.';
    return 'The request failed (HTTP ' + res.status + ').';
  }

  // ---- presets -------------------------------------------------------------------------------
  // The quick questions of the Ask popover, by what is being asked about. "Why this option?" only
  // fits a decision or one of its options.

  const PRESET_TEXT = {
    why: 'Why this option?', scale: 'What happens at scale?', data: 'Where does the data come from?', newbie: 'Explain it like I\'m new',
  };
  const PRESET_SETS = {
    decision: ['why', 'scale', 'data', 'newbie'], option: ['why', 'scale', 'data', 'newbie'],
    task: ['scale', 'data', 'newbie'], step: ['scale', 'data', 'newbie'], scenario: ['scale', 'data', 'newbie'], node: ['scale', 'data', 'newbie'],
  };

  function targetKind(target) {
    const code = /^([DTS])\d+$/.exec(String(target || ''));
    if (code) return { D: 'decision', T: 'task', S: 'scenario' }[code[1]];
    return String(target || '').split(':')[0];
  }

  const presetsFor = target => (PRESET_SETS[targetKind(target)] || ['newbie']).map(key => PRESET_TEXT[key]);

  /** The note after a preset is clicked: the preset alone in an empty note, else on a new line after what was typed. */
  const withPreset = (value, preset) => (value.trim() ? value.replace(/\s+$/, '') + '\n' + preset : preset);

  // ---- last action (survives the reload every write causes) ---------------------------------------

  let inflight = null; // the line for an action whose answer has not arrived: a reload in between still shows it
  let acting = null;   // where to put focus after the reload: selectors to try in order

  // One local-time format for the last-action line and the Changes entries (the server writes UTC).
  const clock = (date = new Date()) => date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const sameDay = (a, b) => a.toDateString() === b.toDateString();
  const when = date => (sameDay(date, new Date()) ? clock(date) : date.toLocaleDateString([], { month: 'short', day: 'numeric' }) + ' ' + clock(date));

  function localizeTimes() {
    for (const node of $$('time[datetime]')) {
      const date = new Date(node.getAttribute('datetime'));
      if (Number.isNaN(date.getTime())) continue;
      node.textContent = when(date);
      node.title = node.getAttribute('datetime');
    }
  }

  function showLast(last) {
    const box = $('[data-lastact]');
    if (!box) return;
    if (!last) { box.replaceChildren(); return; }
    box.replaceChildren(el('span', { class: 'lasttext', text: last.text + ' · ' + last.at }),
      el('button', { type: 'button', text: 'Dismiss', onclick: () => {
        clearLast();
        $('details.drawer > summary')?.focus(); // the button is about to go: keep focus on the page
        box.replaceChildren();
      } }));
  }

  /** At load: put the stored line in place at once (so the reload moves nothing). A line that is still
   *  fresh, because the action just finished, is said once through the polite region; later reloads stay silent. */
  function restoreLast(announceDelay = 250) {
    const last = loadLast();
    showLast(last);
    if (!last?.fresh) return;
    saveLast({ ...last, fresh: false });
    setTimeout(() => { const live = $('[data-announce]'); if (live) live.textContent = last.text; }, announceDelay);
  }

  function clearLast() {
    try { sessionStorage.removeItem(LAST_KEY); } catch { /* storage unavailable */ }
  }

  function saveLast(last) {
    try { sessionStorage.setItem(LAST_KEY, JSON.stringify(last)); } catch { /* storage unavailable */ }
    return last;
  }

  const storeLast = text => saveLast({ text, at: clock(), fresh: true });

  function loadLast() {
    try { return JSON.parse(sessionStorage.getItem(LAST_KEY) || 'null'); } catch { return null; }
  }

  /** Say what the user just did. Shown at once; the reload every write causes announces it once (see restoreLast). */
  const announce = text => { inflight = null; showLast(storeLast(text)); };

  // The first Ask, thread button or change row inside a card is what the user acted on.
  const cardOf = node => node.closest('article[id],.mini[id]')?.id || '';

  function actorOf(node) {
    const tries = [];
    const sel = (...attrs) => attrs.map(([name, value]) => `[${name}="${esc(value)}"]`).join('');
    const pick = node.closest('button.pickbtn');
    const thread = node.closest('[data-thread]');
    const change = node.closest('[data-change]');
    const ask = node.closest('button.ask');
    const host = ask ? askHostOf(ask) : null;
    if (pick) tries.push('button.pickbtn' + sel(['data-pick', pick.dataset.pick], ['data-option', pick.dataset.option]));
    else if (ask && host) tries.push(ask.dataset.askFor ? `button.ask${sel(['data-ask-for', ask.dataset.askFor])}` : `${sel(['data-ask-target', host.dataset.askTarget])} button.ask`);
    else if (thread) tries.push(sel(['data-thread', thread.dataset.thread]) + ` button[data-action="${node.dataset.action}"]`, sel(['data-thread', thread.dataset.thread]));
    else if (change) tries.push(sel(['data-change', change.dataset.change]) + ' button[data-action="undo"]', 'details.drawer > summary');
    else if (node.dataset.action === 'update-real') tries.push('button[data-action="update-real"]');
    const card = cardOf(node);
    if (card) tries.push('#' + esc(card));
    return tries.length ? { tries } : null;
  }

  function restoreFocus(actor) {
    for (const selector of (actor && actor.tries) || []) {
      let found = null;
      try { found = $(selector); } catch { /* a stale selector */ }
      if (found && !found.disabled && !found.closest('[hidden]')) { found.focus({ preventScroll: true }); if (document.activeElement === found) return true; }
    }
    return false;
  }

  // ---- toast ---------------------------------------------------------------------------------

  let toastBox = null;
  function toast(message, kind = 'info') {
    if (!toastBox) {
      toastBox = el('div', { class: 'pl-toasts' });
      document.body.append(toastBox);
    }
    const item = el('div', { class: 'pl-toast ' + kind, role: kind === 'error' ? 'alert' : 'status' }, el('span', { text: message }),
      el('button', { type: 'button', text: 'Close', onclick: () => item.remove() }));
    toastBox.append(item);
    if (kind !== 'error') setTimeout(() => item.remove(), 5000);
  }

  // ---- dialog --------------------------------------------------------------------------------

  /** A modal with a title, paragraphs (text or a <p>), an optional list and buttons; resolves to the clicked value (null on Escape). */
  function askDialog({ title, paragraphs = [], items = [], footer = '', buttons }) {
    return new Promise(resolve => {
      const dlg = el('dialog', { class: 'pl-dialog' });
      const done = value => { dlg.close(); dlg.remove(); resolve(value); };
      dlg.setAttribute('aria-labelledby', 'pl-dialog-title');
      dlg.append(el('h3', { id: 'pl-dialog-title', text: title }), ...paragraphs.map(p => (typeof p === 'string' ? el('p', { text: p }) : p)));
      if (items.length) dlg.append(el('ul', {}, items.map(text => el('li', { text }))));
      if (footer) dlg.append(el('p', { text: footer }));
      dlg.append(el('div', { class: 'pl-actions' }, buttons.map(b => el('button', {
        type: 'button', class: b.primary ? 'primary' : '', text: b.label, onclick: () => done(b.value),
      }))));
      dlg.addEventListener('cancel', event => { event.preventDefault(); done(null); });
      document.body.append(dlg);
      dlg.showModal();
    });
  }

  // ---- tabs, jumps ---------------------------------------------------------------------------

  const panels = () => $$('[data-tab-panel]');
  let currentTab = 'overview';

  function showTab(id) {
    if (!panels().some(p => p.dataset.tabPanel === id)) return false;
    currentTab = id;
    for (const p of panels()) p.hidden = p.dataset.tabPanel !== id;
    for (const a of $$('a[data-tab]')) {
      a.classList.toggle('on', a.dataset.tab === id);
      if (a.dataset.tab === id) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    }
    const nav = $('nav.tabs');
    const current = $(`a[data-tab="${esc(id)}"]`);
    if (nav && current && nav.scrollWidth > nav.clientWidth) { // a phone: the tab bar scrolls, keep the open tab in view
      nav.scrollLeft += current.getBoundingClientRect().left - nav.getBoundingClientRect().left - (nav.clientWidth - current.offsetWidth) / 2;
    }
    return true;
  }

  /** The id a hash names; a malformed escape such as "#%E0" names nothing instead of throwing. */
  function hashId(hash) {
    try { return decodeURIComponent(String(hash || '').replace(/^#/, '')); } catch { return ''; }
  }

  /** A tab or code link adds a history entry (the hash), so Back returns to the previous tab or card. */
  function pushHash(id) {
    if (hashId(location.hash) === id) return;
    try { history.pushState(null, '', '#' + encodeURIComponent(id)); } catch { /* sandboxed: no history entry */ }
  }

  function highlight(target) {
    target.classList.add('hl');
    setTimeout(() => target.classList.remove('hl'), HIGHLIGHT_MS);
  }

  /** Jump to the element with this id: switch to its tab, open what hides it, scroll, highlight for 1.5 s. */
  function jump(id) {
    const target = document.getElementById(id);
    if (!target) return false;
    const panel = target.closest('[data-tab-panel]');
    if (panel) showTab(panel.dataset.tabPanel);
    for (let d = target.closest('details'); d; d = d.parentElement?.closest('details')) d.open = true;
    target.scrollIntoView({ block: 'center' });
    if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1');
    target.focus({ preventScroll: true });
    highlight(target);
    return true;
  }

  function route(hash) {
    const id = hashId(hash);
    if (!id) return false;
    if (showTab(id)) { window.scrollTo(0, 0); return true; }
    return jump(id);
  }

  // ---- diagram <-> card linking --------------------------------------------------------------
  // A diagram node, a card that names nodes in `data-nodes`, and a term in the text are linked:
  // hovering one lights its partners.

  // Marks the nodes named in `ids` with `.hl`; while any is marked, the diagram is `.focusing`,
  // which fades its other nodes. An empty list clears both.
  function spotlight(figure, ids = []) {
    const host = $('.pl-diagram', figure);
    if (!host) return;
    const nodes = $$('[data-node-id]', host);
    for (const node of nodes) node.classList.toggle('hl', ids.includes(node.dataset.nodeId));
    host.classList.toggle('focusing', nodes.some(node => node.classList.contains('hl')));
  }

  // The diagram renderer draws plain SVG. Here each node becomes a button that asks about it and each
  // phase label of the flow becomes a link to the tab that decides it; the svg stops being an img so
  // its children are exposed to assistive technology.
  function prepareDiagrams() {
    for (const svg of $$('.pl-diagram svg')) {
      if (svg.getAttribute('role') === 'img') svg.setAttribute('role', 'group');
      for (const node of $$('[data-node-id]', svg)) {
        node.setAttribute('tabindex', '0');
        node.setAttribute('role', 'button');
        node.setAttribute('aria-label', 'Ask about ' + nodeLabel(node));
      }
      for (const segment of $$('[data-segment-id]', svg)) {
        const name = segment.textContent.trim();
        segment.setAttribute('tabindex', '0');
        segment.setAttribute('role', 'link');
        segment.setAttribute('aria-label', 'Open the decisions for ' + name);
      }
    }
  }

  const figuresIn = panel => $$('figure[data-diagram]', panel || document);
  const cardsFor = (panel, nodeId) => $$('[data-nodes]', panel).filter(c => c.dataset.nodes.split(/\s+/).includes(nodeId));

  let lit = null;
  function clearLit() {
    if (!lit) return;
    for (const figure of figuresIn()) spotlight(figure, []);
    for (const card of $$('.lit')) card.classList.remove('lit');
    for (const term of $$('.term-lit')) term.classList.remove('term-lit');
    lit = null;
  }

  function lightFrom(source) {
    const panel = source.closest('[data-tab-panel]');
    if (source.matches('[data-node-id]')) {
      const id = source.dataset.nodeId;
      for (const card of cardsFor(panel, id)) card.classList.add('lit');
      for (const term of $$('.term', panel)) term.classList.toggle('term-lit', term.dataset.node === id && term.dataset.diagram === source.closest('figure')?.dataset.diagram);
      return;
    }
    const nodes = source.matches('.term') ? [source.dataset.node] : (source.dataset.nodes || '').split(/\s+/).filter(Boolean);
    for (const figure of figuresIn(panel)) {
      if (!source.matches('.term') || figure.dataset.diagram === source.dataset.diagram) spotlight(figure, nodes);
    }
  }

  function onHover(event) {
    const source = event.target.closest?.('[data-node-id],[data-nodes],.term');
    if (source === lit) return;
    clearLit();
    if (!source) return;
    lit = source;
    lightFrom(source);
  }

  // A node label of three characters or more that also appears in a panel's text becomes a hover
  // link to that node (a `.term`), at its first whole-word occurrence in the panel. The match is
  // case-sensitive, so a label written as a name ("Redis") is linked while the ordinary word it
  // may also be ("save", "table") is left alone. A sequence's messages are nodes too, but their
  // labels are phrases rather than names, so they stay out.
  const NO_TERMS_IN = 'figure,pre,code,a,button,svg,script,style,.term,.thread,.tag,.did,summary,thead,textarea,h1,h2,h3,h4,h5,h6,.ctitle';
  const WORD_CHAR = /[\p{L}\p{N}_]/u;

  function termsOf(panel) {
    const terms = new Map();
    for (const figure of figuresIn(panel)) {
      for (const node of $$('[data-node-id][data-node-label]:not(.dg-message)', figure)) {
        const label = node.dataset.nodeLabel.trim();
        const key = label;
        if (label.length >= 3 && !terms.has(key)) terms.set(key, { diagram: figure.dataset.diagram, node: node.dataset.nodeId });
      }
    }
    return terms;
  }

  function textNodesOf(panel) {
    const walker = document.createTreeWalker(panel, NodeFilter.SHOW_TEXT, {
      acceptNode: text => (text.parentElement.closest(NO_TERMS_IN) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
    });
    const found = [];
    for (let text = walker.nextNode(); text; text = walker.nextNode()) found.push(text);
    return found;
  }

  const termPattern = labels => new RegExp([...labels].sort((a, b) => b.length - a.length).map(t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'gu');

  // A label at the start of a sentence is capitalised by grammar, not because it names the node, so a
  // match there stays plain: the start of a text block, or right after ". ", "! " or "? ".
  const atSentenceStart = (before, hasPrevious) => (!hasPrevious && /^\s*$/.test(before)) || /[.!?]\s+$/.test(before);

  /** The matches of `pattern` in one text node's value that may become links. */
  function termMatches(value, pattern, hasPrevious = false) {
    const found = [];
    for (const match of value.matchAll(pattern)) {
      const end = match.index + match[0].length;
      const wholeWord = !WORD_CHAR.test(value[match.index - 1] || '') && !WORD_CHAR.test(value[end] || '');
      if (wholeWord && !atSentenceStart(value.slice(0, match.index), hasPrevious)) found.push(match);
    }
    return found;
  }

  function linkTerms() {
    for (const panel of panels()) {
      const terms = termsOf(panel);
      if (!terms.size) continue;
      const pattern = termPattern(terms.keys());
      const linked = new Set();
      for (const text of textNodesOf(panel)) {
        const value = text.nodeValue;
        const pieces = [];
        let from = 0;
        for (const match of termMatches(value, pattern, Boolean(text.previousSibling))) {
          const key = match[0];
          const end = match.index + match[0].length;
          if (linked.has(key)) continue;
          linked.add(key);
          const { diagram, node } = terms.get(key);
          pieces.push(value.slice(from, match.index), el('span', { class: 'term', 'data-diagram': diagram, 'data-node': node, text: match[0] }));
          from = end;
        }
        if (pieces.length) text.replaceWith(...[...pieces, value.slice(from)].filter(piece => piece !== ''));
      }
    }
  }

  // ---- the Ask popover -----------------------------------------------------------------------

  let pop = null;
  let reloadDeferred = false;

  // A popover holding typed text survives reloads, outside clicks and other Ask clicks; only Cancel,
  // Escape and Send close it.
  const popoverHasText = () => Boolean(pop && $('textarea', pop.root)?.value.trim());

  // Cancel, Escape and Send give focus back to the Ask button that opened the popover; an outside click
  // or a replaced popover leaves focus where the user put it.
  function closePopover(restore = false) {
    if (!pop) return;
    const { root, anchor } = pop;
    root.remove();
    pop = null;
    if (restore && anchor.isConnected) anchor.focus({ preventScroll: true });
    if (reloadDeferred) reloadPage();
  }

  /** Keep Tab inside the popover while it is open. */
  function trapTab(event, root) {
    if (event.key !== 'Tab') return;
    const items = $$('button:not(:disabled),textarea', root);
    if (!items.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    else if (!root.contains(document.activeElement)) { event.preventDefault(); first.focus(); }
  }

  /** The element a target code belongs to: the figure for node:<diagram>.<node>, else its data-ask-target. */
  function askElement(target) {
    const node = /^node:([^.]+)\./.exec(target);
    if (node) return $(`figure[data-diagram="${esc(node[1])}"]`);
    return $(`[data-ask-target="${esc(target)}"]`);
  }

  /** Mark an element as waiting for Claude until the next reload (the server renders it after one). */
  function markWaiting(target, threadEl) {
    const host = threadEl || askElement(target);
    if (!host) return;
    host.setAttribute('data-pending', '');
    if (host.tagName === 'DETAILS') host.open = true;
    const scope = threadEl || (() => {
      let notes = $(':scope > .notes', host);
      if (!notes) { notes = el('div', { class: 'notes' }); host.append(notes); }
      return notes;
    })();
    if ($('.wait', scope)) return;
    const wait = el('div', { class: 'wait', text: 'Waiting for Claude.' });
    const actions = $(':scope > .tactions', scope);
    if (actions) scope.insertBefore(wait, actions); else scope.append(wait);
  }

  function openPopover(anchor, target, label) {
    if (popoverHasText()) { $('textarea', pop.root).focus(); return; } // keep the half-written question
    closePopover();
    let kind = 'comment';
    const text = el('textarea', { rows: '4', 'aria-label': 'Your note', placeholder: 'Write a comment or describe the change you want' });
    const status = el('div', { class: 'pl-status', role: 'alert' });
    const send = el('button', { type: 'button', class: 'primary', text: 'Send', disabled: '' });
    const toggles = ['comment', 'change'].map(k => el('button', {
      type: 'button', 'aria-pressed': String(k === kind), 'data-kind': k, text: k === 'comment' ? 'Comment' : 'Change request',
      onclick: () => { kind = k; toggles.forEach(b => b.setAttribute('aria-pressed', String(b.dataset.kind === kind))); },
    }));
    const presets = presetsFor(target).map(p => el('button', { type: 'button', class: 'preset', text: p, onclick: () => { text.value = withPreset(text.value, p); sync(); text.focus(); } }));
    const sync = () => { if (text.value.trim()) send.removeAttribute('disabled'); else send.setAttribute('disabled', ''); };
    text.addEventListener('input', sync);

    async function submit() {
      if (!text.value.trim()) return;
      send.setAttribute('disabled', '');
      status.textContent = '';
      const res = await api('ask', { kind, target, text: text.value.trim() });
      if (!res.ok) { status.textContent = describe(res); sync(); return; }
      markWaiting(target);
      announce((kind === 'change' ? 'Change request sent on ' : 'Comment sent on ') + label + ' · Claude will reply on the page');
      closePopover(true);
    }
    send.addEventListener('click', submit);
    text.addEventListener('keydown', event => { if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) { event.preventDefault(); submit(); } });

    const root = el('div', { class: 'pl-pop', role: 'dialog', 'aria-label': 'Ask about ' + label },
      el('div', { class: 'pl-pop-head', text: label }),
      el('div', { class: 'pl-toggle' }, toggles),
      el('p', { class: 'pl-hint', text: 'Comment: Claude replies here. Change request: Claude edits the plan, and you can undo it.' }),
      el('div', { class: 'pl-presets' }, presets), text, status,
      el('div', { class: 'pl-actions' }, el('button', { type: 'button', text: 'Cancel', onclick: () => closePopover(true) }), send));
    root.addEventListener('keydown', event => trapTab(event, root));
    document.body.append(root);
    const box = anchor.getBoundingClientRect();
    const left = Math.max(8, Math.min(window.scrollX + box.left, window.scrollX + document.documentElement.clientWidth - root.offsetWidth - 8));
    root.style.left = left + 'px';
    root.style.top = (window.scrollY + box.bottom + 6) + 'px';
    pop = { root, anchor };
    acting = actorOf(anchor);
    text.focus();
  }

  /** The element an Ask button asks about: its enclosing host, or for a step's row the details named by data-ask-for. */
  function askHostOf(button) {
    return button.dataset.askFor ? $(`[data-ask-target="${esc(button.dataset.askFor)}"]`) : button.closest('[data-ask-target]');
  }

  function nodeLabel(node) { return node.dataset.nodeLabel || node.dataset.nodeId; }

  function askAboutNode(node) {
    const figure = node.closest('figure[data-diagram]');
    if (!figure) return;
    openPopover(node, `node:${figure.dataset.diagram}.${node.dataset.nodeId}`, nodeLabel(node));
  }

  // ---- actions -------------------------------------------------------------------------------

  async function withBusy(button, work) {
    button.disabled = true;
    try { await work(); } finally { button.disabled = false; }
  }

  // A card's Pick buttons stay disabled once one is clicked, so a second click cannot send a second pick;
  // the reload ends it, an error re-enables them.
  async function doPick(button) {
    const target = button.dataset.pick;
    const picks = $$('button.pickbtn', button.closest('article') || document).filter(b => b.dataset.pick === target);
    for (const b of picks) b.disabled = true;
    inflight = 'Picked ' + (button.dataset.optionLabel || button.dataset.option) + ' for ' + target + ' · sent to Claude';
    const res = await api('pick', { target, option: button.dataset.option });
    if (!res.ok) { inflight = null; for (const b of picks) b.disabled = false; toast(describe(res), 'error'); return; }
    markWaiting(target);
    announce(inflight || 'Picked ' + target);
  }

  async function doResolve(button) {
    const row = button.closest('[data-thread]');
    const where = row.closest('[data-ask-label]')?.dataset.askLabel;
    const text = 'Resolved the thread' + (where ? ' on ' + where : '');
    inflight = text;
    const res = await api('resolve', { thread: row.dataset.thread });
    if (!res.ok) { inflight = null; toast(describe(res), 'error'); return; }
    announce(text);
  }

  async function doToChange(button) {
    const thread = button.closest('[data-thread]');
    const where = thread.closest('[data-ask-label]')?.dataset.askLabel;
    const text = 'Sent as a change request' + (where ? ' on ' + where : '') + ' · Claude will edit the plan';
    inflight = text;
    const res = await api('to-change', { thread: thread.dataset.thread });
    if (!res.ok) { inflight = null; toast(describe(res), 'error'); return; }
    markWaiting(null, thread);
    announce(text);
  }

  async function doUndo(button) {
    const row = button.closest('[data-change]');
    const change = row.dataset.change;
    const summary = row.querySelector('b')?.textContent.trim();
    const subject = summary ? '"' + summary + '"' : 'this change';
    // A dry run first: a plain undo gets a one-line confirm, a conflicting one the dialog below.
    const said = 'Undid ' + subject + ' · the elements are back as they were';
    let res = await api('undo', { change, dryRun: true });
    if (res.ok) {
      const go = await askDialog({
        title: 'Undo ' + subject + '?',
        paragraphs: ['Its elements go back to how they were before it, and later edits to them are lost too.'],
        buttons: [{ label: 'Cancel', value: false }, { label: 'Undo', value: true, primary: true }],
      });
      if (!go) return;
      inflight = said;
      res = await api('undo', { change });
    }
    if (res.status === 409 && Array.isArray(res.data.conflict)) {
      const later = res.data.conflict;
      const choice = await askDialog({
        title: 'Undo ' + subject + ' and later changes?',
        paragraphs: [
          'These later changes touch the same elements as ' + subject + ', so undoing it means undoing them too:',
        ],
        items: later.map(c => c.summary),
        footer: 'Undo puts those elements back as they were before ' + subject + '. Edits made to them after that change are lost too.',
        buttons: [{ label: 'Cancel', value: false }, { label: 'Undo both', value: true, primary: true }],
      });
      if (!choice) return;
      inflight = said;
      res = await api('undo', { change, withLater: true });
    }
    if (!res.ok) { inflight = null; toast(describe(res), 'error'); return; }
    announce(said);
  }

  const words = value => String(value || '').split(/\s+/).filter(Boolean);

  // The page renders what blocks the real plan on the button: a missing header stops it before the
  // confirm, and open decisions are listed in the confirm, because plan.md records them as open.
  async function doUpdateReal(button) {
    const label = button.textContent.trim();
    const missing = words(button.dataset.missing);
    if (missing.length) {
      await askDialog({
        title: 'The real plan needs its header first',
        paragraphs: [headerMissingText(missing), 'plan.md starts with the goal, architecture and tech stack, so it cannot be written without them.'],
        buttons: [{ label: 'Close', value: false, primary: true }],
      });
      return;
    }
    const file = button.dataset.planFile || 'plan.md';
    const open = words(button.dataset.open);
    const titled = code => {
      const title = document.getElementById(code)?.querySelector('.ctitle')?.textContent.trim();
      return title ? code + ' ' + title : code;
    };
    const paragraphs = [el('p', {}, 'This writes ', el('code', { text: file }), ' from the plan as it stands now and empties the list of changes.')];
    if (open.length) {
      paragraphs.push(open.length === 1
        ? 'This decision is still open. plan.md lists it as open, with Claude\'s suggestion:'
        : 'These ' + open.length + ' decisions are still open. plan.md lists them as open, with Claude\'s suggestions:');
    }
    const choice = await askDialog({
      title: label + '?',
      paragraphs,
      items: open.map(titled),
      footer: 'You can update the real plan again at any time.',
      buttons: [{ label: 'Cancel', value: false }, { label, value: true, primary: true }],
    });
    if (!choice) return;
    inflight = 'Saved the real plan to ' + file;
    const res = await api('update-real', {});
    if (!res.ok) { inflight = null; toast(describe(res), 'error'); return; }
    announce('Saved the real plan to ' + file);
  }

  function flowTabFor(segment) {
    const figure = segment.closest('figure[data-diagram="flow"]');
    if (!figure) return null;
    const index = Number(segment.dataset.segmentId);
    const links = $$('.phases .phase-link', figure.closest('[data-tab-panel]') || document);
    return links[index]?.dataset.tabLink || null;
  }

  function openSegment(segment) {
    const tab = flowTabFor(segment);
    if (!tab) return;
    pushHash(tab);
    showTab(tab);
    window.scrollTo(0, 0);
  }

  function onClick(event) {
    const t = event.target;
    if (!(t instanceof Element)) return;
    if (pop && !pop.root.contains(t) && !t.closest('button.ask,[data-node-id]') && !popoverHasText()) closePopover();

    const tabLinkEl = t.closest('a[data-tab-link]');
    if (tabLinkEl) { event.preventDefault(); pushHash(tabLinkEl.dataset.tabLink); showTab(tabLinkEl.dataset.tabLink); window.scrollTo(0, 0); return; }
    const tabEl = t.closest('a[data-tab]');
    if (tabEl) { event.preventDefault(); pushHash(tabEl.dataset.tab); showTab(tabEl.dataset.tab); return; }
    const codeEl = t.closest('a[data-code]');
    if (codeEl) { event.preventDefault(); pushHash(codeEl.dataset.code); jump(codeEl.dataset.code); return; }

    const ask = t.closest('button.ask');
    if (ask) {
      const host = askHostOf(ask);
      if (host) openPopover(ask, host.dataset.askTarget, host.dataset.askLabel || host.dataset.askTarget);
      return;
    }
    const button = t.closest('button[data-action],button.pickbtn');
    if (button) {
      const action = button.dataset.action;
      const work = button.matches('.pickbtn') ? doPick : { resolve: doResolve, 'to-change': doToChange, undo: doUndo, 'update-real': doUpdateReal }[action];
      if (work) {
        acting = actorOf(button);
        if (button.matches('.pickbtn')) work(button); else withBusy(button, () => work(button));
      }
      return;
    }
    const segment = t.closest('[data-segment-id]');
    if (segment) { openSegment(segment); return; }
    const node = t.closest('[data-node-id]');
    if (node) { askAboutNode(node); return; }
    const tile = t.closest('.tile');
    if (tile && !t.closest('a,button')) $('a[data-tab-link]', tile)?.click();
  }

  function onKeydown(event) {
    if (event.key === 'Escape' && pop) { closePopover(true); return; }
    if (event.key !== 'Enter' && event.key !== ' ') return;
    const segment = event.target.closest?.('[data-segment-id]');
    if (segment) { event.preventDefault(); openSegment(segment); return; }
    const node = event.target.closest?.('[data-node-id]');
    if (!node) return;
    event.preventDefault();
    askAboutNode(node);
  }

  // ---- view state across a reload ------------------------------------------------------------

  // A stable key for a disclosure that is not a thread or a step: the card or tab it sits in, its kind and
  // its summary with digits blanked (a count changes when content does). Not a DOM index.
  function detailsKey(details) {
    const scope = cardOf(details) || details.closest('[data-tab-panel]')?.dataset.tabPanel || '';
    const summary = details.querySelector(':scope > summary')?.cloneNode(true);
    summary?.querySelectorAll('.badge').forEach(badge => badge.remove());
    const label = (summary?.textContent || '').replace(/\d+/g, '#').replace(/\s+/g, ' ').trim();
    return scope + '|' + details.className + '|' + label;
  }

  const OTHER_DETAILS = 'details:not([data-thread]):not(.step):not(.steps)';

  function saveView() {
    if (inflight) storeLast(inflight);
    try {
      sessionStorage.setItem(VIEW_KEY, JSON.stringify({
        tab: currentTab,
        scroll: window.scrollY,
        threads: $$('details[data-thread][open]').map(d => d.dataset.thread),
        stepLists: $$('details.steps[open]').map(d => d.closest('article[id]')?.id).filter(Boolean),
        steps: $$('details.step[open]').map(d => d.dataset.askTarget),
        open: $$(OTHER_DETAILS + '[open]').map(detailsKey),
        actor: acting,
      }));
    } catch { /* storage unavailable: the page just opens on the Overview */ }
  }

  function restoreView() {
    let view = null;
    try { view = JSON.parse(sessionStorage.getItem(VIEW_KEY) || 'null'); } catch { /* ignore */ }
    if (!view) return false;
    if (view.tab) showTab(view.tab);
    for (const id of view.threads || []) {
      const thread = $(`details[data-thread="${esc(id)}"]`);
      if (thread) thread.open = true;
    }
    for (const id of view.stepLists || []) {
      const list = $(`article#${esc(id)} > details.steps`);
      if (list) list.open = true;
    }
    for (const target of view.steps || []) {
      const step = $(`details.step[data-ask-target="${esc(target)}"]`);
      if (step) step.open = true;
    }
    const opened = new Set(view.open || []);
    if (opened.size) for (const d of $$(OTHER_DETAILS)) if (opened.has(detailsKey(d))) d.open = true;
    requestAnimationFrame(() => {
      if (typeof view.scroll === 'number') window.scrollTo(0, view.scroll);
      restoreFocus(view.actor);
    });
    return true;
  }

  function reloadPage() {
    saveView();
    window.location.reload();
  }

  // ---- live connection (reconnect backoff and paused overlay) ----

  let ws = null;
  let reconnectDelay = MIN_RECONNECT_MS;
  let reconnectTimer = null;
  let disconnectedSince = null;
  let paused = null;

  function showPaused() {
    if (paused) return;
    const folder = document.body.dataset.planDir || '<plan-folder>';
    paused = el('div', { class: 'pl-paused', role: 'alertdialog', 'aria-modal': 'true', 'aria-labelledby': 'pl-paused-title', tabindex: '-1' }, el('div', {},
      el('h2', { id: 'pl-paused-title', text: 'Plan page paused' }),
      el('p', { text: 'The plan server has stopped. Ask your coding agent to start it again, and this page will reconnect on its own.' }),
      el('p', { class: 'reopen' }, 'To reopen the plan yourself, run ', el('code', { text: '/planner-companion:plan reopen ' + folder }), '.')));
    document.body.append(paused);
    for (const part of $$('main,.top')) part.inert = true;
    paused.focus();
  }

  function connect() {
    if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
    ws = new WebSocket('ws' + (location.protocol === 'https:' ? 's' : '') + '://' + location.host + '/ws');

    ws.onopen = () => {
      const recovered = Boolean(paused);
      disconnectedSince = null;
      reconnectDelay = MIN_RECONNECT_MS;
      if (paused) { paused.remove(); paused = null; for (const part of $$('main,.top')) part.inert = false; }
      if (recovered) reloadPage(); // the server came back: the page may be stale
    };

    ws.onmessage = msg => {
      let data;
      try { data = JSON.parse(msg.data); } catch { return; }
      if (data.type !== 'reload') return;
      if (popoverHasText()) { reloadDeferred = true; return; } // keep an unsent note
      reloadPage();
    };

    ws.onclose = () => {
      ws = null;
      if (disconnectedSince === null) disconnectedSince = Date.now();
      if (Date.now() - disconnectedSince >= PAUSED_AFTER_MS) showPaused();
      reconnectTimer = setTimeout(connect, reconnectDelay);
      reconnectDelay = Math.min(reconnectDelay * 2, MAX_RECONNECT_MS);
    };

    // Let onclose own reconnection so it is not scheduled twice.
    ws.onerror = () => { try { ws.close(); } catch { /* already closed */ } };
  }

  // ---- start ---------------------------------------------------------------------------------

  function start() {
    try { history.scrollRestoration = 'manual'; } catch { /* not supported */ }
    document.addEventListener('click', onClick);
    document.addEventListener('keydown', onKeydown);
    document.addEventListener('mouseover', onHover);
    document.documentElement.addEventListener('mouseleave', clearLit);
    document.addEventListener('focusin', onHover);
    window.addEventListener('hashchange', () => { if (!route(location.hash)) { showTab('overview'); window.scrollTo(0, 0); } });
    window.addEventListener('pagehide', saveView);
    prepareDiagrams();
    linkTerms();
    localizeTimes();
    restoreLast(); // before restoreView, so the line is already in the layout when the scroll position is set
    // A reload (every write causes one) restores the saved view; a fresh visit with a hash opens that tab or card.
    const reloaded = performance.getEntriesByType?.('navigation')[0]?.type === 'reload';
    if (!(reloaded && restoreView()) && !route(location.hash)) restoreView();
    connect();
  }

  start();
  window.__planningClient = CLIENT_MARKER;
})();
