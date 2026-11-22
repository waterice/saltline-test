#!/usr/bin/env python3
"""Rebuild the offline single-file fork from the pinned Saltline source and the Blender mesh."""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess

ROOT = Path(__file__).resolve().parents[1]
UPSTREAM = "d8107837b3c834d7df3267be1824023cddfea895"
UPSTREAM_SHA256 = "9e55b5200b088adaf8e1152da04efc0d3b25e236e6baf2dee96f81e23e084966"


def replace_once(source, before, after):
    matches = source.count(before)
    if matches != 1:
        raise ValueError(f"Expected one match for {before[:70]!r}; got {matches}")
    return source.replace(before, after, 1)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--upstream", type=Path, help="Path to the pinned upstream index.html")
    parser.add_argument("--mesh", type=Path, default=ROOT / "model" / "gull-mesh.json")
    parser.add_argument("--output", type=Path, default=ROOT / "index.html")
    args = parser.parse_args()
    raw = args.upstream.read_bytes() if args.upstream else subprocess.check_output(
        ["git", "show", f"{UPSTREAM}:index.html"], cwd=ROOT
    )
    if hashlib.sha256(raw).hexdigest() != UPSTREAM_SHA256:
        raise SystemExit("Unexpected upstream index.html; check the pinned commit.")
    source = raw.decode("utf-8")
    mesh = json.dumps(json.loads(args.mesh.read_text()), separators=(",", ":"))
    trial = replace_once((ROOT / "src" / "gull-trial.js").read_text(), "__GULL_MESH__", mesh)

    source = replace_once(source, "<title>几猫3A大作</title>", """<title>橙翼 · 港区试飞 | Saltline</title>
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='7' fill='%23192b39'/%3E%3Cpath d='m2 8 10 5 4 5 4-5 10-5-8 12-6 4-6-4z' fill='%23ff8d33'/%3E%3C/svg%3E">""")
    source = replace_once(source, '<div class="boot-mark">几猫</div>', '<div class="boot-mark">橙翼</div>')
    source = replace_once(source, 'id="boot-msg">正在载入几猫港区', 'id="boot-msg">正在载入港区试飞场')
    source = replace_once(source, 'data-s="title" aria-label="几猫"', 'data-s="title" aria-label="橙翼 · 港区试飞"')

    # A separate game state and menu leave the original debrief and campaign reachable.
    source = replace_once(source, "</style>", """
.menu[data-screen="gullComplete"] [data-s="gullComplete"] { display: block; }
.menu button[hidden] { display: none; }
.menu .loc-card, .menu .loc-card * { pointer-events: none; }
.h-wm.gull i { display: none; }
.h-wm.gull span { display: none; }
.h-wm.gull b { width: 86px; left: -43px; top: -7px; color: #fff0d7; text-shadow: 0 1px 4px #27231b; }
</style>""")
    source = replace_once(source, "function mM(i){", trial + "\nfunction mM(i){")
    source = replace_once(source, "l=pM(i,{deploy(){", """l=pM(i,{
        gullTrial(){ trial.launch() },
        gullHome(){ trial.home() },
        deploy(){""")
    source = replace_once(source, 'restart(){a(i.audio,"resume"),r.requestLock(),c.retries++',
                          'restart(){if(trial.active){trial.launch();return}a(i.audio,"resume"),r.requestLock(),c.retries++')
    source = replace_once(source, 'l.applySettings();let c={time:0,retries:0',
                          'l.applySettings();const trial=i.gullTrial=createGullTrial(i,l,()=>U({skipIntro:true}),M);let c={time:0,retries:0')
    source = replace_once(source, 'o.setRelays&&o.setRelays(0,c.relays.length),ie()}',
                          'o.setRelays&&o.setRelays(0,c.relays.length),trial.active||ie()}')
    source = replace_once(source, 'if(ue(P),_.state!=="playing")',
                          'if(trial.active)return trial.update(P);if(ue(P),_.state!=="playing")')
    source = replace_once(source, 'c=i.enemies.raycast(n,s,l?l.dist:r);if(c)',
                          'c=i.gullTrial?.active?i.gullTrial.raycast(n,s,l?l.dist:r):i.enemies.raycast(n,s,l?l.dist:r);if(c)')
    source = replace_once(source, 'P.target.tagName==="BUTTON"||(a(i.audio,"resume"),r.requestLock(),U({}))',
                          'P.target.tagName==="BUTTON"||trial.launch()')
    args.output.write_bytes(source.encode("utf-8"))
    print(f"{args.output}: {args.output.stat().st_size:,} bytes")


if __name__ == "__main__":
    main()
