#!/usr/bin/env python3
"""Справочник для расширения: описания черт, заклинаний, предметов, особенностей классов и действий
из открытого набора данных системы PF2e для Foundry VTT (https://github.com/foundryvtt/pf2e, содержимое Paizo по ORC/OGL).

Запуск: python3 scripts/build_ref.py /путь/к/foundryvtt/pf2e
Результат: public/ref/<ключ>.json — шарды по первым двум буквам названия (грузятся по требованию)
и public/ref/index.json — версия.
"""
import glob, json, os, re, sys, collections

SRC = sys.argv[1] if len(sys.argv) > 1 else "/home/user/foundryvtt/pf2e"
OUT = os.path.join(os.path.dirname(__file__), "..", "public", "ref")
PACKS = {
    "feats": "feat", "spells": "spell", "equipment": "item", "class-features": "feature", "actions": "action",
    "heritages": "heritage", "backgrounds": "background", "ancestry-features": "feature", "conditions": "condition",
    "deities": "deity",
}

def find_close(s, i):
    depth = 0
    for j in range(i, len(s)):
        if s[j] == "[": depth += 1
        elif s[j] == "]":
            depth -= 1
            if depth == 0: return j
    return -1

INLINE = re.compile(r"@(Damage|Check|Template|UUID|Localize|Embed)\[")

def inline(desc):
    out = ""; i = 0
    while True:
        m = INLINE.search(desc, i)
        if not m: out += desc[i:]; break
        out += desc[i:m.start()]
        b = m.end() - 1; e = find_close(desc, b)
        if e < 0: out += desc[m.start():]; break
        inner = desc[b + 1:e]; j = e + 1; label = None
        if j < len(desc) and desc[j] == "{":
            k = desc.find("}", j)
            if k > 0: label = desc[j + 1:k]; j = k + 1
        kind = m.group(1)
        if kind == "Damage":
            parts = []
            for t in re.finditer(r"((?:[^\[\],]|\([^\[\]]*\))+?)\[([^\]]*)\]", inner):
                expr = t.group(1).strip().lstrip(",").strip(); typ = t.group(2).split("|")[0]
                parts.append(f"{expr}#{typ}")
            out += "{{D:" + ";".join(parts or [inner]) + "}}"
        elif kind == "Check":
            f = inner.split("|"); typ = f[0]; basic = "basic" in f
            dc = [x for x in f if x.startswith("dc:")]
            out += "{{C:" + typ + (":basic" if basic else ":") + (":" + dc[0][3:] if dc else "") + "}}"
        elif kind == "Template":
            f = dict((x.split(":") + [""])[:2] for x in inner.split("|")[1:])
            out += "{{T:" + inner.split("|")[0] + ":" + f.get("distance", "") + "}}"
        elif kind == "UUID":
            name = label or inner.split(".")[-1]
            out += "{{R:" + name + "}}" if "Compendium.pf2e." in inner and "Effect:" not in name else name
        else:
            out += label or ""
        i = j
    return out

def clean(html):
    s = inline(html or "")
    s = re.sub(r"\[\[/[^\]]*\]\]\{([^}]*)\}", r"\1", s)
    s = re.sub(r"\[\[/(?:r|gmr|act)\s+\{?([^\]#}]*)\}?[^\]]*\]\]", r"\1", s)
    s = re.sub(r"<(li)[^>]*>", "• ", s)
    s = re.sub(r"</p>\s*<p[^>]*>|<br\s*/?>|<hr\s*/?>|</li>|</h\d>|</tr>", "\n", s)
    s = re.sub(r"<h\d[^>]*>", "\n", s)
    s = re.sub(r"<td[^>]*>", " ", s)
    s = re.sub(r"<[^>]+>", "", s)
    for a, b in (("&nbsp;", " "), ("&amp;", "&"), ("&lt;", "<"), ("&gt;", ">"), ("&quot;", '"'), ("&#39;", "'")):
        s = s.replace(a, b)
    s = re.sub(r"[ \t]+", " ", s)
    s = re.sub(r"\n\s*", "\n", s)
    return s.strip()

def norm(name):
    return re.sub(r"[^a-z0-9]", "", name.lower().replace("’", "'"))

def shard(name):
    n = norm(name)
    return (n[:3] or "_").ljust(3, "_")

RU = {}
for f in sorted(glob.glob(os.path.join(os.path.dirname(__file__), "ru", "*.json"))):
    RU.update(json.load(open(f)))
