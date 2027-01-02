/* ---------- utils ---------- */
function esc(s){
  return String(s).replace(/[&<>"']/g, function(c){
    return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c];
  });
}
function shuffle(a){
  a = a.slice();
  for(var i=a.length-1;i>0;i--){ var j=Math.floor(Math.random()*(i+1)); var t=a[i]; a[i]=a[j]; a[j]=t; }
  return a;
}
var toastTimer = null;
function toast(msg){
  var el = document.getElementById("toast");
  el.textContent = msg; el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(function(){ el.classList.remove("show"); }, 1700);
}

/* ---------- state ---------- */
// 每个题库各自一份的字段（切换题库时整体替换）
var BANK_FIELDS = ["queue","used","cur","picked","revealed","passed","stats","totals","daily","qstats",
                   "mistakes","marks","memoDone","examHistory","review","tab","combo","bestCombo","updatedAt"];

function freshBankState(){
  return {
    queue: shuffle(QS.filter(function(q){ return !q.fimg; }).map(function(q){ return q.id; })),
    used: [], cur: null, picked: null, revealed: false, passed: false,
    stats: {answered: 0, correct: 0, passed: 0},
    totals: {practiced: 0, answered: 0, correct: 0, passed: 0},
    combo: 0, bestCombo: 0,
    daily: {}, qstats: {}, mistakes: {}, marks: {}, memoDone: {}, examHistory: [], review: null,
    tab: "banks", updatedAt: 0
  };
}
function freshState(){
  var id = DATA.defaultBank || (DATA.banks[0] && DATA.banks[0].id) || "";
  bindBankData(id);
  var bs = freshBankState();
  var out = { v: 2, rev: 0, activeBank: id, nickname: "", settings: normalizeSettings({}), ai: freshAiState(), banks: {} };
  out.banks[id] = bs;
  BANK_FIELDS.forEach(function(k){ out[k] = bs[k]; });
  return out;
}
function snapshotBank(){
  var o = {};
  BANK_FIELDS.forEach(function(k){ o[k] = st[k]; });
  return o;
}
function serializeState(){
  if(!st) return null;
  var banks = {};
  Object.keys(st.banks || {}).forEach(function(k){ banks[k] = st.banks[k]; });
  if(st.activeBank) banks[st.activeBank] = snapshotBank();
  return {
    v: 2,
    rev: Math.max(0, Number(st.rev) || 0),
    activeBank: st.activeBank,
    nickname: st.nickname,
    memoId: Math.max(0, Number(st.memoId) || 0),
    settings: st.settings,
    ai: normalizeAiState(st.ai),
    banks: banks
  };
}
var st = null;
function load(){
  try{
    var raw = localStorage.getItem(KEY);
    if(!raw) return null;
    var s = JSON.parse(raw);
    if(!s || typeof s !== "object") return null;
    return s;
  }catch(e){ return null; }
}
var _localWarned = false;
function persistLocal(){
  if(st.activeBank && st.banks) st.banks[st.activeBank] = snapshotBank();
  try{ localStorage.setItem(KEY, JSON.stringify(serializeState())); }
  catch(e){
    if(!_localWarned){
      _localWarned = true;
      toast("本地存储不可用，请登录以云端保存进度");
    }
  }
}
function save(){
  st.updatedAt = Date.now();
  persistLocal();
  schedulePush();
}

