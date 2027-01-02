# -*- coding: utf-8 -*-
"""Build single-file quiz app: multiple question banks -> one HTML."""
import glob
import json
import os
import re
import shutil
import sys

ROOT = os.path.dirname(os.path.abspath(__file__))
BASE = os.path.dirname(ROOT)

# 版本号单一来源：app/VERSION；构建时写入页面与 README，并校验 CHANGELOG 顶条一致
VERSION = open(os.path.join(ROOT, "VERSION"), encoding="utf-8").read().strip()
if not re.match(r"^\d+\.\d+(\.\d+)?$", VERSION):
    raise SystemExit("app/VERSION 格式不对: %r" % VERSION)
_chg = open(os.path.join(BASE, "CHANGELOG.md"), encoding="utf-8").read()
_m = re.search(r"^## v([0-9.]+)", _chg, re.M)
if not _m or _m.group(1) != VERSION:
    raise SystemExit("CHANGELOG 顶条版本 (%s) 与 VERSION (%s) 不一致" % (_m.group(1) if _m else "无", VERSION))
_readme = os.path.join(BASE, "README.md")
if os.path.exists(_readme):
    _r = open(_readme, encoding="utf-8").read()
    _r2 = re.sub(r"当前版本 \*\*v[0-9.]+\*\*", "当前版本 **v%s**" % VERSION, _r)
    _r2 = re.sub(r"版本 \*\*v[0-9.]+\*\*", "版本 **v%s**" % VERSION, _r2)
    if _r2 != _r:
        open(_readme, "w", encoding="utf-8").write(_r2)

# 更新公告（版本更新弹窗）：单一来源 app/notice.json，version 必须与 VERSION 一致
NOTICE = json.load(open(os.path.join(ROOT, "notice.json"), encoding="utf-8"))
if NOTICE.get("version") != VERSION:
    raise SystemExit("notice.json 的 version (%s) 与 VERSION (%s) 不一致" % (NOTICE.get("version"), VERSION))
if not str(NOTICE.get("title") or "").strip():
    raise SystemExit("notice.json 缺少 title")
if not isinstance(NOTICE.get("items"), list) or not (1 <= len(NOTICE["items"]) <= 8) \
        or any(not str(x).strip() for x in NOTICE["items"]):
    raise SystemExit("notice.json 的 items 需为 1–8 条非空文本")
if re.search(r"</?(script|style|iframe|object|embed)\b", json.dumps(NOTICE, ensure_ascii=False), re.I):
    raise SystemExit("notice.json 含不允许的标签")


def esc_html(s):
    return (s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
             .replace('"', "&quot;").replace("'", "&#39;"))


def load_explain(xdir):
    """解析文件：每行 题号<TAB>解析。返回 (map, errors)。格式问题不静默跳过。"""
    out, errs = {}, []
    if not os.path.isdir(xdir):
        return out, errs
    for f in sorted(glob.glob(os.path.join(xdir, "*.txt"))):
        fn = os.path.basename(f)
        for ln, line in enumerate(open(f, encoding="utf-8"), 1):
            raw = line.rstrip("\n").strip()
            if not raw or raw.startswith("#"):
                continue
            parts = raw.split("\t", 1)
            if len(parts) != 2:
                errs.append("%s:%d 缺少 TAB 分隔" % (fn, ln))
                continue
            try:
                no = int(parts[0].strip())
            except ValueError:
                errs.append("%s:%d 题号不是整数: %r" % (fn, ln, parts[0][:20]))
                continue
            txt = parts[1].strip()
            if not txt:
                errs.append("%s:%d 解析为空" % (fn, ln))
                continue
            if no in out:
                errs.append("%s:%d 题号 %d 重复" % (fn, ln, no))
                continue
            out[no] = txt
    return out, errs


def validate_bank(qs, bank_id):
    """题库结构校验。返回错误列表（空 = 通过）。"""
    errs = []
    ids, nos = set(), set()
    for i, q in enumerate(qs):
        tag = "%s#%s" % (bank_id, q.get("no", i) if isinstance(q, dict) else i)
        if not isinstance(q, dict):
            errs.append("%s 不是对象" % tag); continue
        qid = q.get("id")
        if isinstance(qid, bool) or not isinstance(qid, int):
            errs.append("%s id 不是整数: %r" % (tag, qid))
        elif qid in ids:
            errs.append("%s id 重复: %s" % (tag, qid))
        else:
            ids.add(qid)
        no = q.get("no")
        if isinstance(no, bool) or not isinstance(no, int):
            errs.append("%s no 不是整数: %r" % (tag, no))
        elif no in nos:
            errs.append("%s no 重复: %s" % (tag, no))
        else:
            nos.add(no)
        stem = q.get("stem")
        if not isinstance(stem, str) or not stem.strip():
            errs.append("%s 题干为空或非字符串" % tag)
        opts = q.get("options")
        if not isinstance(opts, list) or not (2 <= len(opts) <= 6):
            errs.append("%s 选项数不对: %r" % (tag, opts if not isinstance(opts, list) else len(opts)))
        elif any((not isinstance(o, str)) or (not o.strip()) for o in opts):
            errs.append("%s 存在空选项" % tag)
        ans = q.get("answer")
        if isinstance(ans, bool) or not isinstance(ans, int):
            errs.append("%s answer 不是整数: %r" % (tag, ans))
        elif isinstance(opts, list) and not (0 <= ans < len(opts)):
            errs.append("%s answer 越界: %r (选项 %d)" % (tag, ans, len(opts)))
        # 多选题：ans 是正确选项下标数组（0 基，升序去重），answer 必须等于 ans[0]，
        # multi 必须为 1；单选题不得带 ans（避免两套答案口径打架）
        arr = q.get("ans")
        if arr is not None:
            if not isinstance(arr, list) or not (2 <= len(arr) <= 6):
                errs.append("%s ans 不是 2–6 项数组: %r" % (tag, arr))
            elif any(isinstance(x, bool) or not isinstance(x, int) for x in arr):
                errs.append("%s ans 里含非整数: %r" % (tag, arr))
            elif arr != sorted(set(arr)):
                errs.append("%s ans 需升序去重: %r" % (tag, arr))
            else:
                if q.get("multi") != 1:
                    errs.append("%s 带 ans 但 multi != 1" % tag)
                if isinstance(opts, list) and any(not (0 <= x < len(opts)) for x in arr):
                    errs.append("%s ans 越界: %r (选项 %d)" % (tag, arr, len(opts)))
                if isinstance(ans, int) and not isinstance(ans, bool) and ans != arr[0]:
                    errs.append("%s answer(%r) 必须等于 ans[0](%r)" % (tag, ans, arr[0]))
        elif q.get("multi") == 1:
            errs.append("%s multi=1 但缺少 ans 数组" % tag)
    return errs


