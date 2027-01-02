# -*- coding: utf-8 -*-
"""把「中医外科学_自测单选1-6_题目选项与答案_0102.json」整理成「中医外科学（新）」完整版题库源数据：
  banks/waike_new/questions.json + explain/*.txt

源文件共 2851 题：单选1–5 各 500 题、单选6 351 题，全为单选 type；
2784 题有 correct，67 题 correct 为空（64 道 B 型配伍粘连、1 道多选粘连、2 道平台漏标答案），
平台 analysis 字段全部为空。

取舍口径：
- 保留 6 套原卷结构与跨套共有题；仅对「同一套内 题干+选项集合」做精确去重（剔除 25 组套内重复），
  优先保留非拆分原题（normal > B 拆分 > 其他），再按原卷顺序重排 id/no。
- 剔除 9 道已核定严重错配/缺前导上下文的「答案存疑」题（EXCLUDE_GNO，按源 gno）。
- 64 道 B 型配伍题（E 选项内粘 `答案X … 答案Y`）拆成 128 道独立单选，清理 E 正文与子题编号；
  内嵌错标答案按 B_ANSWER_OVERRIDES 的 8 处核对结论修正，其余用内嵌答案。
- gno=759 的多选题剥离 E 末尾 `答案ABCDE`，按多选写 ans=[0..4] + multi=1。
- gno=161（疥疮）、2765（脂瘤）平台漏标答案，按已核定建议答案 C / E 收录。
- 9 道保留的「答案存疑」题（DOUBT_GNO）在解析前标注存疑与原标答。

解析来源（平台 analysis 为空，故从仓库已提交解析按题干/选项匹配补齐，不依赖外部临时文件）：
  banks/waike_new（旧版已生成解析）→ banks/waike_xt → waike（extract + explain）。
  个别 B 型拆分子题若未匹配到正文解析，回退为「正确答案：X（选项内容）。」+ 拆分说明，确保解析非空。
重跑幂等覆盖 banks/waike_new/，勘误请改本脚本规则，不要只手改 banks/。
用法：python3 app/import_waike_new.py <完整版导入源.json>
"""
import glob
import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.abspath(__file__))
BASE = os.path.dirname(ROOT)
BANK_ID = "waike_new"
# 题干与选项错配 / 选项串行 / 缺共享前导题干，无法可靠还原的 9 题（按源 gno）
EXCLUDE_GNO = {1184, 1315, 1613, 1734, 1828, 2015, 2133, 2343, 306}
# 保留的「答案存疑」题（原 correct 可用，但解析提示核对）
DOUBT_GNO = {301, 416, 479, 701, 804, 1081, 1121, 1190, 2644}
# B 型题内嵌答案错标修正（源 gno -> 两问正确字母组合）
B_ANSWER_OVERRIDES = {
    251: "AB", 1124: "AC", 1142: "AE", 1517: "BD",
    1907: "CA", 2345: "BC", 2424: "CD", 2445: "CE",
}
# 平台未给正确答案且非 B/多选残留的 2 道题核定答案
NO_ANS_FILL = {161: "C", 2765: "E"}
MULTI_GNO = 759

B_PAIRED = re.compile(r"\s*答案\s*([A-E])\s*")
B_TAIL_BLANK = re.compile(r"[\s（(]+[)）]\s*$")


def clean_text(s):
    s = str(s or "").replace("\r", " ").replace("\n", " ").replace("\t", " ")
    return re.sub(r"\s+", " ", s.replace("**", "")).strip()


def clean_sub_stem(s):
    s = clean_text(s)
    s = re.sub(r"^【单选题】\s*", "", s)
    s = re.sub(r"^\d+\s*[.、．]\s*", "", s)
    return s.lstrip(".。 ").strip()


def norm_stem(s):
    return re.sub(r"\s+|[（(]\s*[)）]", "", s or "")


def norm_loose(s):
    return re.sub(r"[^\w一-鿿]", "", s or "")


def letter_idx(options, ch):
    keys = sorted(options.keys())
    ch = str(ch or "").strip().upper()
    if len(ch) != 1 or ch not in keys:
        raise SystemExit("答案 %r 不在选项键 %s 内" % (ch, keys))
    return keys.index(ch)


def base_item(q, qid, stem, options_dict, answer_letter):
    keys = sorted(options_dict.keys())
    opts = [clean_text(options_dict[k]) for k in keys]
    ans = letter_idx(options_dict, answer_letter)
    return {
        "id": qid,
        "no": qid,
        "stem": clean_sub_stem(stem),
        "options": opts,
        "answer": ans,
        "set": q.get("set") or "单选1",
    }


