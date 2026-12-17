# -*- coding: utf-8 -*-
"""Parse 中医外科学 question bank text into structured JSON."""
import json
import re
import sys

SRC = "extract/bank.txt"
raw = open(SRC, encoding="utf-8").read().replace("\x0c", "\n")

lines = [l.strip() for l in raw.split("\n")]
lines = [l for l in lines if l]

Q_START = re.compile(r"^(\d+)\s*[、.．]\s*(.*)$")
Q_START_ANSWER = re.compile(r"^(\d+)\s*[、.．]\s*答案\s*[：:]\s*([A-Ea-e]+)\s*$")
OPT = re.compile(r"^[=＝]?\s*([A-E])\s*[、.．]\s*(.*)$")
ANS = re.compile(r"^(?:答案|解析)\s*[：:]?\s*([A-Ea-e]+)\s*$")
ANS_INLINE = re.compile(r"(?:答案|解析)\s*[：:]\s*([A-Ea-e]+)")

# manual fixes after inspecting OCR/PDF glitches
PATCH_ANSWER = {196: "E", 216: "C", 360: "B", 193: "A"}
DROP_NO = {197}

# questions whose two-column text got interleaved: rebuild options and key
REPAIRS = {
    147: (["乳核", "乳疬", "乳痰", "乳癖", "乳发"], "B"),
    589: (["温、托、补", "清、消、补", "清、补、托", "消、通、补", "消、托、补"], "E"),
    590: (["商代", "周代", "秦代", "汉代", "明代"], "B"),
    979: (["防风通圣丸", "参苓白术散", "龙胆泻肝汤", "当归饮子", "消风散"], "B"),
    1015: (["养心补肾，祛瘀通阳", "滋补肝肾，填髓息风", "活血解毒，通络止痛",
            "凉血解毒，泄热散瘀", "清热利湿，解毒驱梅"], "B"),
    1208: (["饮食失节", "劳伤虚损", "痰湿凝滞", "外感六淫", "情志内伤"], "E"),
    591: (["《外科正宗》", "《疡科心得集》", "《外科大成》", "《外科全生集》", "《霉疮秘录》"], "A"),
    180: (["筋瘤", "血瘤", "肠瘤", "脊瘤", "肉瘤"], "B"),
}

questions = []
cur = None
expected_no = 1
errors = []


def flush(q):
    if q is None:
        return
    stem = "".join(q["stem"]).strip()
    stem = re.sub(r"\s+", " ", stem)
    opts = {}
    for letter, parts in q["opts"]:
        txt = re.sub(r"\s+", " ", "".join(parts)).strip()
        if letter in opts:  # duplicate letter -> likely wrapping glitch
            opts[letter] += " " + txt
        else:
            opts[letter] = txt
    q["stem"] = stem
    # strip text bled in from the neighbouring column / next question
    cleaned = {}
    for k, v in opts.items():
        cut = v.find("【单选题】")
        if cut > 0:
            v = v[:cut]
        if v.count("《") > 1:
            v = v[: v.find("《", 1)]
        cleaned[k] = v.strip(" 　")
    q["options"] = cleaned
    q.pop("opts", None)
    questions.append(q)


for line in lines:
    if re.match(r"^(?:答案|解析)\s*[：:]?\s*$", line):
        continue
    m_ans_new = Q_START_ANSWER.match(line)
    if m_ans_new:
        no = int(m_ans_new.group(1))
        if cur is not None and cur.get("answer") is None:
            cur["answer"] = m_ans_new.group(2).upper()
            flush(cur)
        # start the new numbered question with no stem yet
        cur = {"no": no, "stem": [], "opts": [], "answer": None, "raw": []}
        expected_no = no + 1
        continue

    m_q = Q_START.match(line)
    if m_q and int(m_q.group(1)) == expected_no:
        flush(cur)
        cur = {"no": expected_no, "stem": [m_q.group(2)], "opts": [], "answer": None, "raw": [line]}
        expected_no += 1
        continue

    m_a = ANS.match(line)
    if m_a and cur is not None:
        if cur.get("answer") is not None:
            cur["done"] = True
            continue
        cur["answer"] = m_a.group(1).upper()
        continue

    m_i = ANS_INLINE.search(line)
    if m_i and "答案" in line and cur is not None and cur.get("answer") is None:
        # answer glued to the tail of an option line
        cur["answer"] = m_i.group(1).upper()
        head = line[: m_i.start()].strip()
        if head:
            if cur["opts"]:
                cur["opts"][-1][1].append(head)
            else:
                cur["stem"].append(head)
        continue

    m_o = OPT.match(line)
    if m_o and cur is not None:
        if cur.get("done"):
            continue
        if m_o.group(1) in [x[0] for x in cur["opts"]]:
            # option letter repeats -> a neighbouring question bled in; stop here
            cur["done"] = True
            continue
        cur["opts"].append([m_o.group(1), [m_o.group(2)]])
        continue

    if cur is None or cur.get("done"):
        continue
    if cur["opts"]:
        cur["opts"][-1][1].append(line)
    else:
        cur["stem"].append(line)
    cur["raw"].append(line)

flush(cur)

# ---- validation ----
clean = []
for q in questions:
    if q["no"] in DROP_NO:
        continue
    if q["no"] in PATCH_ANSWER:
        q["answer"] = PATCH_ANSWER[q["no"]]
    if q["no"] in REPAIRS:
        opts, ans = REPAIRS[q["no"]]
        q["options"] = {l: t for l, t in zip("ABCDE", opts)}
        q["answer"] = ans
    letters = sorted(q["options"].keys())
    if not q["answer"] or q["answer"] not in q["options"] or len(letters) != 5:
        errors.append((q["no"], q["answer"], letters, q["stem"][:40], q["options"]))
        continue
    clean.append({
        "id": len(clean) + 1,
        "no": q["no"],
        "stem": q["stem"],
        "options": [q["options"][l] for l in "ABCDE"],
        "answer": "ABCDE".index(q["answer"]),
    })

# de-duplicate identical stems+options
seen = {}
uniq = []
dups = 0
for q in clean:
    key = q["stem"] + "|" + "|".join(q["options"])
    if key in seen:
        dups += 1
        continue
    seen[key] = True
    uniq.append(q)
for i, q in enumerate(uniq):
    q["id"] = i + 1

json.dump(uniq, open("extract/questions.json", "w", encoding="utf-8"), ensure_ascii=False, indent=0)

print("parsed:", len(questions))
print("clean:", len(clean))
print("unique:", len(uniq), "dups removed:", dups)
print("errors:", len(errors))
for e in errors[:25]:
    print(" -", e[0], e[1], e[2], e[3])
