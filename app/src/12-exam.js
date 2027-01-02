/* ---------- 题目报错 ---------- */
var rpQid = null, rpType = "答案有误";
function openReport(id){
  var q = byId.get(id);
  if(!q) return;
  rpQid = id; rpType = "答案有误";
  gel("rpStem").textContent = "题库 " + q.no + " · " + q.stem.replace(/^\s*【[^】]*】\s*/, "").slice(0, 70);
  document.querySelectorAll("#rpTypes button").forEach(function(b){
    b.classList.toggle("on", b.dataset.t === rpType);
  });
  gel("rpText").value = "";
  gel("rpMsg").className = "fb-msg"; gel("rpMsg").textContent = "";
  var hint = gel("rpMailHint"), send = gel("rpSend");
  if(hint) hint.hidden = !OFFLINE;
  if(send) send.textContent = OFFLINE ? "通过邮件发送" : "提交报错";
  gel("mReport").hidden = false;
}
async function sendReport(){
  var q = byId.get(rpQid);
  if(!q) return;
  var msg = gel("rpMsg");
  msg.className = "fb-msg"; msg.textContent = "";
  if(OFFLINE){
    var _opts = q.options.map(function(o, i){ return LETTERS[i] + "．" + o; }).join("\n");
    var _sub = "【题目报错】题库 " + q.no + " · " + rpType;
    var _body = "类型：题目报错 · " + rpType + "\n题号：题库 " + q.no + "（id " + q.id + "）\n题干：" + q.stem
      + "\n选项：\n" + _opts + "\n题库答案：" + LETTERS[q.answer] + "．" + q.options[q.answer]
      + "\n说明：" + ((gel("rpText").value || "未填写").trim()) + "\n\n（来自离线版）";
    var _href = "mailto:dongzirui62@gszy.edu.cn?subject=" + encodeURIComponent(_sub) + "&body=" + encodeURIComponent(_body);
    msg.className = "fb-msg ok";
    msg.innerHTML = '已打开邮件应用，请发送至 <a href="' + _href + '" style="color:#8a6f45">dongzirui62@gszy.edu.cn</a>；若未弹出，请自行打开邮件客户端发送。';
    try{ location.href = _href; }catch(e){}
    return;
  }
  var btn = gel("rpSend"); btn.disabled = true; btn.textContent = "提交中…";
  try{
    var fd = new FormData();
    fd.append("类型", "题目报错 · " + rpType);
    fd.append("题号", "题库 " + q.no + "（id " + q.id + "）");
    fd.append("题干", q.stem);
    fd.append("题库答案", LETTERS[q.answer] + "．" + q.options[q.answer]);
    fd.append("说明", (gel("rpText").value || "未填写").trim());
    fd.append("昵称", st.nickname || "未设置");
    fd.append("_subject", "【题目报错】题库 " + q.no + " · " + rpType);
    fd.append("_template", "table");
    fd.append("_captcha", "false");
    var res = await fetch("https://formsubmit.co/ajax/dongzirui62@gszy.edu.cn", {
      method: "POST", headers: { "Accept": "application/json" }, body: fd
    });
    var data = null;
    try{ data = await res.json(); }catch(e){}
    if(data && (String(data.success) === "true" || /activat/i.test(String(data.message || "")))){
      msg.className = "fb-msg ok"; msg.textContent = "已提交，谢谢！";
      setTimeout(function(){ gel("mReport").hidden = true; }, 800);
    }else{
      msg.className = "fb-msg err"; msg.textContent = "提交失败，请稍后再试";
    }
  }catch(e){
    msg.className = "fb-msg err"; msg.textContent = "网络异常，请稍后再试";
  }
  btn.disabled = false; btn.textContent = "提交报错";
}

/* ---------- 模拟考试 ---------- */
var EXKEY = "zywkx_exam_v1";
// 模考存档按「账号 + 题库」隔离：换账号、换题库都不该看到别人的或别的库的卷子
var ex = null, exLoaded = false, exKeyCached = "";
var exTimer = null, exCount = 20, exDur = 20;