# ---------------- 题库定义 ----------------
# 新增题库：复制一段配置，把 questions.json 与 explain/*.txt 放进 banks/<id>/
WAKE_TOPICS = [
    ("肛肠", r"痔|肛|瘘|漏管|脱肛|息肉痔|锁肛"),
    ("皮肤病", r"蛇串疮|白疕|白庀|湿疮|湿疹|瘾疹|疥疮|癣|梅毒|淋病|尖锐湿疣|热疮|药毒|接触性皮炎|粉刺|痤疮|油风|白屑风|黄褐斑|黧黑斑|白癜风|白驳风|日晒疮|猫眼疮|瓜藤缠|扁平苔藓|风热疮|紫白癜风|酒齄鼻|鼠乳|疣目|鸡眼"),
    ("周围血管", r"脱疽|筋瘤|股肿|臁疮|青蛇毒|血栓性|静脉曲张|动脉硬化|脉管炎"),
    ("乳房", r"乳痈|乳癖|乳岩|乳核|乳衄|乳漏|乳疬|乳痨|乳房|乳头"),
    ("泌尿男科", r"子痈|子痰|精浊|精癃|前列腺|水疝|囊痈|阴茎痰核|血精|不育|阳痿|早泄|尿石|石淋|睾丸|附睾|精室|精索|遗精"),
    ("急腹症", r"肠痈|阑尾|胆囊|胆胀|胰腺|急腹症|肠梗阻"),
    ("外伤", r"烧伤|烫伤|冻疮|冻伤|毒蛇|蛇伤|破伤风|蜂螫|虫咬|蜈蚣|褥疮|跌打|金刃"),
    ("瘿瘤岩", r"瘿|瘤|岩|失荣"),
    ("疮疡", r"痈|疽|疔|疖|丹毒|流注|溃疡|脓|走黄|内陷|瘰疬|流痰|发背"),
]

NEIKE_XT_TOPICS = [
    ("呼吸生理与功能", r"VA/Q|肺功能|FEV1|FVC|残气|肺总量|弥散|呼吸面积|肺下界|胸骨|呼吸运动|呼吸中枢|化学感受器|低氧|缺氧|氧合|PaO2|PaCO2|血气|酸碱|阴离子间隙|呼吸音|肺容积|潮气量|功能残气|通气/血流|肺段|肺叶|肺门|肺泡|肺循环|体循环|肺毛细血管|膈肌|胸腔内压|胸膜腔负压|呼吸频率|Kussmaul|Cheyne|Biot|过度通气|浅慢|深快|呼吸形式|呼吸节律|发绀|紫绀|叩诊|触觉语颤|语颤"),
    ("呼吸衰竭与ARDS", r"呼吸衰竭|呼衰|ARDS|呼吸窘迫|肺性脑病|氧疗|机械通气|吸氧|呼吸兴奋剂|气管插管|人工气道|MODS|炎症反应综合征|SIRS|全身炎症"),
    ("慢支与肺心病", r"慢性支气管炎|慢支|COPD|慢性阻塞性肺|肺气肿|肺源性心脏病|肺心病|桶状胸|慢性咳嗽"),
    ("支气管哮喘", r"哮喘"),
    ("肺炎与肺部感染", r"肺炎|肺脓肿|支原体|军团菌|真菌|曲霉|肺孢子菌|病毒感染|细菌性|葡萄球菌|链球菌|革兰|致病物质|病原体|感冒|上呼吸道"),
    ("肺结核", r"结核|PPD|抗酸|卡介苗|异烟肼|利福平|链霉素|乙胺丁醇|吡嗪酰胺|粟粒|原发综合征|干酪"),
    ("肺癌与纵隔肿瘤", r"肺癌|小细胞癌|鳞癌|腺癌|类癌|肺尖部|Pancoast|纵隔|肿瘤|转移|癌"),
    ("胸膜与气胸", r"胸膜|胸腔积液|胸水|气胸|血胸|脓胸|乳糜胸|胸穿|穿刺|抽液|胸膜反应|胸壁软化|连枷胸|肋骨骨折|胸外伤"),
    ("肺血管病", r"肺栓塞|肺血栓|肺梗死|肺动脉高压|D-二聚体|下肢深静脉|抗凝|华法林|溶栓|肺血管|深静脉血栓"),
    ("支气管扩张与其它", r"支气管扩张|咯血|结节病|睡眠呼吸|间质性|肺间质|纤维化|支气管镜|尘肺|硅肺|呼吸机|肺活检"),
    ("循环系统", r"二尖瓣|主动脉瓣|三尖瓣|肺动脉瓣|冠心病|心绞痛|心肌梗|心肌炎|心肌病|心包|高血压|心律失常|房颤|室颤|室速|房室传导阻滞|心力衰竭|心衰|心功能|感染性心内膜炎|心脏瓣膜|动脉粥样硬化|冠状动脉|起搏器|洋地黄|心电图"),
    ("消化系统", r"食管|胃|十二指肠|消化性溃疡|肝硬化|肝性脑病|肝癌|胰腺|胆囊|胆管|腹水|黄疸|消化道出血|呕血|黑便|腹泻|便秘|炎症性肠病|克罗恩|肠结核|上消化道|胃镜|结肠镜"),
    ("血液系统", r"贫血|缺铁|巨幼|再生障碍|白血病|淋巴瘤|骨髓瘤|血小板|凝血|紫癜|血友病|DIC|中性粒细胞|溶血|输血|铁蛋白|脾大|造血干细胞|骨髓"),
    ("内分泌与代谢", r"糖尿病|胰岛素|酮症|甲状腺|甲亢|甲减|库欣|垂体|肾上腺|嗜铬|尿崩|痛风|高尿酸|骨质疏松|肥胖|低血糖|高钙|低钾|低钠|内分泌|血脂|肢端肥大|泌乳素"),
    ("风湿免疫", r"系统性红斑狼疮|SLE|狼疮|类风湿|关节炎|干燥综合征|硬皮病|强直性脊柱炎|多发性肌炎|皮肌炎|血管炎|大动脉炎|风湿|抗核抗体|ANA|免疫抑制剂"),
    ("中毒", r"中毒|有机磷|敌敌畏|敌百虫|一氧化碳|氰化物|汞|铅|砷|镉|亚硝酸盐|阿托品|解磷定|洗胃|毒物|COHb|碳氧血红蛋白|高铁血红蛋白|镇静催眠药|酒精"),
    ("泌尿系统", r"肾小球|肾小管|肾盂|肾实质|肾功能|肾衰竭|肾损伤|肾病|肾炎|肾囊肿|肾结石|肾结核|多囊肾|尿路感染|尿路|尿毒症|膀胱|输尿管|前列腺(?!素)|蛋白尿|血尿|管型尿|透析|IgA肾病|肾静脉|肾动脉|肾性高血压|肾性骨|肾性贫血|肾穿刺|肾活检|肌酐清除率|尿比重|尿沉渣"),
]