PC = ("Pathfinder Player Core", "Pathfinder Player Core 2")
todo = []
entries = collections.defaultdict(list)
TACTICS = {}  # тактики командира: название → [действия, уровень доступа, частота, признаки]
BULK = {}  # вес предметов: название → вес (0.1 = L)
HEAL = {}  # лечащие расходники: название → формула
ARMOR_SPEED = {}  # доспехи: норм. название → [штраф скорости, требование Силы (мод.), штраф проверок, признаки]
SHIELDS = {}  # щиты: [название, бонус КБ, твёрдость, ОЗ, порог поломки]
count = 0
for pack, kind in PACKS.items():
    for f in glob.glob(os.path.join(SRC, "packs/pf2e", pack, "**/*.json"), recursive=True):
        try: d = json.load(open(f))
        except Exception: continue
        if "system" not in d or "name" not in d: continue
        s = d["system"]
        if d.get("type") in ("kit", "treasure") and not s.get("description", {}).get("value"): continue
        tr = s.get("traits", {}) or {}
        e = {"n": d["name"], "k": kind, "d": clean(s.get("description", {}).get("value", ""))}
        lvl = (s.get("level") or {}).get("value")
        if lvl is not None: e["l"] = lvl
        if tr.get("value"): e["t"] = tr["value"]
        if tr.get("rarity") and tr["rarity"] != "common": e["r"] = tr["rarity"]
        at = (s.get("actionType") or {}).get("value"); ac = (s.get("actions") or {}).get("value")
        if at == "action" and ac: e["a"] = ac
        elif at in ("reaction", "free"): e["a"] = at
        pre = [p.get("value") for p in (s.get("prerequisites") or {}).get("value", []) if p.get("value")]
        if pre: e["p"] = "; ".join(pre)
        if kind == "spell":
            t = (s.get("time") or {}).get("value")
            if t: e["a"] = int(t) if t.isdigit() else t
            if tr.get("traditions"): e["tr"] = tr["traditions"]
            for key, src in (("rg", (s.get("range") or {}).get("value")), ("tg", (s.get("target") or {}).get("value")),
                             ("du", (s.get("duration") or {}).get("value"))):
                if src: e[key] = src
            if (s.get("duration") or {}).get("sustained"): e["su"] = 1
            ar = s.get("area")
            if ar and ar.get("value"): e["ar"] = f'{ar["value"]}-foot {ar.get("type", "")}'
            sv = ((s.get("defense") or {}).get("save") or {})
            if sv.get("statistic"): e["sv"] = sv["statistic"] + (":basic" if sv.get("basic") else "")
            if ((s.get("defense") or {}).get("passive") or {}).get("statistic") == "ac": e["sv"] = "ac"
            dm = [{"f": v.get("formula"), "y": ",".join(filter(None, [v.get("category"), v.get("type")]))}
                  for v in (s.get("damage") or {}).values() if v.get("formula")]
            if dm: e["dm"] = dm
            h = s.get("heightening") or {}
            if h.get("type") == "interval" and h.get("damage"):
                e["hi"] = {"i": h.get("interval", 1), "d": list(h["damage"].values())}
            if "cantrip" in tr.get("value", []): e["ct"] = 1
            if "focus" in tr.get("value", []): e["fo"] = 1
        if kind == "action" and "tactic" in (tr.get("value") or []):
            tags = (tr.get("otherTags") or [])
            tier = next((t.replace("commander-", "").replace("-tactic", "") for t in tags if t.startswith("commander-")), "offensive")
            fq = s.get("frequency") or {}
            TACTICS[d["name"]] = [(s.get("actions") or {}).get("value") or (s.get("actionType") or {}).get("value"), tier,
                                  f'{fq.get("max", 1)}/{fq.get("per")}' if fq.get("per") else "", [t for t in tr["value"] if t not in ("commander", "tactic")]]
        dmg = s.get("damage") if isinstance(s.get("damage"), dict) else None
        if kind == "item" and d.get("type") == "consumable" and dmg and dmg.get("kind") == "healing" and dmg.get("formula"):
            HEAL[norm(d["name"])] = [d["name"], dmg["formula"]]
        if kind == "item" and d.get("type") == "shield" and s.get("hp", {}).get("max"):
            hp = s["hp"]["max"]
            SHIELDS[norm(d["name"])] = [d["name"], s.get("acBonus", 0), s.get("hardness", 0), hp, hp // 2, s.get("speedPenalty") or 0]
        if kind == "item" and d.get("type") == "armor" and (s.get("speedPenalty") or s.get("checkPenalty")):
            _tr = [t for t in (s.get("traits") or {}).get("value", []) if t in ("flexible", "noisy", "bulwark")]
            ARMOR_SPEED[norm(d["name"])] = [s.get("speedPenalty") or 0, s.get("strength") or 0, s.get("checkPenalty") or 0, _tr]
        if kind == "item":
            pr = (s.get("price") or {}).get("value") or {}
            if pr: e["pr"] = " ".join(f"{v} {k}" for k, v in pr.items() if v)
            bk = (s.get("bulk") or {}).get("value")
            if bk is not None: e["bk"] = "L" if bk == 0.1 else bk
            if bk: BULK[norm(d["name"])] = bk
            us = (s.get("usage") or {}).get("value")
            if us: e["us"] = us
        key = kind + "/" + norm(d["name"])
        if key in RU:
            e["rn"] = RU[key].get("n"); e["ru"] = RU[key].get("d")
        elif e["d"] and ((s.get("publication") or {}).get("title") in PC or {"kineticist", "impulse"} & set(tr.get("value") or [])):
            todo.append({"key": key, "pack": pack, "n": d["name"], "l": e.get("l"), "d": e["d"]})
        entries[shard(d["name"])].append(e)
        count += 1

# Голые ссылки {{R:Name}} в русском тексте получают русское название цели, если оно есть
RN = {}
for list_ in entries.values():
    for e in list_:
        if e.get("rn"): RN.setdefault(norm(e["n"]), e["rn"])
def _label(m):
    rn = RN.get(norm(m.group(1)))
    return "{{R:%s|%s}}" % (m.group(1), rn) if rn else m.group(0)
for list_ in entries.values():
    for e in list_:
        if e.get("ru"): e["ru"] = re.sub(r"\{\{R:([^}|]+)\}\}", _label, e["ru"])

os.makedirs(OUT, exist_ok=True)
for f in glob.glob(os.path.join(OUT, "*.json")): os.remove(f)
total = 0
for key, list_ in entries.items():
    data = collections.defaultdict(list)
    for e in list_: data[norm(e["n"])].append(e)
    txt = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
    total += len(txt)
    open(os.path.join(OUT, key + ".json"), "w").write(txt)
for _n, _v in TACTICS.items():  # + русское название, описание EN, описание RU (для показа прямо во вкладке)
    _e = next((x for x in entries[shard(_n)] if x["k"] == "action" and norm(x["n"]) == norm(_n)), {})
    _v += [(RU.get("action/" + norm(_n)) or {}).get("n", ""), _e.get("d", ""), _e.get("ru", "")]
json.dump(TACTICS, open(os.path.join(OUT, "tactics.json"), "w"), ensure_ascii=False, separators=(",", ":"))
json.dump(BULK, open(os.path.join(OUT, "bulk.json"), "w"), separators=(",", ":"))
json.dump(HEAL, open(os.path.join(OUT, "heal.json"), "w"), ensure_ascii=False, separators=(",", ":"))
json.dump({**SHIELDS, "__armor": ARMOR_SPEED}, open(os.path.join(OUT, "shields.json"), "w"), ensure_ascii=False, separators=(",", ":"))
json.dump({"v": 1, "count": count}, open(os.path.join(OUT, "index.json"), "w"))
json.dump(todo, open(os.path.join(os.path.dirname(__file__), "ru_todo.json"), "w"), ensure_ascii=False, indent=0)
# Перевод импульсов кинетика для вкладки «Импульсы» (src/impulses.json хранит свои данные)
_ip = os.path.join(os.path.dirname(__file__), "..", "src", "impulses.json")
if os.path.exists(_ip):
    _imp = json.load(open(_ip))
    for _n, _v in _imp.items():
        _r = RU.get("feat/" + norm(_n)) or RU.get("action/" + norm(_n))
        if _r: _v["rn"], _v["ru"] = _r.get("n"), _r.get("d")
    json.dump(_imp, open(_ip, "w"), ensure_ascii=False, separators=(",", ":"))
print(f"перевод: {len(RU)} готово, {len(todo)} осталось")
print(f"{count} записей, {len(entries)} файлов, {total / 1e6:.1f} МБ")

import subprocess
subprocess.run([sys.executable, os.path.join(os.path.dirname(os.path.abspath(__file__)), "build_gear.py"), SRC], check=True)  # gear.json