function exKey(){
  // 用稳定的账号标识（服务端 id 就是 username）：display_name 可改、可重名，
  // 用它当键会出现「两个学生串同一张卷」或「改名后卷子丢」。
  var cu = currentUser || {};
  var uid = cu.id || cu.username || cu.name || "guest";
  var bank = (st && st.activeBank) || "none";
  return EXKEY + "_" + uid + "_" + bank;
}
// 卷子里的题号必须都在当前题库：题库一切换旧卷子就无法渲染（byId 取不到题）
function examValid(){
  if(!ex || !Array.isArray(ex.ids) || !ex.ids.length) return false;
  if(String(ex.bank || "") !== String((st && st.activeBank) || "")) return false;
  for(var i = 0; i < ex.ids.length; i++){ if(!byId.has(ex.ids[i])) return false; }
  return true;
}
function loadEx(){
  exLoaded = true;
  ex = null;
  try{
    var v = JSON.parse(localStorage.getItem(exKey()) || "null");
    if(v && Array.isArray(v.ids) && v.ids.length && !v.submitted) ex = v;
  }catch(e){ ex = null; }
  if(!examValid()) ex = null;
}
function examSync(){
  var k = exKey();
  if(k !== exKeyCached){ exKeyCached = k; exLoaded = false; ex = null; }
  if(!exLoaded) loadEx();
  if(ex && !examValid()){
    // 题库已切换（或换号）：旧卷子作废，不清掉会拿旧题号去查当前 byId 直接报错
    try{ console.warn("[exam] 卷子不属于当前题库 " + ((st && st.activeBank) || "") + "，已作废"); }catch(e){}
    ex = null;
  }
}
// 交卷结果也落盘（刷新后还能看到刚交的卷子）；每答一题不写，靠 pagehide 兜底
function saveEx(){
  try{
    if(ex) localStorage.setItem(exKey(), JSON.stringify(ex));
    else localStorage.removeItem(exKey());
  }catch(e){}
}
window.addEventListener("pagehide", function(){
  if(exLoaded && ex && !ex.submitted){ saveEx(); }
});
function exFmt(ms){
  if(ms < 0) ms = 0;
  var m = Math.floor(ms / 60000), s = Math.floor(ms % 60000 / 1000);
  return (m < 10 ? "0" : "") + m + ":" + (s < 10 ? "0" : "") + s;
}
function startExam(count, dur){
  // 缺图题不能进试卷（作答时看不到图，等于必错）
  var ids = shuffle(QS.filter(function(q){ return !q.fimg; }).map(function(q){ return q.id; })).slice(0, count);
  if(!ids.length){
    // 题池为空（题库未加载完 / 全是缺图题）时不能进卷，否则第一次 tick 就崩
    try{ console.warn("[exam] 题池为空，已取消组卷 bank=" + st.activeBank); }catch(e){}
    ex = null;
    toast("当前题库还没有可用题目，请先回题库页选一个");
    return;
  }
  ex = { ids: ids, answers: {}, start: Date.now(), end: Date.now() + dur * 60000, idx: 0, submitted: false, dur: dur, bank: st.activeBank };
  try{ console.log("[exam] 开始考试 bank=" + st.activeBank + " 题量=" + ids.length + " 时长=" + dur + "min key=" + exKey()); }catch(e){}
  saveEx();
  render();
}
function ensureExTimer(){
  clearInterval(exTimer); exTimer = null;
  if(!ex || ex.submitted) return;
  exTimer = setInterval(tickExam, 1000);
  tickExam();
}
function tickExam(){
  if(!ex || ex.submitted){ clearInterval(exTimer); return; }
  var left = ex.end - Date.now();
  var el = gel("exTimer");
  if(el){
    el.textContent = exFmt(left);
    el.classList.toggle("warn", left < 5 * 60000);
  }
  if(left <= 0){
    clearInterval(exTimer);
    submitExam(true);
  }
}
function _examAnsText(q, picked){
  var arr = pickedArr(picked);
  if(!arr.length) return "未作答";
  return arr.map(function(i){ return LETTERS[i] + '．' + esc(q.options[i]); }).join('　');
}
function gradeExam(){
  var correct = 0, wrong = [], unanswered = 0;
  (ex.ids || []).forEach(function(id){
    var q = byId.get(id), a = ex.answers[id];
    if(!q){ console.warn("[exam] 题号不在当前题库 id=" + id + "，已跳过计分"); return; }
    if(a == null){ unanswered++; return; }
    if(ansEq(q, a)) correct++; else wrong.push(id);
  });
  return { correct: correct, wrong: wrong, unanswered: unanswered, total: (ex.ids || []).length };
}
function submitExam(auto){
  if(!ex || ex.submitted) return;
  var r = gradeExam();
  var used = Math.min(Date.now() - ex.start, ex.dur * 60000);
  bumpTotal("practiced", ex.ids.length);
  ex.ids.forEach(function(id){
    var q = byId.get(id), a = ex.answers[id];
    if(!q) return;                     // 题号失效时不能记错题，否则会污染错题本
    if(a == null){ bumpTotal("passed", 1); markWrong(id, null, true); }
    else if(ansEq(q, a)){ bumpTotal("answered", 1); bumpTotal("correct", 1); bumpQ(id, true); markRight(id); }
    else { bumpTotal("answered", 1); bumpQ(id, false); markWrong(id, a, false); }
  });
  ex.submitted = true;
  ex.result = { correct: r.correct, unanswered: r.unanswered, usedMs: used, total: r.total };
  if(!Array.isArray(st.examHistory)) st.examHistory = [];
  st.examHistory.unshift({
    ts: Date.now(),
    score: r.total ? Math.round(r.correct / r.total * 100) : 0,
    correct: r.correct, total: r.total, unanswered: r.unanswered, usedMs: used
  });
  if(st.examHistory.length > 20) st.examHistory.length = 20;
  st.combo = 0;
  clearInterval(exTimer); exTimer = null;
  save(); saveEx(); render();
  if(auto) toast("时间到，已自动交卷");
  else toast("已交卷");
  maybeShowSponsor();
}

function examHTML(){
  examSync();
  if(ex && ex.submitted) return examResultHTML();
  if(ex) return examRunHTML();

  var html = '<div class="card">'
    + '<div class="exam-top"><div class="exam-title">模拟考试</div><span class="pill">随机组卷</span></div>'
    + '<div class="exam-sub">从 ' + TOTAL + ' 道题中随机抽题，限时作答；交卷后统一判分并给出解析，错题自动进入错题本。</div>'
    + '<div class="sec" style="margin-top:18px">题量</div>'
    + '<div class="goal-opts" id="exCount">'
    +   [20, 50, 100].map(function(c){ return '<button type="button" data-c="' + c + '" class="' + (c === exCount ? 'on' : '') + '">' + c + ' 题</button>'; }).join("")
    + '</div>'
    + '<div class="sec" style="margin-top:16px">时长</div>'
    + '<div class="goal-opts" id="exDur">'
    +   [[20, '20 分钟'], [40, '40 分钟'], [60, '60 分钟']].map(function(d){
          return '<button type="button" data-d="' + d[0] + '" class="' + (d[0] === exDur ? 'on' : '') + '">' + d[1] + '</button>';
        }).join("")
    + '</div>'
    + '<div class="actions"><button class="btn primary" id="exStart" type="button">开始考试</button></div>'
    + '</div>';
  return html;
}

function examRunHTML(){
  var q = byId.get(ex.ids[ex.idx]);
  if(!q){
    // 卷子里出现当前题库没有的题号（切库/换号遗留）：直接作废，别让渲染抛错白屏
    try{ console.warn("[exam] 第 " + (ex.idx + 1) + " 题不在当前题库，卷子作废"); }catch(e){}
    ex = null; saveEx();
    return examHTML();
  }
  var picked = ex.answers[q.id];
  var answered = Object.keys(ex.answers).length;
  var stem = q.stem.replace(/^\s*【[^】]*】\s*/, "");
  var opts = "";
  for(var i = 0; i < q.options.length; i++){
    opts += '<div class="exam-opt' + (pickedHas(picked, i) ? " sel" : "") + '" data-exopt="' + i + '" role="button" tabindex="0">'
          +   '<span class="l">' + LETTERS[i] + '</span><span>' + esc(q.options[i]) + '</span></div>';
  }
  var sheet = ex.ids.map(function(id, i){
    var cls = "";
    if(ex.answers[id] != null) cls += " ans";
    if(i === ex.idx) cls += " cur";
    return '<button type="button" class="' + cls + '" data-exi="' + i + '">' + (i + 1) + '</button>';
  }).join("");

  return '<div class="card">'
    + '<div class="exam-top"><div class="exam-title">模拟考试</div><div class="exam-timer" id="exTimer">' + exFmt(ex.end - Date.now()) + '</div></div>'
    + '<div class="qmeta"><span class="pill">第 ' + (ex.idx + 1) + ' / ' + ex.ids.length + ' 题</span>'
    + '<span class="pill">已答 ' + answered + '</span>'
    + '<span class="pill' + (qMulti(q) ? ' hot' : '') + '">' + (qMulti(q) ? '多选题 · 可多选' : '单选题') + '</span>'
    + '<button class="linkbtn" id="exQuit" type="button">退出考试</button></div>'
    + offTag(q)
    + '<div class="stem">' + esc(stem) + '</div>'
    + '<div class="exam-opts">' + opts + '</div>'
    + '<div class="exam-nav"><button class="btn ghost" id="exPrev" type="button">上一题</button>'
    + '<button class="btn ghost" id="exNext" type="button">下一题</button></div>'
    + '<div class="sheet">' + sheet + '</div>'
    + '<div class="actions"><button class="btn primary" id="exSubmit" type="button">交卷</button></div>'
    + '</div>';
}

