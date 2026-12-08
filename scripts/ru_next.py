#!/usr/bin/env python3
"""Печатает следующую порцию непереведённых записей Player Core (по объёму текста)."""
import glob, json, os, sys
D = os.path.dirname(__file__)
budget = int(sys.argv[1]) if len(sys.argv) > 1 else 12000
done = {}
for f in glob.glob(os.path.join(D, "ru", "*.json")): done.update(json.load(open(f)))
ORDER = ["conditions", "actions", "spells", "feats", "class-features", "heritages", "ancestry-features", "backgrounds", "equipment"]
todo = [t for t in json.load(open(os.path.join(D, "ru_todo.json"))) if t["key"] not in done]
todo.sort(key=lambda t: (ORDER.index(t["pack"]), t["l"] or 0, t["n"]))
out, size = [], 0
for t in todo:
    if out and size + len(t["d"]) > budget: break
    out.append(t); size += len(t["d"])
print(f"# осталось {len(todo)}, в порции {len(out)}")
for t in out: print(f"=== {t['key']} | {t['n']}\n{t['d']}\n")
