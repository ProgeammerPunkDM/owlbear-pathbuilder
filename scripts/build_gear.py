#!/usr/bin/env python3
"""Таблица оружия, доспехов и щитов для добавления вручную (вкладка «Вещи») → public/ref/gear.json.
Источник — те же открытые данные foundryvtt/pf2e, что и у build_ref.py (он вызывает этот скрипт в конце).

Запуск: python3 scripts/build_gear.py /путь/к/foundryvtt/pf2e
  w: ключ → [название, русское, кость, тип урона, владение, дальность, признаки, мощь, удар, свойства]
  a: ключ → [название, русское, категория, КБ, предел Ловкости, мощь, стойкость]
  s: ключ → [название, русское]
"""
import glob, json, os, re, sys

HERE = os.path.dirname(os.path.abspath(__file__))
SRC = sys.argv[1] if len(sys.argv) > 1 else "/home/user/foundryvtt/pf2e"
LETTER = {"slashing": "S", "piercing": "P", "bludgeoning": "B"}

src = open(os.path.join(HERE, "build_ref.py")).read()
_ns = {"re": re}
exec(re.search(r"^def norm\(.*?(?=^\S)", src, re.S | re.M).group(0), _ns)  # то же приведение названий
norm = _ns["norm"]

RU = {}
for f in glob.glob(os.path.join(HERE, "ru", "*.json")):
    for k, v in json.load(open(f)).items():
        if k.startswith("item/") and v.get("n"): RU[k[5:]] = v["n"]

def trait(t):
    m = re.match(r"^(thrown|volley|deadly|fatal|two-hand|versatile|reach|fatal-aim|jousting|scatter|capacity)-(.+)$", t)
    return f"{m[1]} {m[2].upper() if m[1] == 'versatile' else m[2]}" if m else t

out = {"w": {}, "a": {}, "s": {}}
for f in sorted(glob.glob(os.path.join(SRC, "packs/pf2e/equipment/**/*.json"), recursive=True)):
    d = json.load(open(f))
    if not isinstance(d, dict) or d.get("type") not in ("weapon", "armor", "shield"): continue
    s = d["system"]; n = d["name"]; k = norm(n); rn = RU.get(k, "")
    r = s.get("runes") or {}
    tr = (s.get("traits") or {}).get("value") or []
    if d["type"] == "shield":
        out["s"][k] = [n, rn]
    elif d["type"] == "armor":
        out["a"][k] = [n, rn, s.get("category"), s.get("acBonus") or 0, s.get("dexCap"), r.get("potency") or 0, r.get("resilient") or 0]
    else:
        dm = s.get("damage") or {}
        if not dm.get("die") or s.get("group") == "bomb" or "handwraps" in k: continue  # бомбы — расходники
        rel = (s.get("reload") or {}).get("value")
        ts = [trait(t) for t in tr if t not in ("magical", "invested")]
        if s.get("range") and rel and rel not in ("-", "0"): ts.append(f"reload {rel}")
        props = r.get("property"); props = [p for p in (props.values() if isinstance(props, dict) else props or []) if p]
        out["w"][k] = [n, rn, dm["die"], LETTER.get(dm.get("damageType"), dm.get("damageType") or ""), s.get("category"),
                       s.get("range") or 0, ", ".join(ts), r.get("potency") or 0, r.get("striking") or 0, props]
p = os.path.join(HERE, "..", "public", "ref", "gear.json")
json.dump(out, open(p, "w"), ensure_ascii=False, separators=(",", ":"))
print("оружие, доспехи, щиты:", {k: len(v) for k, v in out.items()}, os.path.getsize(p) // 1024, "КБ")