/* v3.9.0：按板块归因失分，点「练 10 题」直接生成该板块专项卷（startTopic 的 limit 参数） */
function examTopicRows(){
  var tot = {}, miss = {}, r = gradeExam();
  var bad = {};
  r.wrong.forEach(function(id){ bad[id] = 1; });
  ex.ids.forEach(function(id){
    var t = TOPIC_MAP[id];
    if(!t) return;
    tot[t] = (tot[t] || 0) + 1;
    if(bad[id] || ex.answers[id] == null) miss[t] = (miss[t] || 0) + 1;
  });
  return Object.keys(miss).map(function(t){
    var n = tot[t] || 1;
    return { name: t, miss: miss[t], total: n, rate: Math.round(miss[t] / n * 100) };
  }).sort(function(a, b){ return b.rate - a.rate || b.miss - a.miss; });
}
function examTopicHTML(){
  var rows = examTopicRows();
  if(!rows.length) return "";
  return '<div class="sec" style="margin:16px 0 6px">失分板块 <span>点右侧按钮直接练该板块 10 题</span></div>'
    + '<div class="radar-list">' + rows.map(function(r){
        return '<div class="rl-row"><span class="nm">' + esc(r.name) + '</span>'
          + '<span class="tr"><i style="width:' + (Number(r.rate) || 0) + '%"></i></span>'
          + '<span class="vv">错 ' + (Number(r.miss) || 0) + '</span>'
          + '<button class="go" type="button" data-drill="' + esc(r.name) + '">练 10 题</button></div>';
      }).join("") + '</div>';
}
function examResultHTML(){
  var r = gradeExam();
  var total = ex.ids.length;
  var score = total ? Math.round(r.correct / total * 100) : 0;
  var used = ex.result ? ex.result.usedMs : (Date.now() - ex.start);
  var wrongHtml = "";
  if(r.wrong.length){
    wrongHtml = r.wrong.map(function(id){
      var q = byId.get(id), a = ex.answers[id];
      if(!q) return "";                 // 题号失效：不渲染残缺条目
      return '<details class="witem"><summary><span class="qs">题库 ' + q.no + ' · '
        + esc(q.stem.replace(/^\s*【[^】]*】\s*/, "").slice(0, 40)) + '…</span><span class="arw">›</span></summary>'
        + '<div class="wbody"><div class="row">你的答案：<b style="color:var(--danger)">' + _examAnsText(q, a) + '</b></div>'
        + '<div class="row">正确答案：<b style="color:var(--green)">' + _examAnsText(q, qAns(q)) + '</b></div>'
        + (q.ex ? '<div class="ex" style="margin-top:10px"><div class="exh">解 析</div><div class="ext">' + q.ex + '</div></div>' : "")
        + '<div class="actions"><button class="btn ghost sm" data-exdrill="' + id + '">只练这题</button></div></div></details>';
    }).join("");
  }
  return '<div class="card">'
    + '<div class="exam-top"><div class="exam-title">考试结果</div><span class="pill">' + total + ' 题 · ' + exFmt(used) + '</span></div>'
    + '<div class="result-big">' + score + ' <small>分</small></div>'
    + '<div class="exam-sub">答对 ' + r.correct + ' 题 · 答错 ' + r.wrong.length + ' 题 · 未答 ' + r.unanswered + ' 题</div>'
    + '<div class="result-grid">'
    +   '<div><b>' + (r.correct) + '</b>答对</div>'
    +   '<div><b>' + (r.wrong.length) + '</b>答错</div>'
    +   '<div><b>' + r.unanswered + '</b>未答</div>'
    +   '<div><b>' + exFmt(used) + '</b>用时</div>'
    + '</div>'
    + (wrongHtml ? '<div class="wlist"><div class="sec" style="margin:12px 0 4px">错题回顾</div>' + wrongHtml + '</div>' : '<div class="shade">全对，漂亮。</div>')
    + (function(){
        var hist = st.examHistory || [];
        if(hist.length < 2) return "";
        return '<div class="sec" style="margin:14px 0 4px">历史成绩 <span>最近 ' + Math.min(hist.length, 8) + ' 次</span></div>'
          + '<div class="exh">' + hist.slice(0, 8).map(function(h){
              return '<div class="exh-row"><b>' + h.score + '</b>'
                + '<div class="exh-bar"><i style="width:' + h.score + '%"></i></div>'
                + '<small>' + h.total + ' 题 · ' + exFmt(h.usedMs) + '</small></div>';
            }).join("") + '</div>';
      })()
    + examTopicHTML()
    + '<div class="actions"><button class="btn ghost" id="exAgain" type="button">再考一次</button>'
    + '<button class="btn primary" id="exBack" type="button">返回练习</button></div>'
    + '</div>';
}

