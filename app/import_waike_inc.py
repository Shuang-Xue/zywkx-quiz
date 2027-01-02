# -*- coding: utf-8 -*-
"""把「中医外科学_自测独有去重_含解析_0102.json」整理成增量题库「中医外科学（增量）」源数据：
  banks/waike_inc/questions.json + explain/*.txt

取舍口径（源文件共 1527 条：1446 正常 + 81 异常标注）：
- 1446 正常题：原样收录。
- 18 条「答案存疑」中，排除 9 条题干与选项严重错配 / 选项串行 / 缺前导题干的，其余 9 条
  保留原 correct，解析前标注「答案存疑」与原解析给出的参考意见，交给学生自行判断。
- 2 条「原题缺少答案」：题干与 5 个选项均完整，解析已给出明确单一建议答案（C / E），收录。
- 60 条 B 型配伍题混入：E 选项末尾粘连两道子题及内嵌答案，拆成 2 道独立单选题；
  清理 E 选项正文与题号前缀，采用 suggestedCorrect 的单字母答案（修正 8 条内嵌标答错误）。
- 1 条多选题混入单选（答案 ABCDE 粘连在 E 末尾）：剥掉粘连文本，按多选写 ans + multi=1 收录。
上述共 1578 题，再做库内「题干+选项集合」精确去重剔除 56 道重复子题（优先保留非拆分原题）后
为 1522 题（单选 1521 + 多选 1），题号 1..1522 连续。所有解析非空且已去换行/TAB/加粗符号。
重跑幂等覆盖 banks/waike_inc/，勘误请改本脚本规则，不要只手改 banks/。
用法：python3 app/import_waike_new.py <导入源.json>
"""
import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.abspath(__file__))
BASE = os.path.dirname(ROOT)
BANK_ID = "waike_inc"
LETTERS = "ABCDEF"
# 题干与选项错配 / 选项串行 / 缺共享前导题干，无法可靠还原的 9 题（按源 gno）
EXCLUDE_GNO = {1184, 1315, 1613, 1734, 1828, 2015, 2133, 2343, 306}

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
    """返回 [(stem, e_text, letter, sub_label), ...] 两条子题。"""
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
        # 子题紧跟 E 无空格（如 5x9%-1%=44%按中国九分法…）：按非中文→中文边界切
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


def convert_all(raw):
    items, explain = [], []
    for q in raw.get("questions") or []:
        gno = q.get("gno")
        flag = str(q.get("answerFlag") or "")
        if gno in EXCLUDE_GNO:
            continue
        if "B型配伍" in flag:
            for stem, opts, letter, label, orig_letter in split_b_pair(q):
                qid = len(items) + 1
                item = base_item(q, qid, stem, opts, letter)
                items.append(item)
                ex = "本题为原 B 型配伍题拆分还原的%s（原全局号 %s，采用答案 %s）。" % (label, gno, letter)
                if orig_letter != letter:
                    ex += "原内嵌答案标为 %s，经核对应为 %s。" % (orig_letter, letter)
                explain.append((qid, ex + clean_text(q.get("explanation"))))
        elif "多选题混入单选" in flag:
            e_clean = re.sub(r"答案[A-E]+\s*$", "", clean_text(q["options"]["E"])).strip()
            opts = dict(q["options"])
            opts["E"] = e_clean
            letters = str(q.get("suggestedCorrect") or "").strip().upper()
            ans = sorted({letter_idx(opts, ch) for ch in letters})
            qid = len(items) + 1
            item = base_item(q, qid, q["stem"], opts, letters[0])
            item["ans"] = ans
            item["multi"] = 1
            items.append(item)
            explain.append((qid, clean_text(q.get("explanation"))))
        elif not q.get("correct") and "原题缺少答案" in flag:
            letter = str(q.get("suggestedCorrect") or "").strip().upper()
            qid = len(items) + 1
            items.append(base_item(q, qid, q["stem"], q["options"], letter))
            explain.append((qid, clean_text(q.get("explanation"))))
        else:
            qid = len(items) + 1
            items.append(base_item(q, qid, q["stem"], q["options"], q["correct"]))
            prefix = "【答案存疑，请结合解析核对】原题库答案为 %s。" % q["correct"] if flag == "答案存疑" else ""
            explain.append((qid, prefix + clean_text(q.get("explanation"))))
    for it in items:
        if not it["stem"] or any(not o for o in it["options"]):
            raise SystemExit("空题干或空选项 qid=%s" % it["id"])
    ex_map = dict(explain)
    # 库内二次去重：B 型题拆分还原的子题可能与原有正常单题完全同题同选项，
    # 按「去空白/括号空格后的题干 + 排序选项集合」去重，优先保留非拆分的原题。
    def norm(s):
        return re.sub(r"\s+|[（(]\s*[)）]", "", s or "")

    pairs = [(it, ex_map[it["no"]]) for it in items]
    pairs.sort(key=lambda p: (1 if "拆分还原" in p[1] else 0, p[0]["id"]))
    seen, kept, dropped = {}, [], 0
    for it, ex in pairs:
        k = norm(it["stem"]) + "|" + "|".join(sorted(norm(o) for o in it["options"]))
        if k in seen:
            prev = seen[k]
            prev_ans = set(prev.get("ans") or [prev["answer"]])
            cur_ans = set(it.get("ans") or [it["answer"]])
            if prev_ans != cur_ans:
                print("[warn] 去重题答案不一致，保留先者 no=%s 新答案=%s 旧答案=%s" % (prev["no"], sorted(cur_ans), sorted(prev_ans)))
            dropped += 1
            continue
        seen[k] = it
        kept.append((it, ex))
    # 恢复原文件顺序（非拆分优先只影响去重取舍，不调整题目先后）
    kept.sort(key=lambda p: p[0]["id"])
    out_items, out_ex = [], {}
    for new_no, (it, ex) in enumerate(kept, 1):
        it = dict(it)
        it["id"] = new_no
        it["no"] = new_no
        out_items.append(it)
        out_ex[new_no] = ex
    print("[%s] 库内二次去重剔除 %d 道重复子题" % (BANK_ID, dropped))
    if any(len(v) < 4 for v in out_ex.values()):
        raise SystemExit("解析内容校验失败")
    return out_items, out_ex


def main():
    if len(sys.argv) < 2:
        raise SystemExit("用法：python3 app/import_waike_new.py <导入源.json>")
    raw = json.load(open(sys.argv[1], encoding="utf-8-sig"))
    items, ex_map = convert_all(raw)
    d = os.path.join(BASE, "banks", BANK_ID)
    xd = os.path.join(d, "explain")
    os.makedirs(xd, exist_ok=True)
    # 清掉旧的拆分解析文件，保证目录里只有本次产物
    for fn in os.listdir(xd):
        if fn.endswith(".txt"):
            os.remove(os.path.join(xd, fn))
    with open(os.path.join(d, "questions.json"), "w", encoding="utf-8") as f:
        json.dump(items, f, ensure_ascii=False, indent=1)
        f.write("\n")
    # 每 500 题一个解析文件，避免单文件过大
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
