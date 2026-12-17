# -*- coding: utf-8 -*-
"""Dump compact question slices for writing explanations."""
import json
import sys

qs = json.load(open("extract/questions.json", encoding="utf-8"))
a = int(sys.argv[1]) if len(sys.argv) > 1 else 0
b = int(sys.argv[2]) if len(sys.argv) > 2 else 150
for q in qs[a:b]:
    stem = q["stem"].replace("【单选题】", "").replace("\n", " ")
    stem = " ".join(stem.split())
    if len(stem) > 95:
        stem = stem[:95] + "…"
    ans = q["options"][q["answer"]]
    print(f'{q["no"]}|{"ABCDE"[q["answer"]]}|{ans}|{stem}')