# 按套卷划分的二级菜单（分库）：同一单元的 A1 与 A1.1/A1.2 拆分卷合并为一个分库
# (分库名, 徽字, 归属 set 列表)，顺序即菜单顺序
NEIKE_XT_UNITS = [
    ("呼吸系统", "呼", ["呼吸A1", "呼吸A1.2"]),
    ("循环系统", "循", ["循环系统"]),
    ("消化系统", "消", ["消化系统"]),
    ("泌尿系统", "泌", ["泌尿系统A1", "泌尿系统A1.1"]),
    ("血液系统", "血", ["血液系统"]),
    ("内分泌与代谢", "内", ["内分泌"]),
    ("风湿免疫", "风", ["风湿免疫"]),
    ("中毒", "毒", ["中毒"]),
]

# 内科学（学习通）A2：同样按套卷分 8 个分库（每个系统一份 A2 卷）
NEIKE_XT_A2_UNITS = [
    ("呼吸系统", "呼", ["呼吸系统A2"]),
    ("循环系统", "循", ["循环系统A2"]),
    ("消化系统", "消", ["消化系统A2"]),
    ("泌尿系统", "泌", ["泌尿系统A2"]),
    ("血液系统", "血", ["血液系统A2"]),
    ("内分泌与代谢", "内", ["内分泌A2"]),
    ("风湿免疫", "风", ["风湿免疫A2"]),
    ("中毒", "毒", ["中毒A2"]),
]

# 中医外科学（学习通）：按原卷 8 章分库；多选版只有 6 章有题（皮肤病 / 病案题没有多选）
WAIKE_XT_UNITS = [
    ("总论", "总", ["总论"]),
    ("疮疡疾病", "疮", ["疮疡疾病"]),
    ("皮肤病", "皮", ["皮肤病"]),
    ("肛肠疾病", "肛", ["肛肠疾病"]),
    ("瘿瘤岩", "瘿", ["瘿瘤岩"]),
    ("其他疾病、周围血管病", "他", ["其他疾病、周围血管病"]),
    ("乳房疾病", "乳", ["乳房疾病"]),
    ("病案题", "案", ["病案题"]),
]
WAIKE_XT_M_UNITS = [u for u in WAIKE_XT_UNITS if u[0] not in ("皮肤病", "病案题")]
# 中医外科学（新）：自测单选 1–6 完整版（套内去重，含 B 型配伍题拆分还原），按原套卷分 6 个分库
WAIKE_NEW_UNITS = [
    ("单选1", "一", ["单选1"]),
    ("单选2", "二", ["单选2"]),
    ("单选3", "三", ["单选3"]),
    ("单选4", "四", ["单选4"]),
    ("单选5", "五", ["单选5"]),
    ("单选6", "六", ["单选6"]),
]