/* ---------- flow ---------- */
function srsDelay(stage){ return [1, 2, 4, 7, 15][Math.min(Number(stage) || 0, 4)] * 86400000; }
function bumpQ(id, ok){
  if(!st.qstats || typeof st.qstats !== "object") st.qstats = {};
  var r = st.qstats[id] || {a: 0, c: 0};
  r.a = (Number(r.a) || 0) + 1;
  if(ok) r.c = (Number(r.c) || 0) + 1;
  st.qstats[id] = r;
}
function markWrong(id, picked, passed){
  var prev = st.mistakes[id] || {};
  st.mistakes[id] = {
    picked: picked, passed: !!passed,
    ts: Date.now(), stage: 0, due: Date.now() + 86400000,
    n: (Number(prev.n) || 0) + 1
  };
}
function markRight(id){
  var m = st.mistakes[id];
  if(!m) return;
  var stage = (Number(m.stage) || 0) + 1;
  m.stage = stage;
  m.ts = Date.now();
  m.due = Date.now() + srsDelay(stage);
}
function dueMistakes(){
  if(!st.settings || !st.settings.srs) return [];
  var now = Date.now(), out = [];
  Object.keys(st.mistakes).forEach(function(k){
    var id = Number(k);
    if(!byId.has(id)) return;
    if(st.used.indexOf(id) >= 0) return;
    var m = st.mistakes[k];
    if((Number(m.due) || 0) <= now) out.push(id);
  });
  out.sort(function(a, b){ return (Number(st.mistakes[a].due) || 0) - (Number(st.mistakes[b].due) || 0); });
  return out;
}
/* ---------- 考试倒计时（v3.9.0：按题库各配一个考试日）---------- */
/* 默认值来自题库自身的考试安排：外科学 1/4、两套内科学 1/6。settings.examDates 里
   有值时按日期输入框的值为准，留空表示该库不显示倒计时。 */
var EXAM_DATE_DEFAULT = { waike: "2027-01-04", waike_xt: "2027-01-04", waike_xt_m: "2027-01-04", waike_new: "2027-01-04", waike_inc: "2027-01-04",
                          neike_xt: "2027-01-06", neike_xt_a2: "2027-01-06" };
function baseBankId(bankId){
  return String(bankId || st.activeBank || "").split("@")[0];   // 分库虚拟 id 归到父库
}
function examDateOf(bankId){
  var b = baseBankId(bankId);
  var m = (st.settings && st.settings.examDates) || {};
  if(typeof m[b] === "string") return m[b];          // 显式留空 = 该库不显示
  var legacy = (st.settings && st.settings.examDate) || "";
  if(legacy) return legacy;                          // 兼容旧的单一考试日
  return EXAM_DATE_DEFAULT[b] || "";
}
function examNameOf(bankId){
  var b = baseBankId(bankId);
  return (BANK_MAP[b] && BANK_MAP[b].name) || "考试";
}
function examDaysLeft(bankId){
  var v = examDateOf(bankId);
  if(!v) return null;
  var t = new Date(v + "T00:00:00").getTime();
  if(isNaN(t)) return null;
  var d = new Date(), today = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  return Math.round((t - today) / 86400000);
}
/* 今日到期的错题（不看本轮是否已练过，复习卡要的是真实待办量） */
function dueReview(){
  var now = Date.now(), out = [];
  Object.keys(st.mistakes || {}).forEach(function(k){
    var id = Number(k);
    if(!byId.has(id)) return;
    if((Number(st.mistakes[k].due) || 0) <= now) out.push(id);
  });
  out.sort(function(a, b){ return (Number(st.mistakes[a].due) || 0) - (Number(st.mistakes[b].due) || 0); });
  return out;
}
function reviewDue(){
  var ids = dueReview();
  if(!ids.length){ toast("今天没有到期要复习的题"); return; }
  st.review = {queue: shuffle(ids), total: ids.length, kind: "wrong", label: "今日复习", done: 0};
  st.tab = "practice";
  clearHist();
  save(); serveNext();
}
function bumpTotal(key, n){
  if(!st.totals || typeof st.totals !== "object") st.totals = {practiced:0, answered:0, correct:0, passed:0};
  st.totals[key] = (Number(st.totals[key]) || 0) + n;
  if(!st.daily || typeof st.daily !== "object") st.daily = {};
  var k = todayKey();
  if(!st.daily[k]) st.daily[k] = {practiced:0, answered:0, correct:0, passed:0};
  st.daily[k][key] = (Number(st.daily[k][key]) || 0) + n;
}
function newRound(keepMistakes){
  st.cram = null;                          // 冲刺视图是临时清单，重开一轮即作废
  var keepNick = st.nickname, keepSet = st.settings;
  var old = (st.banks && st.banks[st.activeBank]) || {};
  bindBankData(st.activeBank);
  var fresh = freshBankState();
  // 重开一轮只该清练习队列与作答统计，收藏/背题标记/打卡/累计/模考历史必须保留
  fresh.marks = old.marks || fresh.marks;
  fresh.memoDone = old.memoDone || fresh.memoDone;
  fresh.daily = old.daily || fresh.daily;
  fresh.totals = old.totals || fresh.totals;
  fresh.examHistory = old.examHistory || fresh.examHistory;
  if(keepMistakes) fresh.mistakes = old.mistakes || st.mistakes || {};
  st.banks[st.activeBank] = fresh;
  BANK_FIELDS.forEach(function(k){ st[k] = fresh[k]; });
  st.nickname = keepNick;
  st.settings = keepSet;
  st.tab = "practice";
  st.memoId = 0;
  clearHist();
  save();
  serveNext();
}