function bindExam(){
  if(!ex){
    var sc = gel("exStart");
    if(sc) sc.addEventListener("click", function(){ startExam(exCount, exDur); });
    document.querySelectorAll("#exCount button").forEach(function(b){
      b.addEventListener("click", function(){ exCount = Number(b.dataset.c); render(); });
    });
    document.querySelectorAll("#exDur button").forEach(function(b){
      b.addEventListener("click", function(){ exDur = Number(b.dataset.d); render(); });
    });
    return;
  }
  if(ex.submitted){
    var ag = gel("exAgain");
    if(ag) ag.addEventListener("click", function(){ ex = null; saveEx(); render(); });
    var bk = gel("exBack");
    if(bk) bk.addEventListener("click", function(){ st.tab = "practice"; save(); render(); });
    document.querySelectorAll("[data-exdrill]").forEach(function(b){
      b.addEventListener("click", function(){ reviewOne(Number(b.dataset.exdrill)); });
    });
    document.querySelectorAll("[data-drill]").forEach(function(b){
      b.addEventListener("click", function(){ startTopic(b.dataset.drill, 10); });
    });
    return;
  }
  document.querySelectorAll("[data-exopt]").forEach(function(el){
    el.addEventListener("click", function(){
      if(!ex || ex.submitted) return;
      var q = byId.get(ex.ids[ex.idx]);
      var i = Number(el.dataset.exopt);
      if(qMulti(q)){
        // 多选：点击切换勾选，全部取消视为未答
        var arr = pickedArr(ex.answers[q.id]), at = arr.indexOf(i);
        if(at >= 0) arr.splice(at, 1); else arr.push(i);
        arr.sort(function(a, b){ return a - b; });
        if(arr.length) ex.answers[q.id] = arr; else delete ex.answers[q.id];
      }else{
        ex.answers[q.id] = i;
      }
      saveEx(); render();
    });
  });
  var p = gel("exPrev");
  if(p) p.addEventListener("click", function(){ if(ex.idx > 0){ ex.idx--; saveEx(); render(); } });
  var n = gel("exNext");
  if(n) n.addEventListener("click", function(){ if(ex.idx < ex.ids.length - 1){ ex.idx++; saveEx(); render(); } });
  document.querySelectorAll("[data-exi]").forEach(function(b){
    b.addEventListener("click", function(){ ex.idx = Number(b.dataset.exi); saveEx(); render(); });
  });
  var sub = gel("exSubmit");
  if(sub) sub.addEventListener("click", function(){ if(confirm("确定交卷？交卷后不能再改。")) submitExam(false); });
  var qq = gel("exQuit");
  if(qq) qq.addEventListener("click", function(){
    if(confirm("退出考试？本次作答不会计入成绩。")){
      ex = null; saveEx(); clearInterval(exTimer); exTimer = null; render();
    }
  });
  ensureExTimer();
}