BANKS = [
    {
        "id": "waike",
        "name": "中医外科学",
        "short": "外科",
        "seal": "外",
        "desc": "疮疡 · 乳房 · 皮肤病 · 肛肠等九个板块",
        "qfile": "extract/questions.json",
        "xdir": "explain",
        "topics": WAKE_TOPICS,
        "optional": False,
    },
    {
        "id": "neike_xt",
        "name": "内科学（学习通）",
        "short": "内科·学习通",
        "seal": "通",
        "desc": "学习通刷题自测 · 17 个板块 · 呼吸/循环/消化/泌尿等",
        "aiEx": True,
        "qfile": os.path.join("banks", "neike_xt", "questions.json"),
        "xdir": os.path.join("banks", "neike_xt", "explain"),
        "topics": NEIKE_XT_TOPICS,
        "units": NEIKE_XT_UNITS,
        "optional": True,
    },
    {
        "id": "neike_xt_a2",
        "name": "内科学（学习通）A2",
        "short": "内科·A2",
        "seal": "A",
        "desc": "学习通 A2 卷 · 8 个板块 · 呼吸/循环/消化/泌尿等",
        "aiEx": True,
        "qfile": os.path.join("banks", "neike_xt_a2", "questions.json"),
        "xdir": os.path.join("banks", "neike_xt_a2", "explain"),
        "topics": NEIKE_XT_TOPICS,
        "units": NEIKE_XT_A2_UNITS,
        "optional": True,
    },
    {
        "id": "waike_xt",
        "name": "中医外科学（学习通）",
        "short": "外科·学习通",
        "seal": "通",
        "desc": "学习通章节自测 · 8 章 · 单选",
        "aiEx": True,
        "qfile": os.path.join("banks", "waike_xt", "questions.json"),
        "xdir": os.path.join("banks", "waike_xt", "explain"),
        "topics": WAKE_TOPICS,
        "units": WAIKE_XT_UNITS,
        "optional": True,
    },
    {
        "id": "waike_xt_m",
        "name": "中医外科学（学习通）多选",
        "short": "外科·学习通多选",
        "seal": "选",
        "desc": "学习通章节自测 · 6 章 · 多选",
        "aiEx": True,
        "qfile": os.path.join("banks", "waike_xt_m", "questions.json"),
        "xdir": os.path.join("banks", "waike_xt_m", "explain"),
        "topics": WAKE_TOPICS,
        "units": WAIKE_XT_M_UNITS,
        "optional": True,
    },
    {
        "id": "waike_new",
        "name": "中医外科学（新）",
        "short": "外科·新",
        "seal": "新",
        "desc": "自测单选1–6完整版 · 6 套 · 单选（含配伍题拆分还原）",
        "aiEx": True,
        "qfile": os.path.join("banks", "waike_new", "questions.json"),
        "xdir": os.path.join("banks", "waike_new", "explain"),
        "topics": WAKE_TOPICS,
        "units": WAIKE_NEW_UNITS,
        "optional": True,
    },
    {
        "id": "waike_inc",
        "name": "中医外科学（增量）",
        "short": "外科·增量",
        "seal": "增",
        "desc": "自测独有去重增量（不含与学习通旧库重复题）· 6 套 · 单选",
        "aiEx": True,
        "qfile": os.path.join("banks", "waike_inc", "questions.json"),
        "xdir": os.path.join("banks", "waike_inc", "explain"),
        "topics": WAKE_TOPICS,
        "units": WAIKE_NEW_UNITS,
        "optional": True,
    },
]
DEFAULT_BANK = "waike"

# 非本库题目标注规则：题库 id -> [(标签, 题干正则), ...]
# 「中医外科学」题库源自中医综合题包，混入妇科/儿科理论题；只给提示，不删题。
# 只收理论题特征词，避免把「产后乳痈」「剖宫产后股肿」「婴儿湿疹」「小儿蝼蛄疖」等外科病案误标。
OFF_TOPIC = {
    "waike": [
        ("妇科", r"妊娠初期|恶阻|胎萎|胎漏|滑胎|崩漏|月经先期|月经后期|月经过少|月经的生理|经期延长|"
                 r"(?<!疼)痛经|闭经|带下病|带下过多|盆腔炎|异位妊娠|产后血晕|产后腹痛|产后发热|产后病|产后血瘀|妇产科|子宫"),
        ("儿科", r"小儿"),
    ],
}
# 命中上述规则但同时含外科病名时视为外科病案（如「产后乳痈」「月经前乳房胀痛」「妊娠期急性乳腺炎」），不标注
OFF_TOPIC_EXCLUDE = r"乳|乳房|乳汁|斑|风团|瘾疹|脱发|毛发|股肿|下肢|瘿|瘤|岩|丹毒|湿疹|湿疮|脓疱|疥|疮|痈|疽|疖|痔|瘘|脱肛|蛇串|白驳风"

