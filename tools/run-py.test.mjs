// The Python hooks run through hooks/run-py.cmd, a sh/cmd launcher, from a hooks.json command that
// is itself a sh/PowerShell polyglot. Claude Code runs a shell-form hook with sh on macOS and Linux,
// with Git Bash on Windows, and with PowerShell on a Windows machine without Git Bash. These tests
// pin the one command form every plugin uses and run it in each of those shells that this machine has.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CANONICAL = path.join(REPO, 'tools', 'run-py.cmd');
const pluginDirs = fs.readdirSync(path.join(REPO, 'plugins'))
  .map(name => path.join(REPO, 'plugins', name))
  .filter(dir => fs.existsSync(path.join(dir, 'hooks', 'hooks.json')));

// The command that runs `scriptAndArgs` (a path relative to the plugin root, then its arguments).
// sh reads `# <#` as an empty command substitution and execs the launcher, so nothing after it runs.
// PowerShell reads `# as a literal # and <# ... #> as a block comment, so it calls the launcher's
// cmd.exe half instead and exits with its code.
const runPy = scriptAndArgs => {
  const launcher = '"${CLAUDE_PLUGIN_ROOT}/hooks/run-py.cmd"';
  return `set x \`# <#\` ; exec sh ${launcher} ${scriptAndArgs} ; #> ; & ${launcher} ${scriptAndArgs}; exit $LASTEXITCODE`;
};

function hookEntries(dir) {
  const { hooks } = JSON.parse(fs.readFileSync(path.join(dir, 'hooks', 'hooks.json'), 'utf8'));
  return Object.values(hooks).flat().flatMap(group => group.hooks);
}

test('each plugin with a Python hook ships an exact copy of tools/run-py.cmd', () => {
  const canonical = fs.readFileSync(CANONICAL);
  const withPython = pluginDirs.filter(dir => hookEntries(dir).some(h => /\.py\b/.test(h.command)));
  assert.deepEqual(withPython.map(d => path.basename(d)).sort(),
    ['knowledge', 'planner-companion', 'session', 'token-hygiene']);
  for (const dir of pluginDirs) {
    const copy = path.join(dir, 'hooks', 'run-py.cmd');
    if (!withPython.includes(dir)) continue;
    assert.ok(fs.existsSync(copy), `${copy} is missing`);
    assert.ok(fs.readFileSync(copy).equals(canonical),
      `${path.relative(REPO, copy)} differs from tools/run-py.cmd: copy the canonical file over it`);
  }
});

test('run-py.cmd keeps LF line endings, which both of its halves need', () => {
  assert.ok(!fs.readFileSync(CANONICAL, 'utf8').includes('\r'));
  const attrs = fs.readFileSync(path.join(REPO, '.gitattributes'), 'utf8');
  assert.match(attrs, /^\* text=auto eol=lf$/m);
});

test('every Python hook command is the launcher polyglot and names a script that exists', () => {
  for (const dir of pluginDirs) {
    for (const hook of hookEntries(dir)) {
      assert.doesNotMatch(hook.command, /^python/, `${path.basename(dir)}: ${hook.command}`);
      const m = /run-py\.cmd" (\S+\.py)((?: [^;"]+?)?) ;/.exec(hook.command);
      if (!m) continue;
      assert.equal(hook.command, runPy(m[1] + m[2]), path.basename(dir));
      assert.ok(fs.existsSync(path.join(dir, m[1])), `${path.basename(dir)}/${m[1]}`);
    }
  }
});

// A throwaway plugin, under a folder name with a space and parentheses like many Windows user
// folders, holding the launcher and a script that echoes what it received.
function tempPlugin() {
  const root = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'run-py-')), 'My Plugin (x)');
  fs.mkdirSync(path.join(root, 'hooks'), { recursive: true });
  fs.copyFileSync(CANONICAL, path.join(root, 'hooks', 'run-py.cmd'));
  fs.writeFileSync(path.join(root, 'hooks', 'echo.py'), [
    'import json, os, sys',
    'data = json.loads(sys.stdin.read() or "{}")',
    'print(json.dumps({"got": data, "argv": sys.argv[1:], "utf8": os.environ.get("PYTHONUTF8")}, ensure_ascii=False))',
    'sys.exit(int(data.get("code", 0)))',
    '',
  ].join('\n'));
  return root;
}
const made = [];
test.after(() => { for (const d of made) fs.rmSync(path.dirname(d), { recursive: true, force: true }); });