def split_b_pair(q):
    """返回 [(stem, opts, letter, sub_label, orig_letter), ...] 两条子题。"""
    e_raw = q["options"]["E"].rstrip("“”\" \n}").rstrip("}").strip()
    ms = list(B_PAIRED.finditer(e_raw))
    if len(ms) != 2:
        raise SystemExit("B 型题 gno=%s 的 E 中未找到 2 处答案标记" % q["gno"])
    pre = e_raw[:ms[0].start()]
    sub2 = e_raw[ms[0].end():ms[1].start()]
    m_tail = B_TAIL_BLANK.search(pre)
    tail = m_tail.group(0) if m_tail else ""
    pre_body = pre[:m_tail.start()] if m_tail else pre
    idx = pre_body.find(" ")
    if idx > 0:
        e_text = pre_body[:idx].strip()
        sub1 = pre_body[idx + 1:].strip() + tail
    else:
        # 子题紧跟 E 无空格：按非中文→中文边界切
        m2 = re.match(r"^([^一-龥]+)([一-龥].*)$", pre_body)
        if not m2:
            raise SystemExit("B 型题 gno=%s 的 E 选项与子题边界无法识别" % q["gno"])
        e_text = m2.group(1).strip()
        sub1 = m2.group(2).strip() + tail
    opts = dict(q["options"])
    opts["E"] = e_text
    sugg = [x.strip() for x in str(q.get("suggestedCorrect") or "").split("/")]
    a1 = sugg[0] if len(sugg) == 2 and len(sugg[0]) == 1 else ms[0].group(1)
    a2 = sugg[1] if len(sugg) == 2 and len(sugg[1]) == 1 else ms[1].group(1)
    return [(clean_sub_stem(sub1), opts, a1, "第1问", ms[0].group(1)),
            (clean_sub_stem(sub2), opts, a2, "第2问", ms[1].group(1))]


def read_explain_dir(xdir):
    out = {}
    for ef in sorted(glob.glob(os.path.join(xdir, "*.txt"))):
        for line in open(ef, encoding="utf-8"):
            line = line.rstrip("\n")
            if "\t" in line and not line.startswith("#"):
                n, t = line.split("\t", 1)
                try:
                    no = int(n.strip())
                except ValueError:
                    continue
                t = clean_text(t)
                if t:
                    out[no] = t
    return out


def load_explain_pool():
    """从仓库已提交题库收集解析映射（不含外部临时文件，保证脚本独立可复现）。"""
    ex_stem, ex_loose, ex_opts = {}, {}, {}
    sources = [
        (os.path.join(BASE, "banks", "waike_new", "questions.json"),
         os.path.join(BASE, "banks", "waike_new", "explain"), False),
        (os.path.join(BASE, "banks", "waike_xt", "questions.json"),
         os.path.join(BASE, "banks", "waike_xt", "explain"), False),
        (os.path.join(BASE, "extract", "questions.json"),
         os.path.join(BASE, "explain"), True),
    ]
    for qfile, xdir, use_id_fallback in sources:
        if not os.path.exists(qfile):
            continue
        qs = json.load(open(qfile, encoding="utf-8"))
        exmap = read_explain_dir(xdir)
        for q in qs:
            ex = exmap.get(q.get("no"))
            if not ex and use_id_fallback:
                ex = exmap.get(q.get("id"))
            if not ex:
                continue
            k1, k2 = norm_stem(q["stem"]), norm_loose(q["stem"])
            ex_stem.setdefault(k1, ex)
            ex_loose.setdefault(k2, ex)
            ex_opts.setdefault((k1, tuple(sorted(norm_stem(o) for o in q["options"]))), ex)
    return ex_stem, ex_loose, ex_opts


def lookup_body(pool, it):
    ex_stem, ex_loose, ex_opts = pool
    k1 = norm_stem(it["stem"])
    k2 = norm_loose(it["stem"])
    k_opts = (k1, tuple(sorted(norm_stem(o) for o in it["options"])))
    return ex_opts.get(k_opts) or ex_stem.get(k1) or ex_loose.get(k2) or ""