# 考点标签规则（v3.9.1）：构建期在题干 / 选项 / 解析里匹配「证型 · 方剂 · 术式」特征词，
# 给每题打 tg 字段，前端渲染成可点标签，点了跨题库检索同考点题。只做标注，
# 不改题号 / 选项 / 答案 / 解析，也不参与判分与统计。
TAG_RULES = [
    # ---- 证型 ----
    ("证型", "肝郁痰凝", r"肝郁痰凝|肝郁气滞|肝气郁结|肝郁"),
    ("证型", "气滞血瘀", r"气滞血瘀|瘀血阻络|血瘀"),
    ("证型", "湿热下注", r"湿热下注|湿热蕴结|湿热壅盛|下焦湿热"),
    ("证型", "热毒炽盛", r"热毒炽盛|热毒蕴结|火毒炽盛|热盛肉腐|热胜肉腐"),
    ("证型", "气血两虚", r"气血两虚|气血亏虚|气血不足"),
    ("证型", "气阴两虚", r"气阴两虚|气阴耗伤"),
    ("证型", "阴虚火旺", r"阴虚火旺|阴虚内热|阴虚"),
    ("证型", "血虚风燥", r"血虚风燥|血虚生风"),
    ("证型", "脾虚湿困", r"脾虚湿困|脾虚湿盛|脾失健运|脾虚"),
    ("证型", "脾肾阳虚", r"脾肾阳虚|肾阳不足|阳虚水泛"),
    ("证型", "肝肾阴虚", r"肝肾阴虚|肝阴不足"),
    ("证型", "痰湿阻络", r"痰湿阻络|痰浊|痰湿"),
    ("证型", "风寒束表", r"风寒束表|风寒感冒|外感风寒"),
    ("证型", "风热犯表", r"风热犯表|风热感冒|外感风热"),
    ("证型", "痰热壅肺", r"痰热壅肺|痰热"),
    ("证型", "阳虚寒凝", r"阳虚寒凝|寒湿阻络|寒凝"),
    # ---- 方剂 ----
    ("方剂", "仙方活命饮", r"仙方活命饮"),
    ("方剂", "五味消毒饮", r"五味消毒饮"),
    ("方剂", "黄连解毒汤", r"黄连解毒汤"),
    ("方剂", "龙胆泻肝汤", r"龙胆泻肝汤"),
    ("方剂", "柴胡疏肝散", r"柴胡疏肝散"),
    ("方剂", "逍遥散", r"逍遥散"),
    ("方剂", "瓜蒌牛蒡汤", r"瓜蒌牛蒡汤"),
    ("方剂", "透脓散", r"透脓散"),
    ("方剂", "托里消毒散", r"托里消毒散"),
    ("方剂", "阳和汤", r"阳和汤"),
    ("方剂", "四妙勇安汤", r"四妙勇安汤"),
    ("方剂", "普济消毒饮", r"普济消毒饮"),
    ("方剂", "犀角地黄汤", r"犀角地黄汤|水牛角地黄汤"),
    ("方剂", "清营汤", r"清营汤"),
    ("方剂", "桃红四物汤", r"桃红四物汤"),
    ("方剂", "血府逐瘀汤", r"血府逐瘀汤"),
    ("方剂", "六味地黄丸", r"六味地黄丸|知柏地黄丸|麦味地黄丸"),
    ("方剂", "补中益气汤", r"补中益气汤"),
    ("方剂", "参苓白术散", r"参苓白术散"),
    ("方剂", "八珍汤", r"八珍汤|十全大补汤"),
    ("方剂", "生脉散", r"生脉散|生脉饮"),
    ("方剂", "麻杏石甘汤", r"麻杏石甘汤|麻黄杏仁甘草石膏汤"),
    ("方剂", "小青龙汤", r"小青龙汤"),
    ("方剂", "二陈汤", r"二陈汤"),
    ("方剂", "苏子降气汤", r"苏子降气汤"),
    ("方剂", "真武汤", r"真武汤"),
    ("方剂", "苓桂术甘汤", r"苓桂术甘汤"),
    ("方剂", "五苓散", r"五苓散"),
    ("方剂", "实脾饮", r"实脾饮"),
    ("方剂", "小柴胡汤", r"小柴胡汤"),
    ("方剂", "大承气汤", r"大承气汤|小承气汤|调胃承气汤"),
    ("方剂", "保和丸", r"保和丸"),
    ("方剂", "独活寄生汤", r"独活寄生汤"),
    ("方剂", "玉屏风散", r"玉屏风散"),
    ("方剂", "消风散", r"消风散"),
    ("方剂", "当归饮子", r"当归饮子"),
    ("方剂", "枇杷清肺饮", r"枇杷清肺饮"),
    # ---- 术式 ----
    ("术式", "切开引流", r"切开引流|切开排脓|切开术|作放射状切口"),
    ("术式", "挂线疗法", r"挂线疗法|挂线"),
    ("术式", "结扎疗法", r"结扎疗法|结扎法|结扎"),
    ("术式", "注射疗法", r"注射疗法|硬化剂注射|消痔灵"),
    ("术式", "封闭疗法", r"封闭疗法|局部封闭"),
    ("术式", "清创缝合", r"清创缝合|清创术|清创"),
    ("术式", "药线引流", r"药线引流|药线"),
    ("术式", "垫棉压迫", r"垫棉法|垫棉压迫"),
    ("术式", "穿刺抽脓", r"穿刺抽脓|穿刺引流"),
    ("术式", "胸腔闭式引流", r"胸腔闭式引流|闭式引流"),
    ("术式", "气管切开", r"气管切开|气管插管"),
    ("术式", "腹膜透析", r"腹膜透析"),
    ("术式", "血液透析", r"血液透析|血液净化"),
    ("术式", "起搏器植入", r"起搏器"),
    ("术式", "冠脉介入", r"冠脉介入|PTCA|支架植入|PCI"),
    ("术式", "溶栓治疗", r"溶栓"),
    ("术式", "抗凝治疗", r"抗凝"),
    ("术式", "手术治疗", r"手术切除|择期手术|急诊手术|根治术|切除术"),
]
TAG_LIMIT = 4          # 每题最多打几个标签，多了题干下面会太长


def extract_tags(q):
    """题干 + 选项 + 解析（去 HTML 标签）里匹配考点特征词，返回 [(类型, 名称), ...]。"""
    hay = " ".join([q.get("stem") or ""] + list(q.get("options") or []))
    hay += " " + re.sub(r"<[^>]+>", "", q.get("ex") or "")
    out, seen = [], set()
    for kind, name, pat in TAG_RULES:
        if name in seen:
            continue
        if re.search(pat, hay):
            out.append([kind, name])
            seen.add(name)
            if len(out) >= TAG_LIMIT:
                break
    return out


