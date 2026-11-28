#!/usr/bin/env python3
"""Build a standalone HTML game using the pinned Saltline source and the Blender export."""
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
        raise ValueError(f"Expected one match for {before[:70]!r}, found {matches}")
    return source.replace(before, after, 1)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--upstream", type=Path, help="Local copy of the exact upstream index.html")
    parser.add_argument("--mesh", type=Path, default=ROOT / "model" / "jaeger-mesh.json")
    parser.add_argument("--output", type=Path, default=ROOT / "index.html")
    args = parser.parse_args()
    base = args.upstream.read_bytes() if args.upstream else subprocess.check_output(
        ["git", "show", f"{UPSTREAM}:index.html"], cwd=ROOT
    )
    if hashlib.sha256(base).hexdigest() != UPSTREAM_SHA256:
        raise SystemExit("The upstream HTML differs from the pinned commit.")
    source = base.decode()
    mesh = json.dumps(json.loads(args.mesh.read_text()), separators=(",", ":"))
    combat = replace_once((ROOT / "src/mech-combat.js").read_text(), "__JAEGER_MESH__", mesh)
    visual = (ROOT / "src/mech-model.js").read_text()
    locomotion = (ROOT / "src/mech-locomotion.js").read_text()
    style = (ROOT / "src/mech-ui.css").read_text()
    source = replace_once(source, "</style>", style + "\n</style>")
    source = replace_once(source, "<title>几猫3A大作</title>", """<title>断潮 · 港区围歼 | Saltline</title>
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='4' fill='%23182126'/%3E%3Cpath fill='%23ffac55' d='m3 9 8-4 5 3 5-3 8 4-2 12-6 6h-4v-6h-2v6h-4l-6-6z'/%3E%3Cpath fill='%23182126' d='M8 11h16l-4 6h-8z'/%3E%3C/svg%3E">""")
    source = replace_once(source, '<div class="boot-mark">几猫</div>', '<div class="boot-mark">断潮</div>')
    source = replace_once(source, 'id="boot-msg">正在载入几猫港区', 'id="boot-msg">正在载入四号泊位')
    source = replace_once(source, 'data-s="title" aria-label="几猫"', 'data-s="title" aria-label="断潮 · 港区围歼"')
    # Bind title, pause and results to the existing input and game-state controller.
    source = replace_once(source, 'function mM(i){', visual + '\n' + locomotion + '\n' + combat + '\nfunction mM(i){')
    source = replace_once(source, 'l=pM(i,{deploy(){', '''l=pM(i,{
        mechDeploy(){ combat.launch() }, mechHome(){ combat.home() }, deploy(){''')
    source = replace_once(source, 'restart(){a(i.audio,"resume"),r.requestLock(),c.retries++',
                          'restart(){if(combat.active){combat.launch();return}a(i.audio,"resume"),r.requestLock(),c.retries++')
    source = replace_once(source, 'l.applySettings();let c={time:0,retries:0',
                          'l.applySettings();const combat=i.mechCombat=createMechCombat(i,l,()=>U({skipIntro:true}),M);let c={time:0,retries:0')
    source = replace_once(source, 'case"title":return z(P),!1;',
                          'case"title":return combat.titleView(P);')
    source = replace_once(source, 'o.setRelays&&o.setRelays(0,c.relays.length),ie()}',
                          'o.setRelays&&o.setRelays(0,c.relays.length),combat.active||ie()}')
    source = replace_once(source, 'if(ue(P),_.state!=="playing")',
                          'if(combat.active)return combat.update(P);if(ue(P),_.state!=="playing")')
    source = replace_once(source, 'P.target.tagName==="BUTTON"||(a(i.audio,"resume"),r.requestLock(),U({}))',
                          'P.target.closest?.("button,input,select,summary,details")||combat.launch()')
    source = replace_once(source, 'i.events.on("player:dead",()=>{_.state!=="playing"',
                          'i.events.on("player:dead",()=>{if(combat.active){combat.finish("dead");return}_.state!=="playing"')
    # Honor the actual field values when the native weapon fires. Upstream used closed-over constants.
    source = replace_once(source, 'playerShot(Ie,ze,{damage:H_,range:V_})',
                          'playerShot(Ie,ze,{damage:ve.damage,range:V_})')
    source = replace_once(source, 'k.cooldown+=60/O_', 'k.cooldown+=60/ve.rpm')
    source = replace_once(source, 'T:Me?G_:W_,empty:Me,', 'T:i.mechCombat?.active?i.mechCombat.rules.reload:(Me?G_:W_),empty:Me,')
    source = replace_once(source, 'damage(F,X){!C.alive',
                          'damage(F,X){if(i.mechCombat?.active&&C.alive&&!C.invulnerable&&F>0)F=i.mechCombat.absorbPlayer(F);!C.alive')
    source = replace_once(source, 'E>Mt.regenDelay&&C.health<C.maxHealth',
                          '!i.mechCombat?.active&&E>Mt.regenDelay&&C.health<C.maxHealth')
    source = replace_once(source, 'c=i.enemies.raycast(n,s,l?l.dist:r);if(c)',
                          'c=i.mechCombat?.active?i.mechCombat.raycast(n,s,l?l.dist:r):i.enemies.raycast(n,s,l?l.dist:r);if(c)')
    source = replace_once(source, 'weak:c.part==="weak"', 'weak:c.part==="weak"||c.part==="head"')
    source = replace_once(source, '{gull:"机械飞鸥",hound:"机械猎犬"}', '{gull:"机械飞鸥",hound:"机械猎犬",mech:"重装机甲"}')
    args.output.write_bytes(source.encode())
    print(f"{args.output}: {args.output.stat().st_size:,} bytes")


if __name__ == "__main__":
    main()