/* ---------- 自检（?selftest=1，供无头浏览器冒烟测试） ---------- */
window.__SELFTEST__ = /[?&]selftest=1/.test(location.search);
function runSelfTest(){
  var results = [];
  function ok(cond, name, detail){ results.push({ ok: !!cond, name: name, detail: (detail === undefined ? "" : String(detail)) }); }
  try{
    // 1) 元信息
    ok(Array.isArray(DATA.banks) && DATA.banks.length >= 2, "题库元信息 >= 2 个");
    ok(DATA.banks.every(function(b){ return b.id && typeof b.count === "number" && b.count > 0; }), "每个题库都有 id 与 count");
    ok(OFFLINE
       ? DATA.banks.every(function(b){ return Array.isArray(b.questions) && b.loaded === true; })
       : DATA.banks.every(function(b){ return b.questions === null && b.loaded === false; }),
       OFFLINE ? "题目数据内嵌（离线版初始已加载）" : "题目数据懒加载（初始为 null）");
    ok(DATA.banks.every(function(b){ return !b.units || b.units.reduce(function(s, u){ return s + (u.count || 0); }, 0) === b.count; }), "分库题量合计 = 题库题量");
    ok(UNIT_BANKS.length === DATA.banks.reduce(function(s, b){ return s + ((b.units && b.units.length) || 0); }, 0), "分库虚拟库注册数一致");
    // 2) 题库卡片（防「准备中」回归）
    st = freshState();
    var h = banksHTML();
    ok(!/class="bank off"/.test(h), "banksHTML 不把懒加载库误判为准备中");
    var clickable = (h.match(/data-bank="/g) || []).length;
    var readyN = DATA.banks.filter(function(b){ return b.ready && b.count; }).length;
    ok(clickable === readyN, "可点击卡片数 = 可进入库数", clickable + "/" + readyN);
    // 3) 序列化
    var ser = serializeState();
    ok(ser.v === 2 && !!ser.banks && !!ser.activeBank, "serializeState 结构");
    ok(ser.rev === 0, "新状态 rev 初始为 0");
    var _nr = normalizeState({ v: 2, rev: 7, activeBank: DATA.defaultBank, banks: {}, nickname: "x", settings: {} });
    ok(_nr.rev === 7, "normalizeState 保留 rev", _nr.rev);
    ok(!("used" in ser) && !("stats" in ser) && !("queue" in ser), "serializeState 顶层不重复题库字段");
    ok(JSON.stringify(ser).indexOf("apiKey") < 0 && JSON.stringify(ser).indexOf("sk-") < 0, "序列化不含 API Key");
    // 4) 旧数据迁移
    var old = { queue: [1, 2], used: [1], cur: 1, picked: null, revealed: false, passed: false,
      stats: {answered: 1, correct: 1, passed: 0}, totals: {practiced: 1, answered: 1, correct: 1, passed: 0},
      combo: 1, bestCombo: 2, daily: {}, qstats: {}, mistakes: {}, settings: {goal: 30, srs: true},
      tab: "practice", updatedAt: 123 };
    var mig = migrateState(old);
    ok(mig && mig.v === 2 && mig.banks && mig.banks[mig.activeBank], "旧单库数据迁移进 banks");
    ok(mig.banks[mig.activeBank].used[0] === 1 && mig.banks[mig.activeBank].tab === "practice", "迁移保留 used / tab");
    // 5) 未加载题目时读档不丢进度
    var n = normalizeState(old);
    ok(n.used.length === 1 && n.cur === 1 && n.settings.goal === 30, "未加载题目时读档保留进度");
    // 6) 设置归一化
    var ns = normalizeSettings({ examDate: "2026-13-99", markSort: "bad", goal: 999 });
    ok(ns.examDate === "" && ns.markSort === "recent" && ns.goal === 20, "非法设置被纠正");
    var ns2 = normalizeSettings({ examDate: "2026-12-20", markSort: "no", examName: "考研" });
    ok(ns2.examDate === "2026-12-20" && ns2.markSort === "no" && ns2.examName === "考研", "合法设置保留");
    // 7) 模考历史清洗 + 越界夹紧
    var nb = normalizeBank({ examHistory: [{ ts: 1, score: 120, total: 20 }, "bad", null] });
    ok(nb.examHistory.length === 1 && nb.examHistory[0].score === 100, "模考历史清洗与夹紧");
    // 8) 考试倒计时
    var td = new Date();
    st.settings.examDate = td.getFullYear() + "-" + ("0" + (td.getMonth() + 1)).slice(-2) + "-" + ("0" + td.getDate()).slice(-2);
    ok(examDaysLeft() === 0, "考试日当天倒计时为 0", examDaysLeft());
    st.settings.examDate = "2000-01-01";
    ok(examDaysLeft() < 0 && /已过/.test(examBannerHTML()), "过期考试显示已过");
    st.settings.examDate = "";
    // 8b) 按题库的考试日（v3.9.0）
    ok(examDateOf("waike") === "2027-01-04" && examDateOf("neike_xt") === "2027-01-06"
       && examDateOf("neike_xt@呼吸") === "2027-01-06", "按题库取考试日，分库归父库", examDateOf("neike_xt@呼吸"));
    var nx = normalizeSettings({ examDates: { waike: "2027-01-04", neike_xt: "2026-13-99", "a@b": "2027-01-01", neike_xt_a2: "" } });
    ok(nx.examDates.waike === "2027-01-04" && !("neike_xt" in nx.examDates) && !("a@b" in nx.examDates)
       && nx.examDates.neike_xt_a2 === "", "按库考试日只保留合法值");
    ok(typeof dueReview === "function" && typeof reviewDue === "function" && typeof dayBarHTML === "function",
       "今日复习与倒计时条存在");
    // 9) 汇总用 count
    ok(bankSummary(DATA.banks[0].id).total === DATA.banks[0].count, "bankSummary 的 total 来自 count");
    // 10) 收藏 / AI 体验额度与兑换码
    ok(typeof toggleMark === "function" && typeof allMarkIds === "function", "收藏函数存在");
    ok(!(AI_DEFAULT && (AI_DEFAULT.key || AI_DEFAULT.endpoint || AI_DEFAULT.model)),
       "前端不再硬编码公共 AI 密钥与端点");
    ok(aiReady() === false, "未配置自备 API 且未连接后端代理时 aiReady=false");
    // 11) v3.9.1：考点标签 / 冲刺视图 / AI 追问
    ok(typeof tagHTML === "function" && typeof openTagPanel === "function" && typeof tagJump === "function",
       "考点标签渲染与跨库跳转存在");
    ok(typeof cramPool === "function" && typeof cramHTML === "function" && typeof cramStart === "function",
       "冲刺 30 分钟视图存在");
    ok(typeof runAIFollow === "function", "AI 追问入口存在");
    ok(typeof runAICheck === "function" && typeof buildAiCheckPrompt === "function",
       "AI 题目自查入口存在");
    ok(aiCheckVerdict("结论：可能没问题\n理由一") === "ok"
       && aiCheckVerdict("结论：可能有问题\n题干缺前提") === "bad",
       "自查结论判定方向正确");
    ok(reviewQuitLabel() === "重练", "退出按钮文案兜底为重练");
    var _hay = document.documentElement.innerHTML;
    // 断言字符串本身会被打包进页面，必须拼接后再查，否则 instanceof 自己匹配自己（历史误报）
    ok(_hay.indexOf(["ag", "nes"].join("")) < 0 && _hay.indexOf(["c2", "st"].join("")) < 0,
       "页面源码不含硬编码公共 AI 通道信息");
    ok(aiOutGet("none:x") === "", "aiOutGet 未命中返回空");
    ok(offTag({ off: "妇科" }).indexOf("可能非本库题目") >= 0 && offTag({}) === "" ,
       "非本库题目标注只在 off 字段存在时显示");
    st.ai = freshAiState();
    var _aq = aiQuotaInfo();
    ok(_aq.used === 0 && _aq.limit === 10, "默认每日体验额度 10 题", _aq.limit);
    var _cons = 0;
    for(var _ci = 0; _ci < 12; _ci++){ if(aiQuotaConsume()) _cons++; }
    ok(_cons === 10 && aiQuotaInfo().used === 10 && !aiQuotaConsume(), "公共通道每日 10 次用尽后拦截", _cons);
    aiQuotaRefund("daily");
    ok(aiQuotaInfo().used === 9, "失败退还次数", aiQuotaInfo().used);
    st.ai = freshAiState();
    var _rdBad = redeemCode("not-a-code");
    ok(!_rdBad.ok, "无效兑换码被拒绝", _rdBad.msg);
    var _t0 = new Date();
    _t0.setDate(_t0.getDate() + ((4 - _t0.getDay() + 7) % 7));
    _t0.setHours(10, 0, 0, 0);
    var _rdThu = redeemCode("KFCV50 ", _t0);
    ok(_rdThu.ok && st.ai.boostDay === dateKey(_t0) && st.ai.boostLimit === 50, "kfcv50 周四生效，当日上限提升至 50", _rdThu.msg);
    ok(st.ai.redeems && st.ai.redeems.kfcv50 === _t0.getTime(), "按码记录兑换时间");
    st.ai.day = dateKey(_t0); st.ai.n = 7;
    ok(aiQuotaInfo(dateKey(_t0)).limit === 50 && aiQuotaInfo(dateKey(_t0)).left === 43, "兑换后当日上限 50 且已用次数保留", aiQuotaInfo(dateKey(_t0)).left);
    var _rdCool = redeemCode("kfcv50", new Date(_t0.getTime() + 2 * 3600 * 1000));
    ok(!_rdCool.ok && /冷却/.test(_rdCool.msg), "kfcv50 使用后 24 小时内冷却", _rdCool.msg);
    var _rdFri = redeemCode("kfcv50", new Date(_t0.getTime() + 25 * 3600 * 1000));
    ok(!_rdFri.ok && /仅限周四/.test(_rdFri.msg), "kfcv50 仅限周四使用", _rdFri.msg);
    var _rdNext = redeemCode("kfcv50", new Date(_t0.getTime() + 7 * 86400000));
    ok(_rdNext.ok, "kfcv50 冷却结束后的周四可再次兑换（总次数不限）", _rdNext.msg);
    // 规则表化：以后新增兑换码可各自定义星期/额度/冷却
    AI_REDEEM_CODES["__demo_code__"] = { limit: 30, weekdays: [], cooldown: 0 };
    var _rdAny = redeemCode("__DEMO_CODE__", new Date(_t0.getTime() + 25 * 3600 * 1000));
    delete AI_REDEEM_CODES["__demo_code__"];
    ok(_rdAny.ok && st.ai.boostLimit === 30, "新兑换码可按各自规则生效（不限星期/上限 30）", _rdAny.msg);
    st.ai = normalizeAiState({ lastRedeem: 123456 });
    ok(st.ai.redeems.kfcv50 === 123456 && !("lastRedeem" in st.ai), "旧 lastRedeem 字段迁移到兑换记录");
    // 哦鲸鲸：每位用户限兑一次，50% 得 10 次额外解析机会 / 50% 什么也没有
    st.ai = freshAiState();
    var _rand0 = Math.random;
    Math.random = function(){ return 0.2; };   // 命中概率区间
    var _whHit = redeemCode("哦鲸鲸", new Date(_t0.getTime() + 25 * 3600 * 1000));
    Math.random = _rand0;
    ok(_whHit.ok && _whHit.bonus === 10 && st.ai.bonus === 10, "哦鲸鲸命中：获得 10 次额外解析机会", _whHit.msg);
    var _whAgain = redeemCode("哦鲸鲸");
    ok(!_whAgain.ok && /仅可兑换一次/.test(_whAgain.msg), "哦鲸鲸每位用户仅可兑换一次", _whAgain.msg);
    st.ai = freshAiState();
    Math.random = function(){ return 0.8; };   // 未命中概率区间
    var _whMiss = redeemCode("哦鲸鲸", _t0);
    Math.random = _rand0;
    ok(_whMiss.ok && _whMiss.bonus === 0 && st.ai.bonus === 0 && /什么也没有发生/.test(_whMiss.msg), "哦鲸鲸未命中：什么也没有发生且机会已用掉", _whMiss.msg);
    ok(!redeemCode("哦鲸鲸", _t0).ok, "哦鲸鲸未命中后也不可再兑");
    // happynewyear：由服务端记账发放额外解析次数，本地路径一律不发放（改存档拿不到）
    st.ai = freshAiState();
    ok(AI_REDEEM_CODES.happynewyear && AI_REDEEM_CODES.happynewyear.server === true
       && AI_REDEEM_CODES.happynewyear.credits === 2027, "happynewyear 配置为服务端码 2027 次");
    var _hny = redeemCode("happynewyear", _t0);
    ok(!_hny.ok && /联网兑换/.test(_hny.msg), "happynewyear 不在本地发放次数", _hny.msg);
    ok(st.ai.bonus === 0 && !st.ai.redeems.happynewyear, "本地存档未因此多出次数");
    // 额外解析机会：当日额度用尽后消耗，生成失败可退还
    st.ai = freshAiState();
    st.ai.day = todayKey(); st.ai.n = 10; st.ai.bonus = 10;
    ok(aiQuotaInfo().totalLeft === 10 && aiQuotaConsume() === "bonus" && st.ai.bonus === 9 && st.ai.n === 10, "日额度用尽后消耗额外解析机会");
    aiQuotaRefund("bonus");
    ok(st.ai.bonus === 10, "失败退还额外解析机会");
    st.ai = freshAiState();
    // 11) 板块正则可用
    ok(TOPIC_RULES.every(function(r){ return r[1] instanceof RegExp; }), "板块正则均可编译");
    // 12) shuffle 保持长度
    ok(shuffle([1, 2, 3, 4, 5]).length === 5, "shuffle 保持长度");
    // 13) 更新公告与当前版本联动
    ok(UPDATE_NOTICE && UPDATE_NOTICE.version === VER && Array.isArray(UPDATE_NOTICE.items) && UPDATE_NOTICE.items.length > 0,
       "更新公告版本与 VER 一致且有条目", UPDATE_NOTICE && UPDATE_NOTICE.version);
    ok(typeof renderUpdateNotice === "function" && typeof showUpdate === "function", "更新公告渲染函数存在");
    // 14) 赞助开发者弹窗：本日答题超过 100 题触发一次
    ok(typeof maybeShowSponsor === "function" && typeof openSponsor === "function" && SPONSOR_THRESHOLD === 100, "赞助弹窗阈值 100 题");
    ok(typeof exKey === "function" && exKey().indexOf("zywkx_exam_v1_") === 0
       && exKey().indexOf(String(st.activeBank)) > 0, "模考存档按账号与题库隔离");
    var _tk = todayKey();
    st.daily[_tk] = { practiced: 100, answered: 0, correct: 0, passed: 0 };
    _sponsorShown = "";
    try{ localStorage.removeItem(sponsorFlagKey()); }catch(e){}
    maybeShowSponsor();
    ok(gel("mSponsor").hidden === true, "恰好 100 题不弹赞助窗");
    st.daily[_tk].practiced = 101;
    maybeShowSponsor();
    ok(gel("mSponsor").hidden === false && /101/.test(gel("spTitle").textContent), "超过 100 题弹出赞助弹窗", gel("spTitle").textContent);
    var _spImg = document.querySelector('[data-sp-img="wechat.jpg"]');
    ok(!!_spImg && (_spImg.getAttribute("src") || "").indexOf(OFFLINE ? "data:image/jpeg;base64," : "sponsor/wechat.jpg") === 0,
       OFFLINE ? "离线版赞助素材已内嵌" : "赞助素材按需加载（含 sharecode 查询）", _spImg ? (_spImg.getAttribute("src") || "").slice(0, 30) : "");
    gel("mSponsor").hidden = true;
    try{ localStorage.removeItem(sponsorFlagKey()); }catch(e){}
    // 15) 新增：答对自动下一题开关 + 重置题库进度入口
    ok(normalizeSettings({}).autoNext === false && normalizeSettings({ autoNext: true }).autoNext === true,
       "设置 autoNext 默认关闭、可开启");
    ok(typeof resetBankProgress === "function" && typeof resetHint === "function" && typeof resetBankOptions === "function",
       "重置题库进度函数存在");
    var _meH = meHTML();
    ok(_meH.indexOf('id="autoNextSwitch"') >= 0 && _meH.indexOf('id="resetBank"') >= 0 && /重置该题库进度/.test(_meH),
       "我的页含自动下一题开关与重置入口");
    // 16) 重置题库进度：清空练习进度与错题本，保留收藏
    st = freshState();
    var _rbid = st.activeBank;
    st.used = [1, 2]; st.stats.answered = 2; st.stats.correct = 1;
    st.mistakes = { 1: { picked: 0, passed: false, ts: 1, stage: 0, due: 1, n: 1 } };
    st.marks = { 3: 1 };
    st.banks[_rbid] = snapshotBank();
    ok(/已练 2 题/.test(resetHint(_rbid)), "重置提示显示当前已练题数", resetHint(_rbid).slice(0, 20));
    resetBankProgress(_rbid);
    ok(st.used.length === 0 && st.stats.answered === 0 && !Object.keys(st.mistakes).length,
       "重置清空已练 / 正确率 / 错题本");
    ok(Object.keys(st.marks).length === 1 && !!st.marks[3], "重置保留收藏");
    // 17) 极速模式 + 开关：答对自动切题；答错与一般模式不切
    var _st0 = window.setTimeout;
    var spyNext = function(){
      var cap = null;
      window.setTimeout = function(fn, ms){
        if(ms === AUTO_NEXT_DELAY){ cap = fn; return 0; }
        return _st0(fn, ms);
      };
      return function(){ window.setTimeout = _st0; return cap; };
    };
    // 自检时题库是懒加载的（QS 为空），这里临时注入三道假题驱动答题流程
    var _qs0 = QS, _total0 = TOTAL, _byId0 = byId;
    var _fake = [
      { id: 990001, no: 1, stem: "自检题 1", options: ["甲", "乙"], answer: 0, ex: "" },
      { id: 990002, no: 2, stem: "自检题 2", options: ["甲", "乙"], answer: 1, ex: "" },
      { id: 990003, no: 3, stem: "自检题 3", options: ["甲", "乙", "丙"], answer: 2, ex: "" }
    ];
    st = freshState();
    QS = _fake; TOTAL = _fake.length;
    byId = new Map(_fake.map(function(q){ return [q.id, q]; }));
    st.queue = _fake.map(function(q){ return q.id; });
    st.settings = normalizeSettings({ instant: true, autoNext: true });
    serveNext();
    var _cur0 = st.cur, _q0 = byId.get(_cur0);
    var _stop0 = spyNext();
    pick(_q0.answer);
    var _cap0 = _stop0();
    ok(st.revealed === true && st.picked === _q0.answer, "极速模式点选即判分");
    ok(typeof _cap0 === "function", "极速模式答对后安排了自动切题");
    if(typeof _cap0 === "function") _cap0();
    ok(st.cur !== _cur0 && st.cur != null, "自动切题后已换下一题", String(st.cur));
    var _cur1 = st.cur, _q1 = byId.get(_cur1);
    var _stop1 = spyNext();
    pick((_q1.answer + 1) % _q1.options.length);
    var _cap1 = _stop1();
    ok(!_cap1 && st.cur === _cur1 && st.revealed, "答错不自动切题，停留看解析");
    st.settings = normalizeSettings({ instant: false, autoNext: true });
    serveNext();
    var _cur2 = st.cur, _q2 = byId.get(_cur2);
    var _stop2 = spyNext();
    pick(_q2.answer);
    submit();
    var _cap2 = _stop2();
    ok(!_cap2 && st.cur === _cur2 && st.revealed && st.picked === _q2.answer, "一般模式答对不自动切题");
    // 18) 手柄控制开着但没连手柄时，render/自检不得把 A 选项画成选中高亮
    setGamepadPref(true);          // 模拟此前开过手柄控制
    st.queue = _fake.map(function(q){ return q.id; });
    serveNext();
    padRAF = 1;                    // 模拟手柄轮询循环还在跑
    padHighlight();
    ok(document.querySelectorAll("#view .opt.pad").length === 0, "未连手柄时不把 A 选项标成高亮");
    ok(document.querySelectorAll("#view .opt.sel").length === 0, "未作答时不出现选中态");
    padRAF = 0;
    setGamepadPref(false);
    // 19) 上一题回看：读内存缓存，恢复作答状态且不改已练题数/统计
    clearHist();
    st = freshState();
    QS = _fake; TOTAL = _fake.length;
    byId = new Map(_fake.map(function(q){ return [q.id, q]; }));
    st.settings = normalizeSettings({ instant: false, autoNext: false });
    st.tab = "practice";
    st.queue = [990002, 990001];
    serveNext();
    var _rb1 = st.cur, _rq1 = byId.get(_rb1);
    pick(_rq1.answer); submit();
    serveNext();
    var _usedN = st.used.length, _ansN = st.stats.answered;
    var _rb2 = st.cur;
    ok(_rb2 !== _rb1, "回看：已换到下一题", String(_rb2));
    ok(goBack() === true && st.cur === _rb1, "回看：上一题回到刚才那道");
    ok(st.revealed === true && st.picked === _rq1.answer, "回看：恢复当时的作答与判分");
    ok(st.used.length === _usedN && st.stats.answered === _ansN, "回看：不改已练题数与作答统计");
    ok(goForward() === true && st.cur === _rb2, "回看：可回到最新一题");
    // 20) 回看缓存最多 5 题
    clearHist();
    st = freshState();
    QS = _fake; TOTAL = _fake.length;
    byId = new Map(_fake.map(function(q){ return [q.id, q]; }));
    st.settings = normalizeSettings({ instant: false, autoNext: false });
    st.tab = "practice";
    st.queue = [990001, 990002, 990003, 990001, 990002, 990003, 990001, 990002];
    for(var _ri = 0; _ri < 8; _ri++) serveNext();
    ok(histBack.length === HIST_MAX, "回看缓存只保留 5 条", "len=" + histBack.length);
    var _nBack = 0;
    for(var _rj = 0; _rj < 7; _rj++){ if(goBack()) _nBack++; }
    ok(_nBack === HIST_MAX, "回看最多回退 5 题", "n=" + _nBack);
    ok(document.getElementById("btnBack") != null, "答题页渲染出「上一题」按钮");
    // 21) 背题模式：标出正确答案、按题号翻题、不改练习进度
    clearHist();
    st = freshState();
    QS = _fake; TOTAL = _fake.length;
    byId = new Map(_fake.map(function(q){ return [q.id, q]; }));
    st.settings = normalizeSettings({ memo: true });
    st.tab = "practice";
    st.memoId = 0;
    render();
    ok(!!st.settings.memo, "背题模式开关已归一化");
    ok(document.querySelectorAll("#view .opt.ok").length === 1, "背题模式标出 1 个正确答案");
    ok(document.getElementById("btnMemoNext") != null && document.getElementById("btnSubmit") == null, "背题页有「下一题」且无提交按钮");
    var _muN = st.used.length, _maN = st.stats.answered;
    var _mmN = Object.keys(st.mistakes).length, _mcN = st.cur, _miN = st.memoId;
    memoGo(1);
    ok(st.memoId !== _miN, "背题模式可翻到下一题");
    memoGo(-1);
    ok(st.memoId === _miN, "背题模式可翻回上一题");
    ok(st.used.length === _muN && st.stats.answered === _maN && st.cur === _mcN
       && Object.keys(st.mistakes).length === _mmN, "背题模式不改练习进度与统计");
    // 21.5) 多选题：点选只切换勾选、必须选全才判对、漏选算错
    clearHist();
    st = freshState();
    var _mq = { id: 991001, no: 1, stem: "多选自检", options: ["甲", "乙", "丙", "丁"], answer: 0, ans: [0, 2], multi: 1, ex: "" };
    var _ms = { id: 991002, no: 2, stem: "单选自检", options: ["甲", "乙"], answer: 1, ex: "" };
    QS = [_mq, _ms]; TOTAL = 2;
    byId = new Map(QS.map(function(q){ return [q.id, q]; }));
    st.tab = "practice"; st.queue = []; st.cur = _mq.id; st.picked = null; st.revealed = false;
    ok(qMulti(_mq) && !qMulti(_ms), "多选题识别：带 ans 数组才算多选");
    pick(0); pick(2);
    ok(Array.isArray(st.picked) && st.picked.length === 2 && !st.revealed, "多选点选只切换勾选，不提前判分");
    submit();
    ok(st.revealed && !st.mistakes[_mq.id], "多选选全（A、C）判对");
    st.revealed = false; st.picked = [0];
    ok(!ansEq(_mq, st.picked), "多选漏选算错");
    render();
    ok(document.getElementById("btnSubmit") && document.getElementById("btnSubmit").disabled, "多选只选 1 项提交按钮禁用");
    submit();
    ok(!st.revealed, "多选只选 1 项 submit() 直接拦截不判错");
    st.pickedPad = 0;
    var _snapM = snapNow();
    st.picked = [0, 2]; st.pickedPad = 2;
    applySnap(_snapM);
    ok(st.pickedPad === 0 && Array.isArray(st.picked) && st.picked.length === 1, "回看快照恢复多选胶囊下标 pickedPad");
    st.picked = [0, 2]; render();
    ok(document.getElementById("btnSubmit") && !document.getElementById("btnSubmit").disabled, "多选选满 2 项提交按钮可用");
    ok(ansEq(_ms, 1) && !ansEq(_ms, [1, 0]), "单选判分口径不变");
    // 恢复自检用的假题库上下文，后面的分组仍然基于 _fake 三题
    st = freshState();
    QS = _fake; TOTAL = _fake.length;
    byId = new Map(_fake.map(function(q){ return [q.id, q]; }));
    st.tab = "practice";
    // 22) 已背过标记 + 只看未背过筛选
    st.settings = normalizeSettings({ memo: true, memoOnlyNew: true });
    st.memoDone = {};
    st.memoId = _fake[0].id;
    ok(memoList().length === 3, "未标记时筛选后仍是 3 题");
    toggleMemoDone(_fake[0].id);
    ok(isMemoDone(_fake[0].id) && memoDoneCount() === 1, "标记已背过写入 memoDone");
    ok(memoList().length === 2 && memoList().indexOf(_fake[0].id) < 0, "只看未背过会过滤已背的题");
    render();
    ok(document.getElementById("btnMemoDone") != null && document.getElementById("btnMemoFilter") != null, "背题页有标记与筛选按钮");
    toggleMemoDone(_fake[0].id);
    ok(!isMemoDone(_fake[0].id) && memoList().length === 3, "再次点击可取消已背过");
    st.settings.memo = false;
    clearHist();
    QS = _qs0; TOTAL = _total0; byId = _byId0;
  }catch(e){
    results.push({ ok: false, name: "未捕获异常: " + (e && e.message ? e.message : e), detail: "" });
  }
  var fails = results.filter(function(r){ return !r.ok; });
  var passN = results.length - fails.length;
  var text = results.map(function(r){ return (r.ok ? "PASS " : "FAIL ") + r.name + (r.detail ? " (" + r.detail + ")" : ""); }).join("\n");
  window.__SELFTEST_RESULT__ = { total: results.length, pass: passN, fail: fails.length, results: results };
  document.title = (fails.length ? "SELFTEST-FAIL " : "SELFTEST-PASS ") + passN + "/" + results.length;
  var pre = document.createElement("pre");
  pre.id = "selftest";
  pre.textContent = text;
  document.body.appendChild(pre);
}

/* ---------- boot ---------- */
(async function boot(){
  if(window.__SELFTEST__){ runSelfTest(); return; }
  document.getElementById("totalTxt").textContent = TOTAL;
  var vt = document.getElementById("verTxt"); if(vt) vt.textContent = "v" + VER;
  applyAppearance();
  watchSystemTheme();
  st = load();
  st = st ? normalizeState(st) : freshState();
  if(!st.updatedAt) st.updatedAt = 0;
  st.tab = "banks";   // 懒加载：首屏停在题库选择，点「进入」再加载该库
  if(OFFLINE){
    // 离线单文件版：不登录，进度只存本机 localStorage
    try{ document.documentElement.classList.add("offline"); }catch(e){}
    document.title = "医学题库 · 抽题练习（离线版）";
    var at = document.getElementById("appTitle"); if(at) at.textContent = "离线题库 · 抽题";
    var vt2 = document.getElementById("verTxt"); if(vt2) vt2.textContent = "v" + VER + " · 离线版";
    currentUser = { id: "offline", name: "离线同学" };
    hideAuth();
    renderUser();
    render();
    startRestTimer();
    var lo2 = document.getElementById("btnLogout"); if(lo2) lo2.style.display = "none";
    setTimeout(afterNickFlow, 500);
    return;
  }
  if(DEMO){
    // GitHub Pages 演示版：纯本地存储
    currentUser = { id: "demo", name: "演示同学" };
    hideAuth();
    renderUser();
    render();
    startRestTimer();
    var lo = document.getElementById("btnLogout");
    if(lo) lo.style.display = "none";
    var sy = document.getElementById("syncBox");
    if(sy) sy.innerHTML = '<span class="dot saved"></span><span>演示模式 · 进度仅存本机</span>';
    setTimeout(afterNickFlow, 500);
    return;
  }
  setAuthErr("");
  var session = null;
  try{
    session = await restoreAuth();
  }catch(e){
    setAuthErr("无法连接服务器，请检查网络后刷新重试");
    showAuth();
    return;
  }
  if(session && session.user){ await enterApp(session); return; }
  showAuth();
})();