# ---------------- 构建 ----------------
banks_out = []
for b in BANKS:
    qpath = os.path.join(BASE, b["qfile"])
    topics_json = [{"name": n, "pattern": p} for n, p in b["topics"]]
    meta = {
        "id": b["id"],
        "name": b["name"],
        "short": b["short"],
        "seal": b["seal"],
        "desc": b["desc"],
        "aiEx": bool(b.get("aiEx")),
    }
    if not os.path.exists(qpath):
        if not b.get("optional"):
            raise SystemExit("缺少题库文件: " + qpath)
        banks_out.append(dict(meta, questions=[], topics=topics_json, ready=False))
        print("[%s] 未就绪（可选题库，跳过）" % b["id"])
        continue

    qs = json.load(open(qpath, encoding="utf-8"))
    exp, exp_errs = load_explain(os.path.join(BASE, b["xdir"]))
    struct_errs = validate_bank(qs, b["id"]) + exp_errs
    if struct_errs:
        raise SystemExit("[%s] 题库校验失败，共 %d 处:\n  " % (b["id"], len(struct_errs)) + "\n  ".join(struct_errs[:20]))
    if b.get("units"):
        # 分库校验：每道题的 set 恰好归入一个分库，分库题量之和 = 总题量
        set2unit, unit_meta = {}, []
        for u_name, u_seal, u_sets in b["units"]:
            if not u_sets:
                raise SystemExit("[%s] 分库「%s」未配置 set" % (b["id"], u_name))
            for s in u_sets:
                if s in set2unit:
                    raise SystemExit("[%s] set「%s」被分到多个分库: %s / %s" % (b["id"], s, set2unit[s], u_name))
                set2unit[s] = u_name
        bad = sorted({(q.get("set") or "(空)") for q in qs if q.get("set") not in set2unit})
        if bad:
            raise SystemExit("[%s] 以下套卷未归入任何分库: %s" % (b["id"], ", ".join(bad)))
        for u_name, u_seal, u_sets in b["units"]:
            cnt = sum(1 for q in qs if q.get("set") in u_sets)
            if cnt <= 0:
                raise SystemExit("[%s] 分库「%s」没有题目" % (b["id"], u_name))
            unit_meta.append({"name": u_name, "seal": u_seal, "sets": list(u_sets), "count": cnt})
        if sum(u["count"] for u in unit_meta) != len(qs):
            raise SystemExit("[%s] 分库题量之和 %d != 总题量 %d"
                             % (b["id"], sum(u["count"] for u in unit_meta), len(qs)))
        meta["units"] = unit_meta
        print("[%s] 分库 %s" % (b["id"], " / ".join("%s%d" % (u["name"], u["count"]) for u in unit_meta)))
    missing = []
    for q in qs:
        q["ex"] = esc_html(exp.get(q["no"], ""))
        # 缺图判定：明确“图/看图/下图/如图”等；注意「心电图示/超声心动图示」是文字描述，不能误判为缺图
        _fimg = q.get("fimg") == 1 or bool(re.search(
            r"如图|下图|附图|(?<![动电])图示|下面一组图像|该心电图|图\d+|结合.{0,8}图", q.get("stem", "")))
        q["fimg"] = 1 if _fimg else 0
        if not q["ex"]:
            missing.append(q["no"])
    # 非本库题目标注：题干里出现其他学科特征词时打 off 字段，前端显示「可能非本库题目」提示。
    # 只加提示，不改题号/选项/答案/解析；乳痈、产后脱发、剖宫产后股肿等外科病案不会被误标。
    off_total = 0
    off_rules = OFF_TOPIC.get(b["id"]) or []
    if off_rules:
        for q in qs:
            stem = q.get("stem", "")
            if re.search(OFF_TOPIC_EXCLUDE, stem):
                continue
            for label, pat in off_rules:
                if re.search(pat, stem):
                    q["off"] = label
                    off_total += 1
                    break
    # 考点标签：题干 / 选项 / 解析里命中特征词就打 tag，前端据此渲染可点标签。
    tag_total, tag_hits = 0, 0
    for q in qs:
        tg = extract_tags(q)
        if tg:
            q["tg"] = tg
            tag_total += 1
            tag_hits += len(tg)
    banks_out.append(dict(meta, questions=qs, topics=topics_json, ready=True))
    if tag_total:
        print("[%s] 考点标签 %d 题 / %d 个标签" % (b["id"], tag_total, tag_hits))
    if off_total:
        print("[%s] 非本库题目标注 %d 道" % (b["id"], off_total))
    review = sum(1 for q in qs if ("存疑" in exp.get(q["no"], "") or "按题库答案为" in exp.get(q["no"], "")))
    print("[%s] %d 题，解析 %d，缺 %d，存疑标记 %d" % (b["id"], len(qs), len(qs) - len(missing), len(missing), review))
    if missing:
        if "--allow-missing-explain" not in sys.argv:
            raise SystemExit("[%s] 缺解析 %d 条（加 --allow-missing-explain 可放行）: %s"
                             % (b["id"], len(missing), missing[:15]))
        print("   missing: %d 题（按 --allow-missing-explain 放行，前端回退显示答案）" % len(missing))

# 题库题目拆成独立 JSON：首屏只带元信息（名称、题量、板块），进入某库再取该库数据
bank_metas = []
tag_index = {}          # 考点标签 -> {k 类型, b {题库: [题号]}}
for b in banks_out:
    qs_b = b.get("questions") or []
    for _q in qs_b:
        for _kind, _name in (_q.get("tg") or []):
            _e = tag_index.setdefault(_name, {"k": _kind, "b": {}})
            _e["b"].setdefault(b["id"], []).append(_q["id"])
    b2 = {k: v for k, v in b.items() if k != "questions"}
    b2["count"] = len(qs_b)
    bank_metas.append(b2)

