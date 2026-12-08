#!/usr/bin/env python3
"""Читает со stdin блоки «=== ключ | Русское название\\nтекст» и сохраняет в scripts/ru/<имя>.json."""
import json, os, re, sys
D = os.path.join(os.path.dirname(__file__), "ru")
name = sys.argv[1]
out = {}
for blk in re.split(r"^=== ", sys.stdin.read(), flags=re.M)[1:]:
    head, _, body = blk.partition("\n")
    key, _, rn = head.partition("|")
    out[key.strip()] = {"n": rn.strip(), "d": body.strip()}
path = os.path.join(D, name + ".json")
if os.path.exists(path): out = {**json.load(open(path)), **out}
json.dump(out, open(path, "w"), ensure_ascii=False, indent=0)
print(f"{name}: {len(out)} записей")
