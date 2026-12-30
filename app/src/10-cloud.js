/* ---------- 自建服务：账号密码登录 + 进度同步（不依赖 WorkBuddy SDK） ---------- */
var currentUser = null, pushTimer = null;
var applyingRemote = false, syncState = "idle", syncBlocked = false, lastSyncAt = 0, syncBusy = false;
var retryTimer = null, retryCount = 0;

async function apiReq(method, path, body){
  var opt = { method: method, credentials: "same-origin", headers: {} };
  if(body !== undefined){
    opt.headers["Content-Type"] = "application/json";
    opt.body = JSON.stringify(body);
  }
  var res;
  try{
    res = await fetch(path, opt);
  }catch(e){
    var ne = new Error("网络异常");
    ne.network = true;
    throw ne;
  }
  var data = null;
  try{ data = await res.json(); }catch(e){}
  if(!res.ok){
    var err = new Error((data && (data.message || data.error)) || ("HTTP " + res.status));
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

function authEl(id){ return document.getElementById(id); }
function setAuthErr(msg){ var el = authEl("authErr"); if(el) el.textContent = msg || ""; }
function showAuth(){ var a = authEl("auth"); if(a) a.hidden = false; }
function hideAuth(){ var a = authEl("auth"); if(a) a.hidden = true; }

function displayName(u){
  if(!u) return "同学";
  if(u.name) return u.name;
  if(u.phone) return String(u.phone).replace(/^(\d{3})\d{4}(\d{4})$/, "$1****$2");
  if(u.email) return String(u.email).replace(/^(.).*(@.*)$/, "$1***$2");
  return "同学";
}
function renderUser(){
  if(!currentUser) return;
  var n = (st && st.nickname && st.nickname.trim()) ? st.nickname.trim() : displayName(currentUser);
  if(authEl("uname")) authEl("uname").textContent = n;
  if(authEl("uavatar")) authEl("uavatar").textContent = n.slice(0, 1);
}

function setSync(state, text){
  syncState = state;
  var box = authEl("syncBox"), txt = authEl("syncTxt");
  if(!box) return;
  box.className = "sync " + state;
  txt.textContent = text || (state === "saving" ? "同步中…" : state === "saved" ? "已同步" : state === "error" ? "同步失败" : "云端同步");
}

function normalizeSettings(raw){
  var s = (raw && typeof raw === "object") ? raw : {};
  var goal = Number(s.goal);
  if([10, 20, 30, 50].indexOf(goal) < 0) goal = 20;
  var t = s.wrongTopic, v = s.wrongSort, th = s.theme, fs = Number(s.fontScale);
  return {
    goal: goal,
    srs: !!s.srs,
    memo: !!s.memo,
    memoOnlyNew: !!s.memoOnlyNew,
    instant: !!s.instant,
    autoNext: !!s.autoNext,
    wrongTopic: (typeof t === "string") ? t : "",
    wrongSort: (v === "no" || v === "worst") ? v : "recent",
    theme: (th === "dark" || th === "auto") ? th : "light",
    /* v3.8.8 皮肤：非法 id 一律回落到默认皮肤，否则换设备会读到脏值 */
    skin: skinOf(s.skin),
    fontScale: (fs >= 0 && fs <= 2) ? fs : 1,
    pwaHinted: !!s.pwaHinted,
    examName: (typeof s.examName === "string") ? s.examName.slice(0, 20) : "",
    examDate: (function(){
      var v = String(s.examDate || "");
      if(!/^\d{4}-\d{2}-\d{2}$/.test(v)) return "";
      var d = new Date(v + "T00:00:00");
      if(isNaN(d.getTime())) return "";
      var pp = v.split("-");
      if(d.getFullYear() !== Number(pp[0]) || d.getMonth() + 1 !== Number(pp[1]) || d.getDate() !== Number(pp[2])) return "";
      return v;
    })(),
    /* v3.9.0 按题库的考试日：只接受题库 id 作键，值要么是合法日期要么空串 */
    examDates: (function(){
      var src = (s.examDates && typeof s.examDates === "object") ? s.examDates : {};
      var out = {};
      Object.keys(src).forEach(function(k){
        if(k.indexOf("@") >= 0) return;
        var v = String(src[k] == null ? "" : src[k]);
        if(v === ""){ out[k] = ""; return; }
        if(!/^\d{4}-\d{2}-\d{2}$/.test(v)) return;
        var d = new Date(v + "T00:00:00"), pp = v.split("-");
        if(isNaN(d.getTime())) return;
        if(d.getFullYear() !== Number(pp[0]) || d.getMonth() + 1 !== Number(pp[1]) || d.getDate() !== Number(pp[2])) return;
        out[k] = v;
      });
      return out;
    })(),
    markTopic: (typeof s.markTopic === "string") ? s.markTopic : "",
    markSort: (s.markSort === "no") ? "no" : "recent",
    /* v3.8.7 长列表分段渲染：已展开的条数随账号同步，未设置时按 50 条首屏 */
    wrongLimit: (Number(s.wrongLimit) >= WRONG_PAGE) ? Number(s.wrongLimit) : WRONG_PAGE,
    markLimit: (Number(s.markLimit) >= WRONG_PAGE) ? Number(s.markLimit) : WRONG_PAGE
  };
}

var _normLoose = false;
function idOK(id){ return _normLoose || byId.has(id); }
function normalizeBank(raw){
  var s = (raw && typeof raw === "object") ? raw : {};
  var stats = s.stats || {};
  var used = Array.isArray(s.used) ? s.used.filter(function(id){ return idOK(id); }) : [];
  var st2 = {
    answered: Number(stats.answered) || 0,
    correct: Number(stats.correct) || 0,
    passed: Number(stats.passed) || 0
  };
  var tm = s.totals || {};
  var totals = (s.totals && typeof s.totals === "object") ? {
    practiced: Math.max(Number(tm.practiced) || 0, used.length),
    answered: Math.max(Number(tm.answered) || 0, st2.answered),
    correct: Math.max(Number(tm.correct) || 0, st2.correct),
    passed: Math.max(Number(tm.passed) || 0, st2.passed)
  } : {
    practiced: used.length,
    answered: st2.answered,
    correct: st2.correct,
    passed: st2.passed
  };
  var daily = {};
  if(s.daily && typeof s.daily === "object"){
    Object.keys(s.daily).sort().slice(-60).forEach(function(k){
      var v = s.daily[k];
      if(v && typeof v === "object"){
        daily[k] = {
          practiced: Number(v.practiced) || 0,
          answered: Number(v.answered) || 0,
          correct: Number(v.correct) || 0,
          passed: Number(v.passed) || 0
        };
      }
    });
  }
  var mistakes = {};
  if(s.mistakes && typeof s.mistakes === "object"){
    Object.keys(s.mistakes).forEach(function(k){
      if(!idOK(Number(k))) return;
      var m = s.mistakes[k];
      if(!m || typeof m !== "object") return;
      var ts = Number(m.ts) || 0;
      mistakes[k] = {
        picked: (typeof m.picked === "number" || Array.isArray(m.picked)) ? m.picked : null,
        passed: !!m.passed,
        ts: ts,
        stage: Math.max(0, Number(m.stage) || 0),
        due: Number(m.due) || (ts ? ts + 86400000 : Date.now() + 86400000),
        n: Math.max(0, Number(m.n) || 0)
      };
    });
  }
  var qstats = {};
  if(s.qstats && typeof s.qstats === "object"){
    Object.keys(s.qstats).forEach(function(k){
      var v = s.qstats[k];
      if(v && typeof v === "object" && idOK(Number(k))){
        qstats[k] = { a: Math.max(0, Number(v.a) || 0), c: Math.max(0, Number(v.c) || 0) };
      }
    });
  }
  var marks = {};
  if(s.marks && typeof s.marks === "object"){
    Object.keys(s.marks).forEach(function(k){
      if(idOK(Number(k))) marks[k] = Number(s.marks[k]) || Date.now();
    });
  }
  var memoDone = {};
  if(s.memoDone && typeof s.memoDone === "object"){
    Object.keys(s.memoDone).forEach(function(k){
      if(idOK(Number(k)) && s.memoDone[k]) memoDone[k] = Number(s.memoDone[k]) || 1;
    });
  }
  var examHistory = [];
  if(Array.isArray(s.examHistory)){
    s.examHistory.slice(0, 20).forEach(function(h){
      if(!h || typeof h !== "object") return;
      examHistory.push({
        ts: Number(h.ts) || 0,
        score: Math.max(0, Math.min(100, Number(h.score) || 0)),
        correct: Math.max(0, Number(h.correct) || 0),
        total: Math.max(0, Number(h.total) || 0),
        unanswered: Math.max(0, Number(h.unanswered) || 0),
        usedMs: Math.max(0, Number(h.usedMs) || 0)
      });
    });
  }
  var tab = s.tab;
  if(["banks", "practice", "wrong", "marks", "exam", "me"].indexOf(tab) < 0) tab = "practice";
  return {
    queue: Array.isArray(s.queue) ? s.queue.filter(function(id){ return idOK(id); })
                                 : shuffle(QS.filter(function(q){ return !q.fimg; }).map(function(q){ return q.id; })),
    used: used,
    cur: (s.cur != null && idOK(s.cur)) ? s.cur : null,
    picked: (typeof s.picked === "number" || Array.isArray(s.picked)) ? s.picked : null,
    revealed: !!s.revealed,
    passed: !!s.passed,
    stats: st2,
    totals: totals,
    combo: Math.max(0, Number(s.combo) || 0),
    bestCombo: Math.max(0, Number(s.bestCombo) || 0),
    daily: daily,
    qstats: qstats,
    mistakes: mistakes,
    marks: marks,
    memoDone: memoDone,
    examHistory: examHistory,
    review: (s.review && Array.isArray(s.review.queue)) ? s.review : null,
    tab: tab,
    updatedAt: Number(s.updatedAt) || 0
  };
}

function migrateState(s){
  if(!s || typeof s !== "object") return null;
  if(s.banks && typeof s.banks === "object") return s;
  // 旧版：单题库字段直接放在顶层，迁移成 banks[默认库]
  var id = DATA.defaultBank || (DATA.banks[0] && DATA.banks[0].id) || "";
  if(!id) return null;
  var bs = {};
  BANK_FIELDS.forEach(function(k){ if(s[k] !== undefined) bs[k] = s[k]; });
  var out = { v: 2, rev: 0, activeBank: id, nickname: s.nickname, settings: s.settings, ai: normalizeAiState(s.ai), banks: {} };
  out.banks[id] = bs;
  return out;
}

function normalizeState(raw){
  var s = migrateState(raw);
  if(!s) return freshState();
  if(!s.banks || typeof s.banks !== "object") s.banks = {};
  Object.keys(s.banks).forEach(function(id){
    if(!BANK_MAP[id]){ delete s.banks[id]; return; }
    bindBankData(id);
    _normLoose = !(BANK_MAP[id] && BANK_MAP[id].loaded);
    s.banks[id] = normalizeBank(s.banks[id]);
    _normLoose = false;
  });
  if(!s.activeBank || !BANK_MAP[s.activeBank]){
    s.activeBank = DATA.defaultBank || (DATA.banks[0] && DATA.banks[0].id) || "";
  }
  if(s.activeBank && !s.banks[s.activeBank]){
    bindBankData(s.activeBank);
    _normLoose = !(BANK_MAP[s.activeBank] && BANK_MAP[s.activeBank].loaded);
    s.banks[s.activeBank] = normalizeBank({});
    _normLoose = false;
  }
  bindBankData(s.activeBank);
  if(s.activeBank) BANK_FIELDS.forEach(function(k){ s[k] = s.banks[s.activeBank][k]; });
  s.v = 2;
  s.rev = Math.max(0, Number(s.rev) || 0);
  s.nickname = (typeof s.nickname === "string") ? s.nickname.slice(0, 12) : "";
  s.memoId = Math.max(0, Number(s.memoId) || 0);
  s.settings = normalizeSettings(s.settings);
  s.ai = normalizeAiState(s.ai);
  return s;
}

function canSync(){
  return !!(currentUser && currentUser.id && currentUser.id !== "offline" && currentUser.id !== "demo");
}

/* 会话失效（401）：服务端明确说「请先登录」时，不能当网络故障反复重试，
   否则会停在假登录态一直刷「同步失败」。清掉登录态并回到登录页。 */
function handleSessionExpired(e){
  if(!e || e.status !== 401) return false;
  clearTimeout(pushTimer); pushTimer = null;
  // 会话过期后模考与冲刺的定时器还在跑，会继续 save()/render() 并反复打 401
  stopTransientTimers();
  if(retryTimer){ clearTimeout(retryTimer); retryTimer = null; }
  retryCount = 0;
  syncBlocked = true;
  if(currentUser){
    currentUser = null;
    clearInterval(restTimer);
    if(typeof AI_DEFAULT === "object" && AI_DEFAULT){ AI_DEFAULT.available = false; AI_SERVER_QUOTA = null; }
    setSync("error", "登录已过期");
    showAuth();
    setAuthErr("登录状态已过期，请重新登录");
    toast("登录状态已过期，请重新登录");
  }
  return true;
}
/* 停掉和当前会话绑定的临时定时器（模考倒计时、冲刺自动翻页） */
function stopTransientTimers(){
  try{ clearInterval(exTimer); exTimer = null; }catch(e){}
  try{ clearCramTimer(); }catch(e){}
}

async function pushNow(silent, force){
  if(!canSync()) return;
  clearTimeout(pushTimer); pushTimer = null;
  setSync("saving");
  var nick = (st.nickname && st.nickname.trim()) ? st.nickname.trim() : "";
  // baseRev = 本地进度所基于的云端版本号；服务器原子校验并 +1，不依赖可能滞后的读取
  var payload = { state: serializeState(), owner_name: nick || currentUser.name || null, baseRev: Number(st.rev) || 0 };
  try{
    var saved = false;
    try{
      var out = await apiReq("PUT", "/api/state", payload);
      st.rev = Number(out && out.rev) || (payload.baseRev + 1);
      saved = true;
    }catch(e){
      if(e.status === 409 && e.data && e.data.state){
        var remote = e.data.state;
        if(silent && !force){
          // 静默推送遇到 409 只是「云端有更新」，不是网络失败：标 conflict，别把状态写成「同步失败」
          setSync("conflict", "云端有更新");
          return;
        }
        if(!force){
          var useLocal = false;
          try{
            useLocal = confirm("云端有另一台设备的更新。\n\n确定：用本地进度覆盖云端\n取消：采用云端进度");
          }catch(e2){ useLocal = false; }
          if(!useLocal){
            applyRemoteState(remote);
            // 返回「采用云端」而不是 undefined：syncNow() 据此提示，别再说成「已同步到服务器」。
            try{ console.log("[sync] 409 冲突，用户选择采用云端进度 rev=" + (Number(remote.rev) || 0)); }catch(e3){}
            return "adopted";
          }
        }
        // 以冲突响应里的云端版本号为新基数直接覆盖
        payload.baseRev = Number(e.data.rev) || Number(remote.rev) || 0;
        payload.state = serializeState();
        var out2 = await apiReq("PUT", "/api/state", payload);
        st.rev = Number(out2 && out2.rev) || (payload.baseRev + 1);
        saved = true;
      }else{
        throw e;
      }
    }
    if(!saved) return "skipped";
    persistLocal();
    retryCount = 0;
    if(retryTimer){ clearTimeout(retryTimer); retryTimer = null; }
    setSync("saved");
    syncBlocked = false;
    lastSyncAt = Number(st.updatedAt) || 0;
    return "saved";
  }catch(e){
    if(handleSessionExpired(e)) return;
    setSync("error");
    if(!silent) console.warn("[sync] push failed", e && e.message ? e.message : e);
    scheduleRetry();
  }
}
function scheduleRetry(){
  if(retryTimer || retryCount >= 3) return;
  var delay = [2000, 5000, 10000][retryCount];
  retryCount++;
  retryTimer = setTimeout(function(){ retryTimer = null; pushNow(true); }, delay);
}
// 应用服务器状态（不触发上传）
function applyRemoteState(remote){
  applyingRemote = true;
  st = normalizeState(remote);
  // 拉回来的状态要保留云端时间戳：走 save() 会把它改成 now，本地时间就永久领先云端
  var remoteAt = Number(remote && remote.updatedAt) || 0;
  if(remoteAt) st.updatedAt = remoteAt;
  try{ persistLocal(); }catch(e){}
  applyingRemote = false;
  render();
  setSync("saved");
  lastSyncAt = Number(st.updatedAt) || 0;
  try{ console.log("[sync] 已采用云端进度 rev=" + (Number(st.rev) || 0) + " updatedAt=" + lastSyncAt); }catch(e){}
}
function schedulePush(){
  if(!canSync() || applyingRemote) return;
  clearTimeout(pushTimer);
  // 整份状态约 40KB，逐题推送在弱网下很浪费；4 秒内的连续作答合并成一次
  pushTimer = setTimeout(function(){ pushTimer = null; pushNow(); }, 4000);
}
// 上次同步失败时，提交答案就立刻再试一次（不等 4 秒防抖）
function requestSync(urgent){
  if(!canSync() || applyingRemote) return;
  clearTimeout(pushTimer);
  pushTimer = null;
  if(retryTimer){ clearTimeout(retryTimer); retryTimer = null; }
  if(urgent){ pushNow(true); return; }
  pushTimer = setTimeout(function(){ pushTimer = null; pushNow(); }, 4000);
}
async function syncNow(){
  if(!canSync()){ toast("登录后才能同步"); return; }
  if(syncBusy) return;
  syncBusy = true;
  syncBlocked = false;
  if(retryTimer){ clearTimeout(retryTimer); retryTimer = null; }
  var _sb = document.getElementById("btnSync");
  if(_sb) _sb.classList.add("busy");
  setSync("saving", "同步中…");
  try{
    var outcome = await pushNow(false);
    if(outcome === "adopted"){
      // 409 冲突时用户选了「采用云端进度」：云端没被覆盖，别提示「已同步到服务器」
      toast("已采用云端进度");
      return;
    }
    if(syncState !== "saved") throw new Error("push-failed");
    try{ console.log("[sync] 手动同步完成 rev=" + (Number(st.rev) || 0)); }catch(e4){}
    toast("已同步到服务器");
    pullRemote();          // 顺带检查服务器是否有更新版本
  }catch(e){
    setSync("error");
    toast("同步失败，请检查网络后重试");
  }finally{
    syncBusy = false;
    var _sb2 = document.getElementById("btnSync");
    if(_sb2) _sb2.classList.remove("busy");
  }
}
function flushPush(){
  if(!pushTimer) return;
  clearTimeout(pushTimer);
  pushTimer = null;
  try{ pushNow(true); }catch(e){}
}
document.addEventListener("visibilitychange", function(){
  if(document.visibilityState === "hidden") flushPush();
});
window.addEventListener("pagehide", flushPush);

async function syncOnLogin(){
  if(!canSync()) return;
  setSync("saving");
  try{
    var res = await apiReq("GET", "/api/state");
    var remote = res && res.state;
    syncBlocked = false;
    var rRev = remote ? (Number(remote.rev) || 0) : 0;
    var lRev = Number(st.rev) || 0;
    var cloudNewer = !!(remote && (rRev > lRev
      || (rRev === lRev && (Number(remote.updatedAt) || 0) > (Number(st.updatedAt) || 0))));
    if(cloudNewer){
      // 统一走 applyRemoteState：它会保留云端 updatedAt 并只写本机。
      // 这里以前直接 st = normalizeState(remote) + save()，save() 把 updatedAt 改成
      // Date.now()，本地时间就永久领先云端，之后每次都比不出「云端更新」。
      try{ console.log("[sync] 登录后采用云端进度 rev=" + rRev + " 本地 rev=" + lRev); }catch(e){}
      applyRemoteState(remote);
      toast("已同步云端进度");
    }else{
      await pushNow(true);
    }
  }catch(e){
    if(handleSessionExpired(e)) return;
    syncBlocked = true;
    setSync("error");
    console.warn("[sync] load failed", e && e.message ? e.message : e);
  }
}

async function pullRemote(){
  if(!canSync() || pushTimer) return;
  try{
    var res = await apiReq("GET", "/api/state");
    var remote = res && res.state;
    if(!remote) return;
    syncBlocked = false;
    var rRev = Number(remote.rev) || 0;
    var lRev = Number(st.rev) || 0;
    var rTime = Number(remote.updatedAt) || 0;
    var lTime = Number(st.updatedAt) || 0;
    var cloudNewer = rRev > lRev || (rRev === lRev && rTime > lTime);
    if(cloudNewer){
      if(lastSyncAt && lTime > lastSyncAt){
        var useRemote = false;
        try{
          useRemote = confirm("云端有更新的进度（可能来自另一台设备），本地也有尚未同步的改动。\n\n确定：采用云端进度（覆盖本地）\n取消：保留本地进度并上传（覆盖云端）");
        }catch(e){ useRemote = false; }
        if(!useRemote){
          syncBlocked = false;
          lastSyncAt = rTime;
          pushNow(false, true);
          return;
        }
      }
      applyRemoteState(remote);
    }
  }catch(e){ handleSessionExpired(e); }
}

/* ---------- auth actions ---------- */
function shapeUser(u){
  if(!u) return null;
  var username = u.username || u.id || "";
  return {
    id: u.id || username,
    username: username,
    name: u.name || u.displayName || username || "同学",
    mustChangePassword: !!u.mustChangePassword
  };
}

async function doLogin(){
  setAuthErr("");
  var u = (authEl("username").value || "").trim();
  var p = authEl("password").value || "";
  if(!u || !p){ setAuthErr("请输入账号和密码"); return; }
  var btn = authEl("btnLogin");
  btn.disabled = true; btn.textContent = "登录中…";
  try{
    var r = await apiReq("POST", "/api/user/login", { username: u, password: p });
    if(!r || !r.user) throw new Error("登录失败");
    btn.disabled = false; btn.textContent = "登录";
    authEl("password").value = "";
    await enterApp({ user: r.user });
  }catch(e){
    btn.disabled = false; btn.textContent = "登录";
    if(e && e.status === 401) setAuthErr("账号或密码不正确");
    else if(e && e.network) setAuthErr("无法连接服务器，请稍后重试");
    else setAuthErr((e && e.message) || "登录失败，请稍后重试");
  }
}

async function doLogout(){
  if(!currentUser) return;
  if(!confirm("退出登录？进度已保存在服务器，下次登录可继续。")) return;
  clearTimeout(pushTimer); pushTimer = null;
  stopTransientTimers();
  try{ await pushNow(true); }catch(e){}
  try{ await apiReq("POST", "/api/user/logout", {}); }catch(e){}
  currentUser = null;
  clearInterval(restTimer);
  if(typeof AI_DEFAULT === "object" && AI_DEFAULT){ AI_DEFAULT.available = false; AI_SERVER_QUOTA = null; }
  showAuth();
  setAuthErr("");
  toast("已退出登录");
}

async function restoreAuth(){
  try{
    var r = await apiReq("GET", "/api/user/me");
    return (r && r.user) ? { user: r.user } : null;
  }catch(e){
    if(e && e.status === 401) return null;
    throw e;
  }
}

async function submitUserPasswordChange(){
  if(!currentUser) return;
  var oldEl = authEl("pwOld"), newEl = authEl("pwNew"), newEl2 = authEl("pwNew2");
  var oldP = oldEl ? oldEl.value : "";
  var newP = newEl ? newEl.value : "";
  var newP2 = newEl2 ? newEl2.value : "";
  if(!oldP){ toast("请输入当前密码"); return; }
  if(newP.length < 6){ toast("新密码至少 6 位"); return; }
  if(newP !== newP2){ toast("两次输入的新密码不一致"); return; }
  var btn = authEl("btnPwdChange");
  if(btn){ btn.disabled = true; btn.textContent = "更新中…"; }
  try{
    var r = await apiReq("POST", "/api/user/change-password", { oldPassword: oldP, newPassword: newP });
    if(r && r.user) currentUser = shapeUser(r.user);
    else if(currentUser) currentUser.mustChangePassword = false;
    if(oldEl) oldEl.value = "";
    if(newEl) newEl.value = "";
    if(newEl2) newEl2.value = "";
    if(btn){ btn.disabled = false; btn.textContent = "更新密码"; }
    toast("密码已更新");
    save(); render();
  }catch(e){
    if(btn){ btn.disabled = false; btn.textContent = "更新密码"; }
    toast(e && e.message ? e.message : "修改失败，请稍后重试");
  }
}

function maybePromptPasswordChange(){
  if(DEMO || OFFLINE || !currentUser || !currentUser.mustChangePassword) return false;
  var m = document.getElementById("mPwd");
  if(!m) return false;
  m.hidden = false;
  return true;
}

function enterOffline(){
  try{ localStorage.setItem(USER_KEY, "offline"); }catch(e){}
  st = load();
  st = st ? normalizeState(st) : freshState();
  if(!st.updatedAt) st.updatedAt = Date.now();
  currentUser = { id: "offline", name: "离线同学" };
  hideAuth();
  renderUser();
  render();
  startRestTimer();
  var sy = document.getElementById("syncBox");
  if(sy) sy.innerHTML = '<span class="dot"></span><span>离线模式 · 进度仅存本机</span>';
  var lo = document.getElementById("btnLogout");
  if(lo) lo.style.display = "none";
  setTimeout(function(){ toast("离线模式：进度只存在这台设备"); }, 700);
  setTimeout(afterNickFlow, 420);
}

async function enterApp(session){
  if(!session || !session.user){ showAuth(); return; }
  var user = shapeUser(session.user);
  var uid = user.id || "";
  var last = null;
  try{ last = localStorage.getItem(USER_KEY); }catch(e){}
  if(last && uid && last !== uid){
    st = freshState();
    st.updatedAt = 0;
  }
  try{ if(uid) localStorage.setItem(USER_KEY, uid); }catch(e){}
  try{ localStorage.setItem(KEY, JSON.stringify(serializeState())); }catch(e){}
  currentUser = user;
  renderUser();
  // v3.8.7：先渲染界面再后台同步。原来 await syncOnLogin() 会把人挡在登录框前
  // 等 0.6~1.5 秒接口；现在界面立刻出现，进度同步完成后再刷一次。
  hideAuth();
  render();
  startRestTimer();
  try{ console.log("[perf] 首屏已渲染，云端同步转后台"); }catch(e){}
  Promise.resolve(syncOnLogin()).then(function(){
    render();
    try{ console.log("[perf] 云端同步完成，界面已刷新"); }catch(e){}
  }).catch(function(){});
  if(typeof refreshAiStatus === "function"){
    refreshAiStatus().then(function(){
      try{ console.log("[ai] 公共通道可用=" + (AI_DEFAULT && AI_DEFAULT.available)); }catch(e){}
      if(st.tab === "practice" || st.tab === "me") render();
    });
  }
  setTimeout(function(){
    if(needNickname()){ openNick(true); }
    else if(maybePromptPasswordChange()){ }
    else { afterNickFlow(); }
  }, 500);
}

/* auth bindings */
(function bindAuth(){
  if(authEl("btnLogin")) authEl("btnLogin").addEventListener("click", doLogin);
  if(authEl("btnLogout")) authEl("btnLogout").addEventListener("click", doLogout);
  if(authEl("password")) authEl("password").addEventListener("keydown", function(e){
    if(e.key === "Enter"){ e.preventDefault(); doLogin(); }
  });
  if(authEl("username")) authEl("username").addEventListener("keydown", function(e){
    if(e.key === "Enter"){ e.preventDefault(); var p = authEl("password"); if(p) p.focus(); }
  });
})();

/* v3.8.7：切回标签页拉云端进度做节流，60 秒内不重复请求 */
var lastPullAt = 0;
document.addEventListener("visibilitychange", function(){
  if(document.visibilityState !== "visible" || !currentUser) return;
  if(Date.now() - lastPullAt < 60000){
    try{ console.log("[perf] 切回标签页未满 60 秒，跳过云端拉取"); }catch(e){}
    return;
  }
  lastPullAt = Date.now();
  pullRemote();
});