data = json.dumps(
    {"banks": bank_metas, "defaultBank": DEFAULT_BANK},
    ensure_ascii=False,
    separators=(",", ":"),
)
tpl = open(os.path.join(ROOT, "template.html"), encoding="utf-8").read()
# 前端源码：app/src/*.js 按文件名顺序拼回一段脚本（单文件部署不变）
src_dir = os.path.join(ROOT, "src")
src_files = sorted(glob.glob(os.path.join(src_dir, "*.js")))
if not src_files:
    raise SystemExit("app/src 下没有前端源码文件")
app_js = "".join(open(f, encoding="utf-8").read() for f in src_files)
if "/*__APP_JS__*/" not in tpl:
    raise SystemExit("template 缺少 /*__APP_JS__*/ 占位")
tpl = tpl.replace("/*__APP_JS__*/", app_js)
if "/*__NOTICE__*/" not in tpl:
    raise SystemExit("前端源码缺少 /*__NOTICE__*/ 公告占位")
tpl = tpl.replace("/*__NOTICE__*/", json.dumps(NOTICE, ensure_ascii=False, separators=(",", ":")))
if "/*__NOTICE__*/" in tpl:
    raise SystemExit("发布物仍含未替换的公告占位")
_tpl, _n1 = re.subn(r'var VER = "[^"]*"', 'var VER = "%s"' % VERSION, tpl, count=1)
_tpl, _n2 = re.subn(r'(id="verTxt">)v[^<]*(</span>)', r'\g<1>v%s\g<2>' % VERSION, _tpl, count=1)
if _n1 != 1 or _n2 != 1:
    raise SystemExit("template 中找不到版本占位 (VER=%d, verTxt=%d)" % (_n1, _n2))
tpl = _tpl
html = tpl.replace("/*__DATA__*/", data)

site_dir = os.path.join(BASE, "site")
os.makedirs(site_dir, exist_ok=True)
open(os.path.join(site_dir, "index.html"), "w", encoding="utf-8").write(html)

# GitHub Pages：只发布客户端（不含 admin.html），放在 docs/ 便于用分支部署
docs_dir = os.path.join(BASE, "docs")
os.makedirs(docs_dir, exist_ok=True)
# 演示版：云接口有 Origin 白名单，跨域不可用，注入 DEMO 标记走本地存储
demo_html = html.replace("</head>", '<script>window.__DEMO__=true;</script>\n</head>', 1)
open(os.path.join(docs_dir, "index.html"), "w", encoding="utf-8").write(demo_html)
open(os.path.join(docs_dir, ".nojekyll"), "w", encoding="utf-8").write("")

# 各题库数据文件（懒加载）：先清掉上一版留下的旧库文件（例如已下架的 neike.json），
# 否则发布物里会残留 {"questions":[]} 的空壳，前端还会去加载它。
_want = {b["id"] + ".json" for b in banks_out}
for _d in (site_dir, docs_dir):
    _bd = os.path.join(_d, "banks")
    os.makedirs(_bd, exist_ok=True)
    for _stale in glob.glob(os.path.join(_bd, "*.json")):
        if os.path.basename(_stale) not in _want:
            os.remove(_stale)
            print("  stale bank removed: %s" % os.path.join(os.path.basename(_d), "banks", os.path.basename(_stale)))
    for _b in banks_out:
        _p = os.path.join(_bd, _b["id"] + ".json")
        open(_p, "w", encoding="utf-8").write(
            json.dumps({"questions": _b.get("questions") or []}, ensure_ascii=False, separators=(",", ":"))
        )
    # 考点标签索引（跨题库）：标签 -> {k: 类型, b: {题库: [题号...]}}，前端只在点开标签时才取
    open(os.path.join(_d, "tags.json"), "w", encoding="utf-8").write(
        json.dumps({"index": tag_index}, ensure_ascii=False, separators=(",", ":"))
    )

# PWA 资源（内测 Alpha）
_ver = re.search(r'var VER = "([^"]+)"', tpl)
APP_VER = _ver.group(1) if _ver else "1.0"
pwa_src = os.path.join(ROOT, "pwa")
PWA_FILES = ["manifest.json", "sw.js", "icon-192.png", "icon-512.png"]
SC = os.environ.get("ZYWKX_SHARE", "")   # 自建分支：不再默认带平台 sharecode
# sw.js 的后台预缓存清单：只有 site/（server.py 托管）有 admin.html 与后台图标，
# GitHub Pages 的 docs/ 里没有，塞进去只会让每次安装都打 404。
ADMIN_PRECACHE = ('["./admin.html" + QS, "./admin-icon-192.png" + QS, '
                  '"./admin-manifest.json" + QS]')
for _d in (site_dir, docs_dir):
    for _fn in PWA_FILES:
        _src = os.path.join(pwa_src, _fn)
        if not os.path.exists(_src):
            continue
        if _fn.endswith(".json"):
            _qs = ("?sharecode=" + SC) if SC else ""
            _txt = open(_src, encoding="utf-8").read().replace("__Q__", _qs)
            open(os.path.join(_d, _fn), "w", encoding="utf-8").write(_txt)
        elif _fn.endswith(".js"):
            _admin = (ADMIN_PRECACHE if _d == site_dir else "[]")
            _txt = (open(_src, encoding="utf-8").read()
                    .replace("__VER__", APP_VER)
                    .replace("$ADMIN", _admin))
            open(os.path.join(_d, _fn), "w", encoding="utf-8").write(_txt)
        else:
            shutil.copyfile(_src, os.path.join(_d, _fn))

