# -*- coding: utf-8 -*-
"""把学习通导出的「中医外科学_题库_全章节_含解析.json」拆成两个题库源数据：
  banks/waike_xt/questions.json + explain/01.txt        单选（单选 + 原卷标填空的伪单选）
  banks/waike_xt_m/questions.json + explain/01.txt      多选
多选题写 ans（0 基下标数组）与 multi: 1，answer 仍写 ans[0]，兼容只认单个答案的旧逻辑。
用法：python3 app/import_waike_xt.py <导入源.json>
源文件只在导入时用一次，产物才是题库事实来源；重复执行会覆盖 banks/ 下的同名文件。
"""
import json
import os
import sys

ROOT = os.path.dirname(os.path.abspath(__file__))
BASE = os.path.dirname(ROOT)
LETTERS = "ABCDEF"

# 勘误表：导入源是 OCR 结果，题干/选项/解析里有识别错字。重跑导入时自动套用，
# 避免手改 banks/ 后再导入被覆盖。只改文字，题号、选项顺序、答案一律不动。
ERRATA_WORDS = [
    ("明矶", "明矾"),
    ("川芍", "川芎"),
    ("牛旁", "牛蒡"),
    ("海螺峭", "海螵蛸"),
    ("瓜萎", "瓜蒌"),
    ("疫厅", "疫疔"),
    ("黄苓", "黄芩"),
    ("黄莲", "黄连"),
    ("枝子", "栀子"),
]

# 整句勘误：源解析自相矛盾或表述有误时用（原文 → 改后），优先级高于逐字表。
ERRATA_SENTENCES = [
    ("外科总纲分疡、疮疡、疮、溃疡：疡为一切外科病之总称，疮疡指体表化脓性疾患，疮为皮肉破损，"
     "溃疡指溃后疮面；肿疡与之相对，属病程分期。选ABCE。",
     "外科总纲分疡、疮疡、肿疡、溃疡：疡为一切外科病之总称，疮疡指体表化脓性疾患，肿疡指未溃之肿块，"
     "溃疡指溃后疮面；疮指皮肉破损，不在总纲之列。选ABCE。"),
]


def fix_text(s):
    s = str(s or "")
    for wrong, right in ERRATA_SENTENCES:
        s = s.replace(wrong, right)
    for wrong, right in ERRATA_WORDS:
        s = s.replace(wrong, right)
    return s


def load_correct(q):
    raw = str(q.get("correct") or "").strip().upper()
    keys = sorted((q.get("options") or {}).keys())
    idx = []
    for ch in raw:
        if ch in LETTERS and ch in keys:
            i = keys.index(ch)
            if i not in idx:
                idx.append(i)
    if not idx:
        raise SystemExit("题 %s（%s 第%s题）答案无法解析：%r" % (q.get("gno"), q.get("chapter"), q.get("no"), q.get("correct")))
    return sorted(idx)


def convert(q, qid):
    keys = sorted((q.get("options") or {}).keys())
    opts = [fix_text(str(q["options"][k]).strip()) for k in keys]
    ans = load_correct(q)
    item = {
        "id": qid,
        "no": qid,
        "stem": fix_text(q.get("stem")).strip(),
        "options": opts,
        "answer": ans[0],
        "set": q.get("chapter") or "未分章",
    }
    if len(ans) > 1:
        item["ans"] = ans
        item["multi"] = 1
    return item, fix_text(str(q.get("explanation") or "").replace("\r", " ").replace("\n", " ")).strip()


def dump(qs, expl, bank_id):
    d = os.path.join(BASE, "banks", bank_id)
    xd = os.path.join(d, "explain")
    os.makedirs(xd, exist_ok=True)
    with open(os.path.join(d, "questions.json"), "w", encoding="utf-8") as f:
        json.dump(qs, f, ensure_ascii=False, indent=1)
        f.write("\n")
    with open(os.path.join(xd, "01.txt"), "w", encoding="utf-8") as f:
        for q in qs:
            f.write("%d\t%s\n" % (q["no"], expl[q["no"]]))
    print("[%s] %d 题，解析 %d 条" % (bank_id, len(qs), len(expl)))


def main():
    if len(sys.argv) < 2:
        raise SystemExit("用法：python3 app/import_waike_xt.py <导入源.json>")
    raw = json.load(open(sys.argv[1], encoding="utf-8"))
    single, multi = [], []
    for q in raw.get("questions") or []:
        is_multi = "多选" in str(q.get("type") or "")
        item, ex = convert(q, len(multi if is_multi else single) + 1)
        if (len(item.get("ans") or []) > 1) != is_multi:
            raise SystemExit("题 %s 类型(%s)与答案个数不一致" % (q.get("gno"), q.get("type")))
        (multi if is_multi else single).append(item)
        (multi if is_multi else single)[-1]["_ex"] = ex
    for qs, bank_id in ((single, "waike_xt"), (multi, "waike_xt_m")):
        expl = {}
        for q in qs:
            expl[q["no"]] = q.pop("_ex")
        dump(qs, expl, bank_id)


if __name__ == "__main__":
    main()