async function switchBank(id){
  if(!BANK_MAP[id]) return;
  var target = BANK_MAP[id];
  if(!(target.ready && target.count)){
    toast("这个题库还在准备中");
    return;
  }
  if(id === st.activeBank && st.tab !== "banks" && target.loaded){ render(); return; }
  var ok = await ensureBankData(id);
  if(!ok){ toast("题库加载失败，请检查网络后重试"); return; }
  if(st.activeBank && st.banks) st.banks[st.activeBank] = snapshotBank();
  bindBankData(id);                       // 数据已就绪，再切全局数据
  st.activeBank = id;
  if(!st.banks[id]) st.banks[id] = freshBankState();
  BANK_FIELDS.forEach(function(k){ st[k] = st.banks[id][k]; });
  if(st.tab === "banks") st.tab = "practice";
  st.memoId = 0;                          // 背题位置按题库计算，切库归零
  st.cram = null;                         // 冲刺清单里是本库题号，切库必须作废
  clearHist();                            // 跨题库的快照指向别的题号，不能留
  // 数据是后加载的：若队列为空且无历史，则补一份（跳过缺图题）
  if((!st.queue || !st.queue.length) && !(st.used && st.used.length)){
    st.queue = shuffle(QS.filter(function(q){ return !q.fimg; }).map(function(q){ return q.id; }));
  }
  if(st.cur == null && !st.review) serveNext();
  save();
  render();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function bankSummary(id){
  var b = st.banks && st.banks[id];
  var total = (BANK_MAP[id] && BANK_MAP[id].count) || 0;
  if(!b) return { practiced: 0, total: total, acc: 0, wrong: 0, last: 0 };
  var a = Number(b.stats && b.stats.answered) || 0;
  var c = Number(b.stats && b.stats.correct) || 0;
  return {
    practiced: Array.isArray(b.used) ? b.used.length : 0,
    total: total,
    acc: a ? Math.round(c / a * 100) : 0,
    wrong: b.mistakes ? Object.keys(b.mistakes).length : 0,
    last: Number(b.updatedAt) || 0
  };
}
/* 重置某个题库 / 分库的练习进度：清空已练、队列、正确率统计与错题本；
   与练习进度无关的收藏、打卡日历、累计数据、模考历史保留。
   返回重新排队后的题目数（题库未加载时为 0，切库时按需补队列）。 */
function resetBankProgress(id){
  var old = (st.banks && st.banks[id]) || {};
  var isActive = (id === st.activeBank);
  if(isActive) st.cram = null;             // 冲刺清单会被这道重置打乱，直接作废
  var bm = BANK_MAP[id];
  var qs = isActive ? QS : ((bm && bm.loaded && Array.isArray(bm.questions)) ? bm.questions : []);
  var fresh = freshBankState();
  fresh.queue = qs.length
    ? shuffle(qs.filter(function(q){ return !q.fimg; }).map(function(q){ return q.id; }))
    : [];
  fresh.marks = old.marks || fresh.marks;
  fresh.memoDone = old.memoDone || fresh.memoDone;
  fresh.daily = old.daily || fresh.daily;
  fresh.totals = old.totals || fresh.totals;
  fresh.examHistory = old.examHistory || fresh.examHistory;
  fresh.tab = isActive ? st.tab : "banks";
  if(!st.banks) st.banks = {};
  st.banks[id] = fresh;
  if(isActive){ BANK_FIELDS.forEach(function(k){ st[k] = fresh[k]; }); st.memoId = 0; clearHist(); }
  return fresh.queue.length;
}
/* ---------- 上一题回看（内存缓存，最多回退 5 题） ---------- */
var HIST_MAX = 5;
var histBack = [];      // 已离开题目的快照（含当时的作答状态），栈底最旧
var histFwd = [];       // 「上一题」回退后留下的快照，供「回到最新」回放
function snapNow(){
  if(!st || st.cur == null) return null;
  return { id: st.cur, picked: st.picked, pickedPad: st.pickedPad, revealed: st.revealed, passed: st.passed };
}
function trimHist(){
  while(histBack.length > HIST_MAX) histBack.shift();
  while(histFwd.length > HIST_MAX) histFwd.shift();
}
function clearHist(){
  histBack = []; histFwd = [];
}
function pushHist(sn){
  if(!sn) return;
  var last = histBack[histBack.length - 1];
  if(last && last.id === sn.id) return;   // 同一题不重复入栈
  histBack.push(sn);
  trimHist();
}
function applySnap(sn){
  clearAutoNext();
  st.cur = sn.id;
  st.picked = (typeof sn.picked === "number" || Array.isArray(sn.picked)) ? sn.picked : null;
  st.pickedPad = (Array.isArray(st.picked) && typeof sn.pickedPad === "number") ? sn.pickedPad : null;
  st.revealed = !!sn.revealed;
  st.passed = !!sn.passed;
  padSel = 0;
  // 回看只是看历史快照、没有新进度：只写本机，别触发无意义的云端 PUT
  try{ persistLocal(); }catch(e){}
  try{ console.log("[hist] 回看快照 id=" + sn.id + " revealed=" + !!sn.revealed + " pickedPad=" + st.pickedPad); }catch(e){}
  render();
  if(padRAF) padHighlight();
}
/* 回看只读缓存里的快照：不改已练题数、正确率与错题本 */
function goBack(){
  if(!histBack.length || st.cur == null) return false;
  navDir = -1;
  var here = snapNow();
  var sn = histBack.pop();
  histFwd.push(here); trimHist();
  applySnap(sn);
  return true;
}
function goForward(){
  if(!histFwd.length || st.cur == null) return false;
  navDir = 1;
  var here = snapNow();
  var sn = histFwd.pop();
  pushHist(here);
  applySnap(sn);
  return true;
}
function serveNext(){
  clearAutoNext();
  navDir = 1;
  pushHist(snapNow());          // 离开本题前把快照存进回看缓存
  st.picked = null; st.revealed = false; st.passed = false;
  padSel = 0;
  if(st.review){
    if(!st.review.queue.length){
      var rkDone = st.review.kind || "wrong";
      var rlDone = st.review.label;
      st.review = null; st.cur = null;
      st.tab = (rkDone === "topic") ? "me"
             : (rkDone === "single") ? "practice"
             : (rkDone === "marked") ? "marks" : "wrong";
      save(); render();
      if(rkDone === "topic") toast("「" + rlDone + "」专项完成");
      else if(rkDone === "single") toast("单题练习结束，继续刷题");
      else if(rkDone === "marked") toast("收藏题练习完成");
      else toast("错题重练完成");
      return;
    }
    st.cur = st.review.queue.pop();
    bumpTotal("practiced", 1);
  }else{
    var due = dueMistakes();
    if(due.length){
      st.cur = due[0];
      var qi = st.queue.indexOf(st.cur);
      if(qi >= 0) st.queue.splice(qi, 1);
      if(st.used.indexOf(st.cur) < 0) st.used.push(st.cur);
      bumpTotal("practiced", 1);
    }else{
      if(!st.queue.length){ st.cur = null; save(); render(); return; }
      st.cur = st.queue.pop();
      if(st.used.indexOf(st.cur) < 0) st.used.push(st.cur);
      bumpTotal("practiced", 1);
    }
  }
  save(); render();
}
/* ---------- 背题模式：按题号顺序翻题，直接给出正确选项与解析，不计正确率 ---------- */
function memoOrder(){
  var list = QS.filter(function(x){ return !x.fimg; });
  list.sort(function(a, b){ return (Number(a.no) || 0) - (Number(b.no) || 0); });
  return list;
}
function memoList(all){
  var list = memoOrder();
  if(!all && st.settings && st.settings.memoOnlyNew){
    var done = st.memoDone || {};
    var rest = list.filter(function(x){ return !done[x.id]; });
    if(rest.length) list = rest;      // 全部背过时不筛，避免空列表
  }
  return list.map(function(x){ return x.id; });
}
function memoIndex(){
  var ids = memoList();
  return (st && st.memoId != null) ? ids.indexOf(st.memoId) : -1;
}
function memoDoneCount(){
  // 口径要和分母 memoOrder().length 一致：只在「当前库存在且不缺图」的题里数，
  // 否则重置/换库后残留的旧标记会让「已背 x / 共 y」出现 x > y。
  var d = st.memoDone || {};
  return memoOrder().filter(function(x){ return !!d[x.id]; }).length;
}
function isMemoDone(id){
  return !!(st.memoDone && st.memoDone[id]);
}
/* 标记 / 取消「已背过」，只写 memoDone，不动练习数据 */
function toggleMemoDone(id){
  if(!st.memoDone || typeof st.memoDone !== "object") st.memoDone = {};
  var now = !st.memoDone[id];
  if(now) st.memoDone[id] = Date.now();
  else delete st.memoDone[id];
  save();
  return now;
}
/* 背过一题后：只看未背过时自动翻到下一题，否则原地保留 */
function memoDoneNext(id){
  var now = toggleMemoDone(id);
  var onlyNew = !!(st.settings && st.settings.memoOnlyNew);
  save(); render();
  if(now && onlyNew) memoGo(1);
}
/* 切换「只看未背过」筛选：当前题不在筛选结果里就顺延到第一道未背过的 */
function toggleMemoFilter(){
  st.settings.memoOnlyNew = !st.settings.memoOnlyNew;
  var ids = memoList();
  if(ids.length && ids.indexOf(st.memoId) < 0) st.memoId = ids[0];
  save(); render();
  toast(st.settings.memoOnlyNew ? "只看未背过的题" : "显示全部题目");
}
function memoGo(step){
  var ids = memoList();
  if(!ids.length) return false;
  navDir = step < 0 ? -1 : 1;
  var i = ids.indexOf(st.memoId);
  i = (i < 0) ? 0 : i + step;
  if(i < 0) i = 0;
  if(i >= ids.length) i = ids.length - 1;
  st.memoId = ids[i];
  clearAutoNext();
  save(); render();
  if(padRAF) padHighlight();
  return true;
}
/* 进入背题模式：定位到当前题（没有就从头），不动队列与作答状态 */
function memoOpen(){
  clearHist();
  var ids = memoList();
  if(ids.indexOf(st.memoId) < 0) st.memoId = (ids.indexOf(st.cur) >= 0) ? st.cur : (ids[0] || 0);
  st.settings.memo = true;
  clearAutoNext();
  save(); render();
}
function memoClose(){
  st.settings.memo = false;
  clearAutoNext();
  save(); render();
}
/* 背完这题：退出背题，把这道题放进单题练习真实作答一次 */
function memoQuizThis(){
  if(st.memoId == null) return;
  var id = st.memoId;
  st.settings.memo = false;
  reviewOne(id, "single");
}
/* 极速模式「答对自动下一题」：停留片刻展示判分与解析后再切题 */
var autoNextTimer = null;
var AUTO_NEXT_DELAY = 900;
function clearAutoNext(){
  if(autoNextTimer){ clearTimeout(autoNextTimer); autoNextTimer = null; }
}
function pick(idx){
  clearAutoNext();
  if(st.revealed || st.cur == null) return;
  var q = byId.get(st.cur);
  if(!q || !q.options) return;
  if(idx < 0 || idx >= q.options.length) return;
  if(qMulti(q)){
    // 多选：点击切换勾选，不做即时判分（极速模式对多选不生效，需手动提交）
    var arr = pickedArr(st.picked), at = arr.indexOf(idx);
    if(at >= 0) arr.splice(at, 1); else arr.push(idx);
    arr.sort(function(a, b){ return a - b; });
    st.picked = arr.length ? arr : null;
    st.pickedPad = arr.length ? idx : null;   // 胶囊跟最后一次点的那个选项
    save(); render();
    return;
  }
  st.picked = idx;
  if(st.settings && st.settings.instant){ submit(); return; }
  save(); render();
}
function submit(){
  if(st.cur == null || st.revealed || st.picked == null) return;
  var q = byId.get(st.cur);
  if(!q) return;
  if(qMulti(q) && pickedArr(st.picked).length < 2){
    try{ console.log("[multi] 少于 2 项拦截多选提交 id=" + st.cur + " n=" + pickedArr(st.picked).length); }catch(e){}
    toast("多选题请至少选择 2 项再提交");
    return;
  }
  var ok = ansEq(q, st.picked);
  st.revealed = true;
  markActive();
  st.combo = ok ? (Number(st.combo) || 0) + 1 : 0;
  if(st.combo > (Number(st.bestCombo) || 0)) st.bestCombo = st.combo;
  bumpTotal("answered", 1);
  if(ok) bumpTotal("correct", 1);
  bumpQ(q.id, ok);
  if(st.review){
    st.review.done = (st.review.done || 0) + 1;
    var rkSub = st.review.kind || "wrong";
    if(ok && rkSub === "wrong" && st.mistakes[q.id]) delete st.mistakes[q.id];
    if(!ok) markWrong(q.id, st.picked, false);
  }else{
    st.stats.answered++;
    if(ok){ st.stats.correct++; markRight(q.id); }
    else { markWrong(q.id, st.picked, false); }
  }
  save(); render();
  if(syncState === "error") requestSync(true);   // 上次同步失败：每次提交都再试一次
  if(ok) fireCombo(st.combo);
  if(ok && st.review && (st.review.kind || "wrong") === "wrong") toast("答对了，已移出错题本");
  maybeShowSponsor();   // 本日答题超过 100 题：弹一次赞助开发者弹窗
  // 极速模式 + 答对自动下一题：答对才自动跳，答错与「不会」仍停留看解析
  if(ok && st.settings && st.settings.instant && st.settings.autoNext){
    clearAutoNext();
    autoNextTimer = setTimeout(function(){ autoNextTimer = null; serveNext(); }, AUTO_NEXT_DELAY);
  }
}
function pass(){
  if(st.cur == null || st.revealed) return;
  var q = byId.get(st.cur);
  st.revealed = true; st.passed = true;
  markActive();
  st.combo = 0;
  bumpTotal("passed", 1);
  if(!st.review) st.stats.passed++;
  markWrong(q.id, null, true);
  save(); render();
  maybeShowSponsor();
}
function startReview(){
  var ids = Object.keys(st.mistakes).map(Number);
  if(!ids.length){ toast("错题本是空的"); return; }
  st.review = {queue: shuffle(ids), total: ids.length, kind: "wrong"};
  st.tab = "practice";
  clearHist();
  serveNext();
}
function reviewOne(id, kind){
  if(!byId.has(id)) return;
  st.review = {queue:[id], total:1, kind: kind || "wrong", single: true};
  st.tab = "practice";
  clearHist();
  serveNext();
}
