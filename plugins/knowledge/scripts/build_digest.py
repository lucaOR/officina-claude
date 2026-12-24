#!/usr/bin/env python3
"""Generate _digest.md (slim one-line-per-rule index) from a scope's registries."""
from __future__ import annotations

import argparse
import os
import sys
from pathlib import Path

import lib
import paths

HEADER = ("<!-- GENERATED from .claude/knowledge/*.yaml by the knowledge plugin's "
          "build_digest.py — do not hand-edit. -->\n")


def rule_line(r: lib.Rule) -> str:
    marker = r.severity
    if r.override_policy == "binding":
        marker += ",binding"
    gist = " ".join((r.rule or r.title).split())
    if len(gist) > 90:
        gist = gist[:87] + "..."
    parts = [f"- [{marker}] {r.id} — {gist}"]
    if r.trigger:
        trig = " ".join(r.trigger.split())
        if len(trig) > 45:
            trig = trig[:42] + "..."
        parts.append(f"when: {trig}")
    if r.check:
        parts.append("check")
    return " · ".join(parts)


def render(rules: list, config: dict | None = None) -> str:
    """One line per rule, unless some rule is marked resident — then two tiers: resident
    rules keep their full line, the rest collapse to bare ids on an `also:` line, the
    epics topic is dropped, and the project's `digest_trailer` (config.yaml) is appended.

    The switch is the data rather than a caller flag so that validate.digest_drift can
    re-render any scope root without knowing which tier model that scope uses. A scope
    with no resident rule renders exactly as it did before this function was tiered."""
    tiered = any(r.resident for r in rules)
    by_topic: dict = {}
    for r in rules:
        if tiered and r.topic == "epics":
            continue
        by_topic.setdefault(r.topic, []).append(r)
    config = config if config is not None else lib.CONFIG_DEFAULTS
    out = [lib.in_kb_dir(HEADER, config["kb_dir"])]
    for topic in sorted(by_topic):
        group = sorted(by_topic[topic], key=lambda x: x.id)
        services = sorted({s for r in group for s in (r.applies_to.get("services") or [])})
        suffix = f"  ({', '.join(services)})" if services else ""
        out.append(f"\n## {topic}{suffix}")
        if not tiered:
            out.extend(rule_line(r) for r in group)
            continue
        out.extend(rule_line(r) for r in group if r.resident)
        collapsed = [r.id for r in group if not r.resident]
        if collapsed:
            out.append("- also: " + ", ".join(collapsed))
    text = "\n".join(out) + "\n"
    if not tiered:
        return text
    return text + "\n" + config["digest_trailer"]


def _owns(directory: Path, scope: Path) -> bool:
    """Whether `directory` is a project that configures `scope`: it has a config.yaml, or a
    pointer file naming a directory that `scope` has. A pointer above the scope that names
    something else belongs to another project."""
    if lib.config_path(directory).is_file():
        return True
    return ((directory / paths.POINTER_REL).is_file()
            and (scope / paths.kb_rel(directory)).is_dir())


def _config_root(scope: Path) -> Path:
    """Where the config for `scope` lives. The SessionStart hook and validate render every
    scope with the project's config, so the CLI must too.

    1. The project ($CLAUDE_PROJECT_DIR or the cwd) when the scope lies inside it and it owns
       the scope (_owns). Containment is lexical, because a service's `.claude` may be a symlink.
    2. Otherwise the nearest directory that owns it, walking up lexically from the scope
       itself. This covers a cwd outside the project, such as its parent directory, which
       would otherwise pass for the project and lend the scope its defaults.
    3. With no owner anywhere: the project when it contains the scope and the scope has a
       base where the project keeps its own, else the scope; the defaults apply."""
    project = paths.project_root()
    here = Path(os.path.abspath(scope))
    try:
        here.relative_to(os.path.abspath(project))
        inside = True
    except ValueError:
        inside = False
    if inside and _owns(project, here):
        return project
    for directory in (here, *here.parents):
        if _owns(directory, here):
            return directory
    return project if inside and (here / paths.kb_rel(project)).is_dir() else scope


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--root", default=None, help="project root (default: resolved from $CLAUDE_PROJECT_DIR or the cwd)")
    lib.add_lease_arg(ap)
    a = ap.parse_args()
    root = paths.project_root(a.root)
    config = lib.load_config(_config_root(root))
    if paths.skip_without_knowledge(root, "build_digest", config["kb_dir"]):
        return
    lib.touch_lease(root, a)
    rules = lib.load_all([root], config["kb_dir"])
    digest = root / config["kb_dir"] / "_digest.md"
    # UTF-8 and `\n` whatever the platform defaults: the SessionStart repair writes the same
    # rendered text as UTF-8 bytes, and the two writers must agree byte for byte.
    digest.write_text(render(rules, config), encoding="utf-8", newline="\n")
    print(f"wrote {digest} ({len(rules)} rules)")


if __name__ == "__main__":
    sys.exit(paths.cli(main))