# 管理后台 PWA 资源（仅 site/：admin.html 不进 GitHub Pages 的 docs/）
ADMIN_PWA_FILES = ["admin-manifest.json", "admin-icon-192.png", "admin-icon-512.png"]
for _fn in ADMIN_PWA_FILES:
    _src = os.path.join(pwa_src, _fn)
    if not os.path.exists(_src):
        raise SystemExit("缺少管理后台 PWA 资源: " + _src)
    if _fn.endswith(".json"):
        _qs = ("?sharecode=" + SC) if SC else ""
        _txt = open(_src, encoding="utf-8").read().replace("__Q__", _qs)
        open(os.path.join(site_dir, _fn), "w", encoding="utf-8").write(_txt)
    else:
        shutil.copyfile(_src, os.path.join(site_dir, _fn))

# 赞助开发者弹窗素材（懒加载：打开弹窗时才请求 sponsor/*.jpg，走 sharecode 查询参数）
sponsor_src = os.path.join(ROOT, "assets", "sponsor")
SPONSOR_FILES = ["wechat.jpg", "alipay.jpg", "mascot.jpg"]
for _fn in SPONSOR_FILES:
    _src = os.path.join(sponsor_src, _fn)
    if not os.path.exists(_src):
        raise SystemExit("缺少赞助弹窗素材: " + _src)
for _d in (site_dir, docs_dir):
    _sd = os.path.join(_d, "sponsor")
    os.makedirs(_sd, exist_ok=True)
    for _fn in SPONSOR_FILES:
        shutil.copyfile(os.path.join(sponsor_src, _fn), os.path.join(_sd, _fn))

LINK = os.environ.get("ZYWKX_LINK", "http://127.0.0.1:8080/")
launcher = """<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>中医外科学 · 抽题练习</title>
<style>
body{margin:0;min-height:100vh;display:grid;place-items:center;background:#f4f1ea;color:#241f19;
font-family:-apple-system,"PingFang SC","Microsoft YaHei",sans-serif;text-align:center;padding:24px}
.card{background:#fff;border:1px solid #e4ded1;border-radius:18px;padding:28px 24px;max-width:360px;box-shadow:0 8px 30px rgba(90,70,40,.07)}
.seal{width:42px;height:42px;border-radius:9px;background:#b23a2e;color:#fff;display:grid;place-items:center;
font-family:"Songti SC",serif;font-size:23px;margin:0 auto 14px}
h1{font-family:"Songti SC",serif;font-size:19px;margin:0 0 8px;font-weight:600}
p{font-size:13px;color:#5d5548;line-height:1.8;margin:0 0 18px}
a{display:inline-block;background:#b23a2e;color:#fff;text-decoration:none;padding:10px 22px;border-radius:10px;font-size:14px}
.note{font-size:11.5px;color:#918878;margin-top:14px;line-height:1.7}
</style>
</head>
<body>
<div class="card">
  <div class="seal">外</div>
  <h1>中医外科学 · 抽题练习</h1>
  <p>已升级为自建账号密码版，使用管理员发放的账号登录即可同步进度。</p>
  <a href="__LINK__">打开在线版</a>
  <div class="note">若页面没有自动跳转，请点击上方按钮；首次打开建议收藏该网址。</div>
</div>
<script>
setTimeout(function(){
  location.replace("__LINK__");
}, 400);
</script>
</body>
</html>
""".replace("__LINK__", LINK)

# ---- admin dashboard（多题库：QIDX 按题库分组，各库 id 可重复不冲突）----
qidx = {}
admin_banks = []
for _b in banks_out:
    _qs = _b.get("questions") or []
    qidx[_b["id"]] = {str(q["id"]): [q["no"], q["stem"].replace("【单选题】", "")[:44]] for q in _qs}
    admin_banks.append({"id": _b["id"], "name": _b["name"], "short": _b["short"], "seal": _b["seal"], "count": len(_qs)})
adm = open(os.path.join(ROOT, "admin_template.html"), encoding="utf-8").read()
if "/*__QIDX__*/" not in adm or "/*__BANKS__*/" not in adm:
    raise SystemExit("admin_template.html 缺少 /*__QIDX__*/ 或 /*__BANKS__*/ 占位")
adm = adm.replace("/*__QIDX__*/", json.dumps(qidx, ensure_ascii=False, separators=(",", ":")))
adm = adm.replace("/*__BANKS__*/", json.dumps(admin_banks, ensure_ascii=False, separators=(",", ":")))
if "/*__QIDX__*/" in adm or "/*__BANKS__*/" in adm:
    raise SystemExit("admin.html 仍含未替换占位")
open(os.path.join(site_dir, "admin.html"), "w", encoding="utf-8").write(adm)

# 动效演示页（纯静态，固定机位录屏用；不进 docs/ 的 GitHub Pages 演示站）
_md_src = os.path.join(ROOT, "motion_demo.html")
if os.path.exists(_md_src):
    shutil.copyfile(_md_src, os.path.join(site_dir, "motion-demo.html"))

out = os.path.join(BASE, "中医外科学-抽题练习.html")
open(out, "w", encoding="utf-8").write(launcher)

print("banks:", ", ".join("%s=%d" % (b["id"], len(b["questions"])) for b in banks_out))
# 发布物一致性校验：site/ 与 docs/ 必须都由当前源码生成且带当前版本号
for _d in (site_dir, docs_dir):
    _h = open(os.path.join(_d, "index.html"), encoding="utf-8").read()
    if ('var VER = "%s"' % VERSION) not in _h:
        raise SystemExit("发布物版本不一致: " + os.path.join(_d, "index.html"))
    if "/*__DATA__*/" in _h:
        raise SystemExit("发布物仍含未替换占位: " + _d)
print("version:", VERSION)
print("output:", out, round(os.path.getsize(out) / 1024), "KB")