// The shells Claude Code may run a hook with on this machine, each with the command as Claude Code
// hands it over: the placeholder replaced by the path (with forward slashes on Windows), or, in
// PowerShell, rewritten to the environment variable.
function shells(root) {
  const posixRoot = root.split(path.sep).join('/');
  const inline = cmd => cmd.replaceAll('${CLAUDE_PLUGIN_ROOT}', posixRoot);
  const list = [];
  if (process.platform !== 'win32') {
    list.push({ name: 'sh', file: 'sh', args: cmd => ['-c', inline(cmd)] });
  } else {
    const gitBash = [process.env.ProgramFiles, process.env['ProgramFiles(x86)']]
      .filter(Boolean).map(p => path.join(p, 'Git', 'bin', 'bash.exe')).find(p => fs.existsSync(p));
    if (gitBash) list.push({ name: 'Git Bash', file: gitBash, args: cmd => ['-c', inline(cmd)] });
    const ps = cmd => ['-NoProfile', '-NonInteractive', '-Command',
      cmd.replaceAll('${CLAUDE_PLUGIN_ROOT}', '${env:CLAUDE_PLUGIN_ROOT}')];
    list.push({ name: 'Windows PowerShell', file: 'powershell.exe', args: ps });
    if (spawnSync('pwsh', ['-v']).status === 0) list.push({ name: 'PowerShell 7', file: 'pwsh', args: ps });
  }
  return list;
}

test('the polyglot runs the script, passes stdin and arguments, and returns its exit code', t => {
  const root = tempPlugin();
  made.push(root);
  const cmd = runPy('hooks/echo.py first second');
  for (const shell of shells(root)) {
    for (const code of [0, 2]) {
      const input = { code, text: 'päss — ✓ 漢' };
      const r = spawnSync(shell.file, shell.args(cmd), {
        input: JSON.stringify(input),
        env: { ...process.env, CLAUDE_PLUGIN_ROOT: root },
        encoding: 'utf8',
      });
      assert.equal(r.error, undefined, `${shell.name}: ${r.error}`);
      assert.equal(r.status, code, `${shell.name} exit code; stderr: ${r.stderr}`);
      assert.deepEqual(JSON.parse(r.stdout), { got: input, argv: ['first', 'second'], utf8: '1' }, shell.name);
    }
    t.diagnostic(`ran under ${shell.name}`);
  }
});

// Skills and agents run a plugin's Python through the same launcher, as
// `sh "${CLAUDE_PLUGIN_ROOT}/hooks/run-py.cmd" <script> [args]`, because on Windows `python3` is often
// the Microsoft Store alias, which only prints an install hint.
test('skill and agent files run Python only through the launcher, naming scripts that exist', () => {
  const LAUNCHER = /sh "\$\{CLAUDE_PLUGIN_ROOT\}\/hooks\/run-py\.cmd" (\S+\.py)\b/g;
  const BARE = /\bpython3?\s+"?\$\{CLAUDE_(?:SKILL_DIR|PLUGIN_ROOT)\}/;
  let found = 0;
  for (const name of fs.readdirSync(path.join(REPO, 'plugins'))) {
    const dir = path.join(REPO, 'plugins', name);
    const docs = ['skills', 'agents'].map(sub => path.join(dir, sub)).filter(d => fs.existsSync(d))
      .flatMap(d => fs.readdirSync(d, { recursive: true }).map(f => path.join(d, f)))
      .filter(f => f.endsWith('.md') && !f.includes('node_modules'));
    for (const file of docs) {
      const text = fs.readFileSync(file, 'utf8');
      const rel = path.relative(REPO, file);
      assert.doesNotMatch(text, BARE, `${rel} runs Python without the launcher`);
      for (const [, script] of text.matchAll(LAUNCHER)) {
        found += 1;
        assert.ok(fs.existsSync(path.join(dir, 'hooks', 'run-py.cmd')), `${rel}: ${name} has no hooks/run-py.cmd`);
        assert.ok(fs.existsSync(path.join(dir, script)), `${rel}: ${script} does not exist in ${name}`);
      }
    }
  }
  assert.ok(found > 0, 'no launcher line found in any skill or agent');
});