def convert_all(raw):
    pool = load_explain_pool()
    rows = []
    b_count = 0
    for q in raw.get("questions") or []:
        gno = q.get("gno")
        if gno in EXCLUDE_GNO:
            continue
        if gno == MULTI_GNO:
            opts = dict(q["options"])
            opts["E"] = re.sub(r"答案[A-E]+\s*$", "", clean_text(opts["E"])).strip()
            it = base_item(q, 1, q["stem"], opts, "A")
            it["ans"] = [0, 1, 2, 3, 4]
            it["multi"] = 1
            body = lookup_body(pool, it)
            ex = body if len(body) >= 4 else "正确答案：ABCDE（全选）。瘾疹针灸治疗以疏风清热、调和气血、止痒为法，可配拔罐或自血疗法。"
            rows.append((gno, it, "multi", ex))
            continue
        if not q.get("correct") and len(B_PAIRED.findall(q["options"].get("E", ""))) == 2:
            b_count += 1
            qq = dict(q)
            if gno in B_ANSWER_OVERRIDES:
                s = B_ANSWER_OVERRIDES[gno]
                qq["suggestedCorrect"] = s[0] + "/" + s[1]
            for stem, opts, letter, label, orig in split_b_pair(qq):
                it = base_item(q, 1, stem, opts, letter)
                body = lookup_body(pool, it)
                note = "本题为原 B 型配伍题拆分还原的%s（原全局号 %s，采用答案 %s）。" % (label, gno, letter)
                if orig != letter:
                    note += "原内嵌答案标为 %s，经核对应为 %s。" % (orig, letter)
                if len(body) < 4:
                    body = "正确答案：%s（%s）。" % (letter, it["options"][it["answer"]])
                ex = note + body if "拆分还原" not in body else body
                rows.append((gno, it, "B", ex))
            continue
        if not q.get("correct") and gno in NO_ANS_FILL:
            letter = NO_ANS_FILL[gno]
            it = base_item(q, 1, q["stem"], q["options"], letter)
            body = lookup_body(pool, it)
            ex = body if "建议答案" in body else "【原题缺少答案，建议答案：%s】" % letter + (body or "正确答案：%s。" % letter)
            rows.append((gno, it, "fill", ex))
            continue
        it = base_item(q, 1, q["stem"], q["options"], q["correct"])
        body = lookup_body(pool, it)
        if len(body) < 4:
            body = "正确答案：%s（%s）。平台未提供文字解析，可点击下方 AI 增强解析查看详细讲解。" % (letter := "ABCDEF"[it["answer"]], it["options"][it["answer"]])
        if gno in DOUBT_GNO and "存疑" not in body:
            body = "【答案存疑，请结合解析核对】原题库答案为 %s。" % q["correct"] + body
        rows.append((gno, it, "normal", body))

    # 套内精确去重：优先非拆分原题，其次按原卷先后顺序；跨套重复保留原卷结构
    ordered = sorted(enumerate(rows), key=lambda p: (1 if p[1][2] == "B" else 0, p[0]))
    seen, kept = set(), []
    for orig_idx, r in ordered:
        it = r[1]
        k = (it["set"], norm_stem(it["stem"]) + "|" + "|".join(sorted(norm_stem(o) for o in it["options"])))
        if k in seen:
            continue
        seen.add(k)
        kept.append((orig_idx, r))
    kept.sort(key=lambda p: p[0])

    out_items, out_ex = [], {}
    for new_no, (_, (gno, it, kind, ex)) in enumerate(kept, 1):
        it = dict(it)
        it["id"] = new_no
        it["no"] = new_no
        if not it["stem"] or any(not o for o in it["options"]):
            raise SystemExit("空题干或空选项 gno=%s" % gno)
        if "{{" in it["stem"] or "}}" in it["stem"] or any("答案" in o for o in it["options"]):
            raise SystemExit("选项/题干仍含异常残留 gno=%s" % gno)
        out_items.append(it)
        out_ex[new_no] = ex
    print("[waike_new] B 型题拆分 %d 道；套内去重后共 %d 题" % (b_count, len(out_items)))
    if len(out_ex) != len(out_items) or any(len(v) < 4 for v in out_ex.values()):
        raise SystemExit("解析内容校验失败")
    return out_items, out_ex


def main():
    if len(sys.argv) < 2:
        raise SystemExit("用法：python3 app/import_waike_new.py <完整版导入源.json>")
    raw = json.load(open(sys.argv[1], encoding="utf-8-sig"))
    items, ex_map = convert_all(raw)
    d = os.path.join(BASE, "banks", BANK_ID)
    xd = os.path.join(d, "explain")
    os.makedirs(xd, exist_ok=True)
    for fn in os.listdir(xd):
        if fn.endswith(".txt"):
            os.remove(os.path.join(xd, fn))
    with open(os.path.join(d, "questions.json"), "w", encoding="utf-8") as f:
        json.dump(items, f, ensure_ascii=False, indent=1)
        f.write("\n")
    for start in range(0, len(items), 500):
        chunk = items[start:start + 500]
        with open(os.path.join(xd, "%02d.txt" % (start // 500 + 1)), "w", encoding="utf-8") as f:
            for q in chunk:
                f.write("%d\t%s\n" % (q["no"], ex_map[q["no"]]))
    single = sum(1 for q in items if not q.get("multi"))
    multi = sum(1 for q in items if q.get("multi"))
    sets = {}
    for q in items:
        sets[q["set"]] = sets.get(q["set"], 0) + 1
    print("[%s] 共 %d 题（单选 %d / 多选 %d），解析 %d 条，分套 %s"
          % (BANK_ID, len(items), single, multi, len(ex_map), sorted(sets.items())))


if __name__ == "__main__":
    main()
