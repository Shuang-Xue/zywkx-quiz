/* ---------- 每日战报 / 休息提醒 / 连对 ---------- */
var TIPS = [
  "错题本不是收藏夹，隔天再翻一遍才算真的收下。",
  "连对很爽，但别为了连对跳过不会的题——那才是提分点。",
  "有头疽遇到消渴患者，先想到内陷，基本不会被考倒。",
  "记住方剂不如记住证型，证型对了，方子会自己浮出来。",
  "丹毒发于下肢多为湿热，发于头面多为风热，部位就是提示。",
  "不会的题点「不会」不丢人，蒙对了才容易留坑。",
  "每天 20 题、连做 7 天，比周末突击 200 题更扛用。",
  "看到「不属」「错误的是」先圈出来，选项往往就差一个字。",
  "疥疮夜里痒得凶，考试也爱考它「夜间剧痒」这个点。",
  "刷完一轮别急着开新轮，先把错题本过一遍，收益最高。",
  "眼睛累了就看看远处，20 秒也够，别硬扛。",
  "把易混的两个病名写在便签上，比反复刷题记得牢。"
];
var REST_TIPS = [
  "起身接杯水，顺便把刚才错的题在脑子里过一遍。",
  "肩颈比分数更需要照顾，转两圈再回来。",
  "闭眼 20 秒，比硬撑着多看十道题更划算。",
  "刷题是长跑，不是冲刺，节奏稳住最重要。"
];

function gel(id){ return document.getElementById(id); }
function dateKey(d){
  return d.getFullYear() + "-" + ("0" + (d.getMonth() + 1)).slice(-2) + "-" + ("0" + d.getDate()).slice(-2);
}
function todayKey(){ return dateKey(new Date()); }
function pickTip(arr){ return arr[Math.floor(Math.random() * arr.length)]; }

function maybeShowDaily(){
  if(!currentUser) return;
  var uid = currentUser.id || "guest";
  var today = todayKey();
  var flag = "zywkx_pop_" + uid + "_" + today;
  try{ if(localStorage.getItem(flag) === "1") return; }catch(e){}
  try{ localStorage.setItem(flag, "1"); }catch(e){}

  var yKey = dateKey(new Date(Date.now() - 86400000));
  var d = (st.daily && st.daily[yKey]) || {practiced:0, answered:0, correct:0, passed:0};
  var acc = d.answered ? Math.round(d.correct / d.answered * 100) : 0;
  var verdict;
  if(!d.practiced) verdict = "昨天没有练习记录。休息也是战术，今天补两题热热身？";
  else if(acc >= 80) verdict = "昨天稳得有点不像话，这个正确率可以拿去炫耀了。";
  else if(acc >= 60) verdict = "节奏不错，错的那几题正好是今天的突破口。";
  else if(acc >= 40) verdict = "有点起伏，但每道错题都在帮你划重点。";
  else verdict = "昨天手感一般，今天从错题本开刀最划算。";

  gel("mDailyTitle").textContent = "昨天 · " + Number(yKey.slice(5, 7)) + " 月 " + Number(yKey.slice(8, 10)) + " 日";
  gel("mDailyBig").innerHTML = (Number(d.practiced) || 0) + " <small>题</small>";
  var line = d.practiced
    ? "作答 " + d.answered + " 题 · 答对 " + d.correct + " 题 · 正确率 " + (d.answered ? acc + "%" : "—") + (d.passed ? " · 不会 " + d.passed + " 题" : "")
    : "";
  gel("mDailySub").innerHTML = "<div>" + verdict + "</div>" +
    (line ? '<div style="color:#918878;margin-top:4px">' + line + "</div>" : "");
  gel("mDailyTip").textContent = pickTip(TIPS);
  gel("mDaily").hidden = false;
}

/* ---------- 赞助开发者（本日答题超过 100 题弹窗） ---------- */
var SPONSOR_THRESHOLD = 100;
var _sponsorShown = "";
function sponsorTodayCount(){
  var d = (st && st.daily && st.daily[todayKey()]) || {};
  return Number(d.practiced) || 0;
}
function sponsorFlagKey(){
  var uid = (currentUser && currentUser.id) || "guest";
  return "zywkx_sponsor_" + uid + "_" + todayKey();
}
function sponsorImgsLoaded(){
  [].forEach.call(document.querySelectorAll("[data-sp-img]"), function(img){
    if(img.getAttribute("src")) return;
    var k = img.getAttribute("data-sp-img");
    var em = (window.__EMBED_SPONSOR__ && window.__EMBED_SPONSOR__[k]) || "";
    img.src = em || ("sponsor/" + k + _shareQuery());
  });
}
function openSponsor(auto){
  var m = gel("mSponsor");
  if(!m) return;
  var n = sponsorTodayCount();
  var t = gel("spTitle"), s = gel("spSub");
  if(t) t.textContent = auto ? ("今天已经答了 " + n + " 题啦") : "请作者喝杯咖啡";
  if(s) s.textContent = (auto ? "刷得够猛，先歇口气。" : (n > 0 ? "今日已答 " + n + " 题。" : ""))
    + "如果这个题库帮到了你，欢迎扫码支持一下；完全自愿，不影响任何功能。";
  sponsorImgsLoaded();
  m.hidden = false;
}
function maybeShowSponsor(){
  if(!st || !st.daily) return;
  var tk = todayKey();
  if(_sponsorShown === tk) return;
  if(sponsorTodayCount() <= SPONSOR_THRESHOLD) return;
  // 本机当天已经弹过就不再弹：原来只写不读，刷新页面后会重复弹
  try{
    if(localStorage.getItem(sponsorFlagKey()) === "1"){ _sponsorShown = tk; return; }
  }catch(e){}
  _sponsorShown = tk;
  try{ localStorage.setItem(sponsorFlagKey(), "1"); }catch(e){}
  try{ console.log("[sponsor] 今日答题 " + sponsorTodayCount() + " 题，弹一次赞助窗口 key=" + sponsorFlagKey()); }catch(e){}
  openSponsor(true);
}

var restStart = Date.now(), lastAct = Date.now(), restTimer = null;
function markActive(){ lastAct = Date.now(); }
function startRestTimer(){
  restStart = Date.now(); lastAct = Date.now();
  clearInterval(restTimer);
  restTimer = setInterval(checkRest, 30000);
}
function checkRest(){
  if(!currentUser) return;
  var now = Date.now();
  if(now - lastAct > 5 * 60000){ restStart = now; return; }
  if(now - restStart >= 30 * 60000){
    restStart = now; lastAct = now;
    gel("mRestTip").textContent = pickTip(REST_TIPS);
    gel("mRest").hidden = false;
  }
}

function fireCombo(n){
  n = Number(n) || 0;
  if(n < 5) return;
  if(!(n === 5 || n === 10 || n === 15 || n === 20 || n % 10 === 0)) return;
  var layer = gel("fx");
  if(!layer) return;
  var word = document.createElement("div");
  word.className = "fx-word";
  word.textContent = "连对 " + n + " 题";
  layer.appendChild(word);
  var colors = ["#b23a2e", "#e0a394", "#c9a15c", "#7aa78e", "#3f6b5a", "#e8cfa8"];
  for(var i = 0; i < 34; i++){
    var b = document.createElement("i");
    b.className = "fx-bit";
    b.style.left = (Math.random() * 100) + "vw";
    b.style.background = colors[i % colors.length];
    b.style.animationDelay = (Math.random() * 0.4) + "s";
    layer.appendChild(b);
  }
  setTimeout(function(){ layer.innerHTML = ""; }, 2100);
}

var nickForce = false;
function needNickname(){
  if(DEMO || OFFLINE) return false;
  if(currentUser && currentUser.username) return false;   // 账号密码版：姓名由管理员分配，不强制起昵称
  var n = (st && st.nickname ? String(st.nickname).trim() : "");
  return !n || n === "匿名同学" || n === "同学" || n === "未登录";
}
function validateNick(){
  var v = (gel("mNickInput").value || "").trim();
  gel("mNickSave").disabled = v.length < 2;
}
function openNick(force){
  nickForce = !!force;
  gel("mNickTitle").textContent = force ? "先给自己起个名字吧" : "修改昵称";
  gel("mNickDesc").textContent = force
    ? "后台统计和排行榜会显示这个昵称，建议别用手机号或真名。设置后才能继续练习。"
    : (OFFLINE ? "离线版昵称只保存在本机，用于界面显示。" : "改完会同步到云端，其他设备也会一起更新。");
  gel("mNickCancel").hidden = !!force;
  gel("mNickInput").value = (st.nickname || "");
  gel("mNickErr").textContent = "";
  gel("mNick").hidden = false;
  validateNick();
  setTimeout(function(){ try{ gel("mNickInput").focus(); }catch(e){} }, 60);
}
async function saveNick(){
  var v = (gel("mNickInput").value || "").replace(/\s+/g, " ").trim();
  if(v.length < 2){ gel("mNickErr").textContent = "昵称至少 2 个字"; return; }
  if(v.length > 12) v = v.slice(0, 12);
  st.nickname = v;
  save();
  renderUser();
  gel("mNick").hidden = true;
  toast("昵称已更新");
  var wasForce = nickForce;
  nickForce = false;
  if(canSync()) await pushNow(true);
  if(wasForce) setTimeout(afterNickFlow, 320);
}

var fbFiles = [], fbUrls = [];
function clearThumbs(){
  fbUrls.forEach(function(u){ try{ URL.revokeObjectURL(u); }catch(e){} });
  fbUrls = [];
  if(gel("fbImgs")) gel("fbImgs").innerHTML = "";
}
function renderThumbs(){
  clearThumbs();
  fbFiles.forEach(function(f, i){
    var u = URL.createObjectURL(f); fbUrls.push(u);
    var d = document.createElement("div"); d.className = "fb-thumb";
    var img = document.createElement("img"); img.src = u; img.alt = "";
    var b = document.createElement("button"); b.type = "button"; b.textContent = "×";
    b.addEventListener("click", function(){ fbFiles.splice(i, 1); renderThumbs(); });
    d.appendChild(img); d.appendChild(b);
    gel("fbImgs").appendChild(d);
  });
}
async function compressImage(file){
  try{
    var bmp = await createImageBitmap(file);
    var max = 1280;
    var sc = Math.min(1, max / Math.max(bmp.width, bmp.height));
    var w = Math.max(1, Math.round(bmp.width * sc));
    var h = Math.max(1, Math.round(bmp.height * sc));
    var cv = document.createElement("canvas"); cv.width = w; cv.height = h;
    cv.getContext("2d").drawImage(bmp, 0, 0, w, h);
    var blob = await new Promise(function(res){ cv.toBlob(res, "image/jpeg", 0.72); });
    if(!blob) return null;
    return new File([blob], "feedback-" + Date.now() + "-" + Math.floor(Math.random() * 1000) + ".jpg", { type: "image/jpeg" });
  }catch(e){ return null; }
}
async function onPickFiles(e){
  var list = Array.prototype.slice.call(e.target.files || []);
  e.target.value = "";
  for(var i = 0; i < list.length; i++){
    if(fbFiles.length >= 3){ toast("最多 3 张图片"); break; }
    var f = list[i];
    if(!/^image\//.test(f.type)) continue;
    if(f.size > 8 * 1024 * 1024){ toast("单张图片请小于 8MB"); continue; }
    var c = await compressImage(f);
    if(c) fbFiles.push(c);
  }
  renderThumbs();
}
function openFeedback(){
  if(!currentUser) return;
  fbFiles = []; renderThumbs();
  gel("fbText").value = ""; gel("fbContact").value = "";
  gel("fbMsg").className = "fb-msg"; gel("fbMsg").textContent = "";
  var sub = gel("fbSub"), hint = gel("fbHint"), send = gel("fbSend");
  if(OFFLINE){
    if(sub) sub.innerHTML = '离线版不支持在线提交，请自行发送邮件至 <a href="mailto:dongzirui62@gszy.edu.cn" style="color:#8a6f45">dongzirui62@gszy.edu.cn</a>（可先写在这里，点下方按钮会打开邮件应用）。';
    if(hint) hint.innerHTML = '请勿填写密码等敏感信息；请自行发送邮件至 <a href="mailto:dongzirui62@gszy.edu.cn" style="color:#8a6f45">dongzirui62@gszy.edu.cn</a>。';
    if(send) send.textContent = "通过邮件发送";
    var pick = document.querySelector('label[for="fbFile"]'); if(pick) pick.style.display = "none";
  }else{
    if(sub) sub.textContent = "题目有误、功能建议、使用中遇到的问题，都可以写在这里。提交后会以邮件形式发给开发者。";
    if(hint) hint.innerHTML = '请勿填写密码等敏感信息；提交内容会经邮件服务转发给开发者。也可直接发邮件至 <a href="mailto:dongzirui62@gszy.edu.cn" style="color:#8a6f45">dongzirui62@gszy.edu.cn</a>。';
    if(send) send.textContent = "发送反馈";
    var pick2 = document.querySelector('label[for="fbFile"]'); if(pick2) pick2.style.display = "";
  }
  gel("mFeedback").hidden = false;
  setTimeout(function(){ try{ gel("fbText").focus(); }catch(e){} }, 60);
}
async function sendFeedback(){
  var text = (gel("fbText").value || "").trim();
  var contact = (gel("fbContact").value || "").trim();
  var msg = gel("fbMsg");
  msg.className = "fb-msg"; msg.textContent = "";
  if(text.length < 5){ msg.className = "fb-msg err"; msg.textContent = "再多写几个字吧（至少 5 个字）"; return; }
  if(OFFLINE){
    var _sub = "【题库反馈】离线版 · " + new Date().toLocaleString("zh-CN");
    var _body = "反馈内容：\n" + text + "\n\n联系方式：" + (contact || "未填写") + "\n\n（来自离线版）";
    var _href = "mailto:dongzirui62@gszy.edu.cn?subject=" + encodeURIComponent(_sub) + "&body=" + encodeURIComponent(_body);
    msg.className = "fb-msg ok";
    msg.innerHTML = '已打开邮件应用，请发送至 <a href="' + _href + '" style="color:#8a6f45">dongzirui62@gszy.edu.cn</a>；若未弹出，请自行打开邮件客户端发送。';
    try{ location.href = _href; }catch(e){}
    return;
  }
  var last = 0;
  try{ last = Number(localStorage.getItem("zywkx_fb_at")) || 0; }catch(e){}
  if(Date.now() - last < 30000){ msg.className = "fb-msg err"; msg.textContent = "刚发过一条，30 秒后再试"; return; }
  var btn = gel("fbSend"); btn.disabled = true; btn.textContent = "发送中…";
  try{
    var fd = new FormData();
    fd.append("昵称", st.nickname || "未设置");
    fd.append("内容", text);
    fd.append("联系方式", contact || "未填写");
    fd.append("图片数量", String(fbFiles.length));
    fd.append("_subject", "【题库反馈】" + (st.nickname || "用户") + " · " + new Date().toLocaleString("zh-CN"));
    fd.append("_template", "table");
    fd.append("_captcha", "false");
    fbFiles.forEach(function(f, i){ fd.append("图片" + (i + 1), f, f.name); });
    var res = await fetch("https://formsubmit.co/ajax/dongzirui62@gszy.edu.cn", {
      method: "POST",
      headers: { "Accept": "application/json" },
      body: fd
    });
    var data = null;
    try{ data = await res.json(); }catch(e){}
    var ok = data && String(data.success) === "true";
    var needAct = data && /activat/i.test(String(data.message || ""));
    if(ok || needAct){
      if(needAct) console.warn("[feedback] form needs activation on the developer mailbox");
      try{ localStorage.setItem("zywkx_fb_at", String(Date.now())); }catch(e){}
      msg.className = "fb-msg ok";
      msg.textContent = "已提交，谢谢你的反馈！";
      gel("fbText").value = ""; gel("fbContact").value = ""; fbFiles = []; renderThumbs();
      setTimeout(function(){ gel("mFeedback").hidden = true; }, 900);
    }else{
      msg.className = "fb-msg err";
      msg.textContent = "发送失败，请检查网络后重试；也可以把内容直接复制给开发者。";
    }
  }catch(e){
    msg.className = "fb-msg err";
    msg.textContent = "网络异常，发送失败；内容还在，可以稍后重试。";
  }
  btn.disabled = false; btn.textContent = "发送反馈";
}

/* ---------- v1.0：版本标记与更新公告 ---------- */
var VER = "1.6.1", VER_KEY = "zywkx_seen_ver";   // 构建时以 app/VERSION 为准覆盖
var UPDATE_NOTICE = /*__NOTICE__*/;                // 公告内容单一来源 app/notice.json（构建注入）
function needUpdateNotice(){
  try{ return localStorage.getItem(VER_KEY) !== VER; }catch(e){ return true; }
}
function markUpdateSeen(){
  try{ localStorage.setItem(VER_KEY, VER); }catch(e){}
}
function renderUpdateNotice(){
  var n = (UPDATE_NOTICE && typeof UPDATE_NOTICE === "object") ? UPDATE_NOTICE : null;
  if(!n) return;
  var t = gel("updTitle"), s = gel("updSub"), l = gel("updList");
  if(t) t.textContent = "v" + VER + " · " + (n.title || "更新内容");
  if(s){ s.textContent = n.sub || ""; s.hidden = !n.sub; }
  if(l) l.innerHTML = (n.items || []).map(function(x){ return "<li>" + esc(x) + "</li>"; }).join("");
}
function showUpdate(){
  if(!gel("mUpdate")) return;
  renderUpdateNotice();
  gel("mUpdate").hidden = false;
}
function readyBankCount(){
  var n = 0;
  DATA.banks.forEach(function(b){ if(b.ready && b.count) n++; });
  return n;
}
function shouldShowBanks(){
  if(readyBankCount() > 1) return true;
  return !(st && st.updatedAt);
}

function afterNickFlow(){
  if(!OFFLINE && needUpdateNotice()){ showUpdate(); return; }
  maybeShowDaily();
}

function bindModals(){
  ["mDaily", "mRest", "mQuota"].forEach(function(id){
    var el = gel(id);
    if(!el) return;
    el.addEventListener("click", function(e){ if(e.target === el) el.hidden = true; });
  });
  if(gel("quotaLater")) gel("quotaLater").addEventListener("click", function(){ gel("mQuota").hidden = true; });
  if(gel("quotaOwn")) gel("quotaOwn").addEventListener("click", goOwnApi);
  if(gel("mSponsor")) gel("mSponsor").addEventListener("click", function(e){ if(e.target === this) this.hidden = true; });
  if(gel("pwdLater")) gel("pwdLater").addEventListener("click", function(){ gel("mPwd").hidden = true; });
  if(gel("pwdGo")) gel("pwdGo").addEventListener("click", function(){
    gel("mPwd").hidden = true;
    st.tab = "me"; save(); render();
    window.scrollTo({ top: 0, behavior: "smooth" });
    setTimeout(function(){
      var card = gel("mePassword");
      if(card && card.scrollIntoView){ try{ card.scrollIntoView({ behavior: "smooth", block: "start" }); }catch(e){} }
      var el = gel("pwOld"); if(el){ try{ el.focus(); }catch(e){} }
    }, 120);
  });
  if(gel("mPwd")) gel("mPwd").addEventListener("click", function(e){ if(e.target === this) this.hidden = true; });
  if(gel("spLater")) gel("spLater").addEventListener("click", function(){ gel("mSponsor").hidden = true; });
  if(gel("spOk")) gel("spOk").addEventListener("click", function(){ gel("mSponsor").hidden = true; });
  if(gel("mDailyOk")) gel("mDailyOk").addEventListener("click", function(){ gel("mDaily").hidden = true; });
  if(gel("mRestOk")) gel("mRestOk").addEventListener("click", function(){ gel("mRest").hidden = true; });
  if(gel("mRestLater")) gel("mRestLater").addEventListener("click", function(){
    gel("mRest").hidden = true;
    restStart = Date.now(); lastAct = Date.now();
  });
  if(gel("btnSync")) gel("btnSync").addEventListener("click", syncNow);
  if(gel("btnBanks")) gel("btnBanks").addEventListener("click", function(){
    st.tab = "banks"; save(); render();
    window.scrollTo({ top: 0, behavior: "smooth" });
  });
  if(gel("btnSearch")) gel("btnSearch").addEventListener("click", openSearch);
  if(gel("sClose")) gel("sClose").addEventListener("click", closeSearch);
  if(gel("mSearch")){
    bindSearch();
    gel("mSearch").addEventListener("click", function(e){ if(e.target === this) closeSearch(); });
  }
  if(gel("mUpdateOk")) gel("mUpdateOk").addEventListener("click", function(){
    markUpdateSeen();
    gel("mUpdate").hidden = true;
    maybeShowDaily();
  });
  if(gel("mUpdate")) gel("mUpdate").addEventListener("click", function(e){
    if(e.target === this){ markUpdateSeen(); this.hidden = true; }
  });
  if(gel("btnNick")) gel("btnNick").addEventListener("click", function(){ openNick(false); });
  if(gel("mNickSave")) gel("mNickSave").addEventListener("click", saveNick);
  if(gel("mNickCancel")) gel("mNickCancel").addEventListener("click", function(){ gel("mNick").hidden = true; });
  if(gel("mNickInput")){
    gel("mNickInput").addEventListener("input", function(){
      gel("mNickErr").textContent = "";
      validateNick();
    });
    gel("mNickInput").addEventListener("keydown", function(e){
      if(e.key === "Enter"){ e.preventDefault(); if(!gel("mNickSave").disabled) saveNick(); }
    });
  }
  if(gel("mNick")) gel("mNick").addEventListener("click", function(e){
    if(e.target === this && !nickForce) this.hidden = true;
  });
  if(gel("btnFeedback")) gel("btnFeedback").addEventListener("click", openFeedback);
  if(gel("fbCancel")) gel("fbCancel").addEventListener("click", function(){ gel("mFeedback").hidden = true; });
  if(gel("fbSend")) gel("fbSend").addEventListener("click", sendFeedback);
  if(gel("fbFile")) gel("fbFile").addEventListener("change", onPickFiles);
  if(gel("mFeedback")) gel("mFeedback").addEventListener("click", function(e){
    if(e.target === this) this.hidden = true;
  });
  if(gel("rpTypes")) document.querySelectorAll("#rpTypes button").forEach(function(b){
    b.addEventListener("click", function(){
      rpType = b.dataset.t;
      document.querySelectorAll("#rpTypes button").forEach(function(x){ x.classList.toggle("on", x === b); });
    });
  });
  if(gel("rpCancel")) gel("rpCancel").addEventListener("click", function(){ gel("mReport").hidden = true; });
  if(gel("rpSend")) gel("rpSend").addEventListener("click", sendReport);
  if(gel("mReport")) gel("mReport").addEventListener("click", function(e){
    if(e.target === this) this.hidden = true;
  });
}
bindModals();

/* ---------- 我的：目标 / 日历 / 雷达 / 设置 ---------- */
/* 板块规则改由题库数据提供（build.py 的 topics 配置），此处不再硬编码 */

function radarRows(){
  var agg = {};
  TOPICS.forEach(function(t){ agg[t] = {a: 0, c: 0}; });
  var qs = st.qstats || {};
  Object.keys(qs).forEach(function(k){
    var t = TOPIC_MAP[k];
    if(!t || !agg[t]) return;
    agg[t].a += Number(qs[k].a) || 0;
    agg[t].c += Number(qs[k].c) || 0;
  });
  return TOPICS.map(function(t){
    return { name: t, a: agg[t].a, c: agg[t].c, acc: agg[t].a ? Math.round(agg[t].c / agg[t].a * 100) : 0 };
  });
}

function drawRadar(cv, rows){
  var w = cv.clientWidth || 320, h = 300;
  var dpr = window.devicePixelRatio || 1;
  cv.width = w * dpr; cv.height = h * dpr;
  var c = cv.getContext("2d");
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  c.clearRect(0, 0, w, h);
  var cx = w / 2, cy = h / 2, R = Math.min(w, h) / 2 - 52;
  var dark = (document.documentElement.getAttribute("data-theme") === "dark");
  var cGrid = dark ? "rgba(255,255,255,.10)" : "rgba(0,0,0,.07)";
  var cAxis = dark ? "rgba(255,255,255,.08)" : "rgba(0,0,0,.06)";
  var cFill = dark ? "rgba(217,96,79,.26)" : "rgba(178,58,46,.15)";
  var cLine = dark ? "#d9604f" : "#b23a2e";
  var cText = dark ? "#c9c0ae" : "#5d5548";
  var n = rows.length;
  function pt(i, v){
    var ang = -Math.PI / 2 + i * 2 * Math.PI / n;
    return [cx + Math.cos(ang) * R * v, cy + Math.sin(ang) * R * v];
  }
  for(var g = 1; g <= 4; g++){
    c.beginPath();
    for(var i = 0; i < n; i++){ var p = pt(i, g / 4); i ? c.lineTo(p[0], p[1]) : c.moveTo(p[0], p[1]); }
    c.closePath(); c.strokeStyle = cGrid; c.stroke();
  }
  for(var i2 = 0; i2 < n; i2++){
    var p2 = pt(i2, 1);
    c.beginPath(); c.moveTo(cx, cy); c.lineTo(p2[0], p2[1]);
    c.strokeStyle = cAxis; c.stroke();
  }
  c.beginPath();
  rows.forEach(function(r, i){
    var p = pt(i, Math.max(0.03, r.acc / 100));
    i ? c.lineTo(p[0], p[1]) : c.moveTo(p[0], p[1]);
  });
  c.closePath();
  c.fillStyle = cFill; c.fill();
  c.strokeStyle = cLine; c.lineWidth = 2; c.stroke();
  rows.forEach(function(r, i){
    var p = pt(i, Math.max(0.03, r.acc / 100));
    c.beginPath(); c.arc(p[0], p[1], 2.6, 0, 7); c.fillStyle = cLine; c.fill();
  });
  c.font = "11px " + getComputedStyle(document.body).fontFamily;
  c.fillStyle = cText;
  rows.forEach(function(r, i){
    var p = pt(i, 1.17);
    c.textAlign = Math.abs(p[0] - cx) < 8 ? "center" : (p[0] > cx ? "left" : "right");
    c.textBaseline = "middle";
    c.fillText(r.name, p[0], p[1]);
  });
}

function renderRadarList(rows){
  var html = rows.map(function(r){
    return '<div class="rl-row"><span class="nm">' + r.name + '</span>'
         + '<span class="tr"><i style="width:' + (r.a ? r.acc : 0) + '%"></i></span>'
         + '<span class="vv">' + (r.a ? r.acc + "%" : "—") + '</span>'
         + '<button class="go" type="button" data-topic="' + r.name + '">练 10 题</button></div>';
  }).join("");
  gel("radarList").innerHTML = html;
}

function calHTML(goal){
  var now = new Date(), days = [];
  for(var i = 55; i >= 0; i--){
    var d = new Date(now.getTime() - i * 86400000);
    days.push({ k: dateKey(d), d: d.getDate(), p: (st.daily[dateKey(d)] || {}).practiced || 0 });
  }
  var first = new Date(now.getTime() - 55 * 86400000);
  var lead = (first.getDay() + 6) % 7;
  var cells = "";
  ["一","二","三","四","五","六","日"].forEach(function(w){ cells += '<div class="wd">' + w + '</div>'; });
  for(var j = 0; j < lead; j++) cells += '<div></div>';
  var tk = todayKey();
  days.forEach(function(x){
    var ratio = goal ? x.p / goal : 0, cls = "cell";
    if(ratio >= 1) cls += " done";
    else if(ratio >= 0.67) cls += " l3";
    else if(ratio >= 0.34) cls += " l2";
    else if(ratio > 0) cls += " l1";
    if(x.k === tk) cls += " today";
    cells += '<div class="' + cls + '" title="' + x.k + ' · ' + x.p + ' 题">' + x.d + '</div>';
  });
  return '<div class="cal">' + cells + '</div>';
}

function streakDays(goal){
  var n = 0, d = new Date();
  var p0 = (st.daily[dateKey(d)] || {}).practiced || 0;
  if(p0 < goal) d = new Date(d.getTime() - 86400000);
  for(var i = 0; i < 400; i++){
    var p = (st.daily[dateKey(d)] || {}).practiced || 0;
    if(p < goal) break;
    n++;
    d = new Date(d.getTime() - 86400000);
  }
  return n;
}

function resetBankOptions(){
  var banks = DATA.banks.filter(function(b){ return b.ready && b.count; });
  var sel = st.activeBank;
  var known = banks.some(function(b){
    return b.id === sel || unitBanksOf(b.id).some(function(u){ return u.id === sel; });
  });
  if(!known && banks.length) sel = banks[0].id;
  var opt = function(v, label){
    return '<option value="' + esc(v) + '"' + (v === sel ? ' selected' : '') + '>' + esc(label) + '</option>';
  };
  return banks.map(function(b){
    var units = unitBanksOf(b.id);
    var sum = bankSummary(b.id);
    var head = opt(b.id, b.name + (units.length ? '（总库）' : '') + ' · 已练 ' + sum.practiced + '/' + sum.total);
    var subs = units.map(function(u){
      var us = bankSummary(u.id);
      return opt(u.id, '　└ ' + u.unit + ' · 已练 ' + us.practiced + '/' + u.count);
    }).join("");
    return head + subs;
  }).join("");
}
function resetHint(scopeId){
  var bankId = String(scopeId || "").split("@")[0];
  var b = BANK_MAP[bankId];
  if(!b) return "";
  var u = (scopeId && scopeId !== bankId) ? BANK_MAP[scopeId] : null;
  var sum = bankSummary(scopeId || bankId);
  var where = u ? ('「' + b.name + ' · ' + u.unit + '」') : ('「' + b.name + '」');
  return '将清空' + where + '的练习进度：已练 ' + sum.practiced + ' 题记录、出题队列与错题本；收藏、打卡日历与累计数据保留。此操作不可撤销。';
}
function meHTML(){
  var goal = (st.settings && st.settings.goal) || 20;
  var tk = todayKey();
  var tp = (st.daily[tk] || {}).practiced || 0;
  var rows = radarRows();
  var a = 0, c = 0;
  rows.forEach(function(r){ a += r.a; c += r.c; });
  var acc = a ? Math.round(c / a * 100) : 0;
  var name = esc((st.nickname || "").trim() || displayName(currentUser));
  var stk = streakDays(goal);
  var html = '<div class="me">';
  html += '<div class="card"><div class="me-head">'
        + '<div class="avatar lg">' + name.slice(0, 1) + '</div>'
        + '<div><div class="me-name">' + name + '</div>'
        + '<div class="me-sub">累计刷题 ' + (Number(st.totals.practiced) || 0) + ' 次 · 板块正确率 '
        + (a ? acc + "%" : "—") + ' · 最高连对 ' + (Number(st.bestCombo) || 0) + '</div></div>'
        + '<button class="btn ghost sm" id="meNick" type="button">改昵称</button></div></div>';
  if(OFFLINE){
    html += '<div class="card"><div class="sec">离线版 <span>无需登录</span></div>'
          + '<div class="shade" style="margin-top:0">进度只保存在本机浏览器；换设备或清缓存前，请在题库页或下方「进度备份」导出 JSON，之后导入即可恢复。</div></div>';
  }
  if(!DEMO && !OFFLINE && currentUser){
    var _uname = esc(currentUser.username || currentUser.id || "");
    html += '<div class="card" id="mePassword"><div class="sec">账号安全 <span>账号 ' + _uname + '</span></div>';
    if(currentUser.mustChangePassword){
      html += '<div class="aiquota" style="border-left-color:var(--danger);color:var(--danger)">你仍在使用管理员发放的初始密码，请立即在下方更新密码。</div>';
    }
    html += '<div class="aifield"><label>当前密码</label>'
          + '<input id="pwOld" type="password" placeholder="请输入当前密码" autocomplete="current-password"></div>'
          + '<div class="aifield"><label>新密码</label>'
          + '<input id="pwNew" type="password" placeholder="至少 6 位" autocomplete="new-password"></div>'
          + '<div class="aifield"><label>确认新密码</label>'
          + '<input id="pwNew2" type="password" placeholder="再输入一次新密码" autocomplete="new-password"></div>'
          + '<div class="actions" style="margin-top:10px"><button class="btn primary sm" id="btnPwdChange" type="button">更新密码</button></div>'
          + '<div class="shade">修改后其他设备上的登录会失效，需要用新密码重新登录；进度仍保存在服务器。</div></div>';
  }
  html += '<div class="card"><div class="sec">今日目标 <span>每天 ' + goal + ' 题</span></div>'
        + '<div class="goal-row"><span>' + tp + ' / ' + goal + '</span>'
        + '<div class="bar"><i style="width:' + Math.min(100, tp / goal * 100) + '%"></i></div>'
        + '<span>' + (tp >= goal ? '已达成' : '还差 ' + (goal - tp) + ' 题') + '</span></div>'
        + '<div class="goal-opts">' + [10, 20, 30, 50].map(function(g){
            return '<button type="button" data-goal="' + g + '" class="' + (g === goal ? 'on' : '') + '">' + g + ' 题</button>';
          }).join("") + '</div></div>';
  html += '<div class="card"><div class="sec">打卡日历 <span>连续 ' + stk + ' 天 · 近 8 周</span></div>'
        + calHTML(goal)
        + '<div class="shade">格子越深表示当天练得越多，红色为达成当天目标。</div></div>';
  html += '<div class="card"><div class="sec">薄弱板块 <span>按作答正确率</span></div>'
        + '<div class="radar-wrap"><canvas id="radar"></canvas><div class="radar-list" id="radarList"></div></div>'
        + '<div class="shade">' + (a < 20 ? '样本还少（' + a + ' 次作答），多练一些趋势才准。' : '正确率越低的板块越该补。') + '</div></div>';
  html += '<div class="card"><div class="sec">学习设置</div>'
        + '<div class="set-row"><div><b>极速模式</b>'
        + '<small>点选项立即判分，不用再点「提交作答」；适合快速过题</small></div>'
        + '<label class="switch"><input type="checkbox" id="fastSwitch"' + (st.settings && st.settings.instant ? ' checked' : '') + '><i><b></b></i></label></div>'
        + '<div class="set-row set-sub"><div><b>答对自动下一题</b>'
        + '<small>仅极速模式生效：答对后短暂停留自动进入下一题；答错与「不会」仍停在本题看解析</small></div>'
        + '<label class="switch"><input type="checkbox" id="autoNextSwitch"' + (st.settings && st.settings.autoNext ? ' checked' : '') + '><i><b></b></i></label></div>'
        + '<div class="set-row" style="margin-top:14px;padding-top:14px;border-top:1px solid var(--line-soft)"><div><b>背题模式</b>'
        + '<small>直接标出正确答案并按题号顺序翻题看解析，不计入已练题数与正确率；练习页操作区也有「背题模式」按钮可随时进出</small></div>'
        + '<label class="switch"><input type="checkbox" id="memoSwitch"' + (st.settings && st.settings.memo ? ' checked' : '') + '><i><b></b></i></label></div>'
        + '<div class="set-row" style="margin-top:14px;padding-top:14px;border-top:1px solid var(--line-soft)"><div><b>错题间隔复习</b>'
        + '<small>开启后，错题会按 1 / 2 / 4 / 7 / 15 天自动回到练习队列</small></div>'
        + '<label class="switch"><input type="checkbox" id="srsSwitch"' + (st.settings && st.settings.srs ? ' checked' : '') + '><i><b></b></i></label></div>'
        + '<div class="set-row" style="margin-top:14px;padding-top:14px;border-top:1px solid var(--line-soft)"><div><b>手柄控制<span class="alpha">内测 Alpha</span></b>'
        + '<small>连接蓝牙或 USB 手柄后用按键答题：十字键上下选选项 · A 提交／下一题 · B 不会 · X 报错 · Y 极速模式 · LB/RB 切换板块。'
        + '需要浏览器支持 Gamepad，蓝牙手柄先在系统里配对。</small></div>'
        + '<label class="switch"><input type="checkbox" id="padSwitch"' + (gamepadEnabled() ? ' checked' : '') + '><i><b></b></i></label></div></div>';
  var themeNow = (st.settings && st.settings.theme) || "light";
  var fsNow = Number(st.settings && st.settings.fontScale);
  if(!(fsNow >= 0 && fsNow <= 2)) fsNow = 1;
  var skinNow = skinOf(st.settings && st.settings.skin);
  html += '<div class="card"><div class="sec">皮肤中心</div>'
        + '<div class="shade" style="margin-top:2px">换一套底色与强调色，深色模式会跟着自动适配。点一下立即生效，并随账号同步。</div>'
        + '<div class="skins">'
        +   SKINS.map(function(sk){
              var stl = '--sp:' + sk.sp + ';--spd:' + sk.spd + ';--sa:' + sk.sa
                      + ';--sb1:' + sk.sb1 + ';--sb2:' + sk.sb2;
              return '<button type="button" class="skin' + (skinNow === sk.id ? ' on' : '') + '" data-skin-opt="' + sk.id + '">'
                   +   '<i class="skin-prev" style="' + stl + '"></i>'
                   +   '<span class="skin-txt"><b class="skin-name">' + sk.name + '</b>'
                   +   '<small class="skin-desc">' + sk.desc + '</small></span>'
                   + '</button>';
            }).join("")
        + '</div></div>';
  html += '<div class="card"><div class="sec">外观</div>'
        + '<div class="set-row"><div><b>主题</b>'
        + '<small>深色模式适合夜间刷题，跟随系统会随手机设置自动切换</small></div></div>'
        + '<div class="goal-opts">'
        +   [["light","浅色"],["dark","深色"],["auto","跟随系统"]].map(function(o){
              return '<button type="button" data-theme-opt="' + o[0] + '" class="' + (themeNow === o[0] ? 'on' : '') + '">' + o[1] + '</button>';
            }).join("")
        + '</div>'
        + '<div class="set-row" style="margin-top:16px"><div><b>阅读字号</b>'
        + '<small>题干与选项的字号，影响长题的阅读舒适度</small></div></div>'
        + '<div class="goal-opts">'
        +   ["小","标准","大"].map(function(lbl, i){
              return '<button type="button" data-fs="' + i + '" class="' + (fsNow === i ? 'on' : '') + '">' + lbl + '</button>';
            }).join("")
        + '</div></div>';
  if(!OFFLINE){
    html += '<div class="card"><div class="set-row"><div><b>添加到桌面<span class="alpha">内测 Alpha</span></b>'
          + '<small>可选功能：开启后可从手机桌面像 App 一样直接打开，弱网或断网时仍能看已加载的题目。'
          + '目前处于内测阶段，可能不稳定，随时可关闭。</small></div>'
          + '<button class="btn ghost sm" id="btnPwa" type="button">' + (pwaEnabled() ? '已开启' : '开启') + '</button></div></div>';
  }
  var _ai = aiCfg();
  var _aiOwn = aiUsingOwn();
  var _aiFields = '<div class="aifield"><label>API 端点</label>'
        + '<input id="aiEndpoint" type="text" value="' + esc(_ai.endpoint) + '" placeholder="https://api.deepseek.com/v1" autocomplete="off" spellcheck="false">'
        + '<div class="aichips">' + AI_PRESETS.map(function(p){
            return '<button type="button" data-aiep="' + p[1] + '">' + p[0] + '</button>';
          }).join("") + '</div></div>'
        + '<div class="aifield"><label>API Key</label>'
        + '<input id="aiKey" type="password" value="' + esc(_ai.key) + '" placeholder="sk-..." autocomplete="off"></div>'
        + '<div class="aifield"><label>模型</label>'
        + '<select id="aiModelPick">'
        +   '<option value="">' + (_ai.model ? "已保存：" + esc(_ai.model) : "获取模型列表后在这里选") + '</option>'
        +   (_ai.model ? '<option value="' + esc(_ai.model) + '" selected>' + esc(_ai.model) + '</option>' : '')
        + '</select>'
        + '<input id="aiModel" type="text" value="' + esc(_ai.model) + '" placeholder="也可手动填写模型名" autocomplete="off" spellcheck="false" style="margin-top:7px"></div>'
        + '<div class="actions" style="margin-top:12px">'
        + '<button class="btn ghost sm" id="btnAiModels" type="button">获取模型列表</button>'
        + '<button class="btn primary sm" id="btnAiSave" type="button">保存</button></div>'
        + '<div class="actions" style="margin-top:8px">'
        + '<button class="btn ghost sm" id="btnAiClear" type="button">清空已存解析（' + aiOutCount() + '）</button></div>';
  if(OFFLINE){
    html += '<div class="card" id="meAiCard"><div class="sec">AI 增强解析 <span>自备 API</span></div>'
          + '<div class="aiquota own">离线版仅支持自备 API：填写端点、Key 与模型后，答题后可点「AI 增强解析」。'
          + 'Key 只保存在本机，不随进度备份导出；生成时需联网，题目内容与 Key 直接发往你填写的端点，不限次数、不经过本站。</div>'
          + _aiFields
          + '<div class="shade">部分厂商不支持 /models 列表，此时可手动填写模型名。'
          + '支持 OpenAI 及任何兼容 /chat/completions 的服务；若提示失败，多为 Key、模型名或端点地址填错。</div></div>';
  }else{
    var _aiQ = AI_SERVER_QUOTA
      ? { used: AI_SERVER_QUOTA.used, limit: AI_SERVER_QUOTA.dailyLimit, left: AI_SERVER_QUOTA.left,
          boosted: false, bonus: Math.max(0, Number(AI_SERVER_QUOTA.bonus) || 0) }
      : aiQuotaInfo();
    var _aiModeLabel = _aiOwn ? "自备 API" : (AI_DEFAULT && AI_DEFAULT.available ? "公共体验" : "未配置");
    var _aiBanner = _aiOwn
      ? "当前使用自备 API，不限次数，也不占用每日体验额度。"
      : (AI_DEFAULT && AI_DEFAULT.available
          ? ('今日体验额度：已用 <b>' + _aiQ.used + '</b> / <b>' + _aiQ.limit + '</b> 题'
            + (_aiQ.left <= 0 ? '，今日额度已用完' : '，剩余 <b>' + _aiQ.left + '</b> 题')
            + (_aiQ.bonus > 0 ? '；另有兑换码获得的 <b>' + _aiQ.bonus + '</b> 次解析机会，当日额度用尽后自动使用' : ''))
          : '公共 AI 体验通道暂未开启，如需使用请在下方填写自己的 API（Key 仅存本机，不上传本站）。'
            + (_aiQ.bonus > 0 ? '<br>你还有兑换码获得的 <b>' + _aiQ.bonus + '</b> 次解析机会，通道恢复后即可使用。' : ''));
    html += '<div class="card" id="meAiCard"><div class="sec">AI 增强解析 <span>' + _aiModeLabel + '</span></div>'
          + '<div class="aiquota' + (_aiOwn ? ' own' : '') + '">' + _aiBanner + '</div>'
          + _aiFields
          + '<div class="shade">未填写自己的 API 时，使用<b>公共体验通道</b>：由服务端代理并按账号每日限额（密钥不会下发到浏览器）；'
          + '公共通道会在多个模型之间<b>随机挑选</b>，每份解析下方都会注明本次由哪个模型生成，遇到个别模型出错会自动换下一个。'
          + '生成失败不扣次数，次日重置。填写自己的 API 后不限次数，也不占用每日体验额度。'
          + '部分厂商不支持 /models 列表，此时可手动填写模型名。'
          + 'Key 只保存在本机浏览器，<b>不会上传本站、也不会随账号同步</b>；'
          + '点「AI 增强解析」时，题目内容由本站服务端带上你的 Key 中转到你填写的端点（绕开厂商的浏览器跨域限制），Key 不落盘、不记录。'
          + '支持 OpenAI 及任何兼容 /chat/completions 的服务；若提示失败，多为 Key、模型名或端点地址填错。</div></div>';
    // 兑换码：各码规则在规则表里（AI_REDEEM_CODES），界面不写通用说明，以兑换结果提示为准
    html += '<div class="card" id="meRedeem"><div class="sec">兑换码</div>'
          + '<div class="aifield"><div class="redeem-row"><input id="redeemCode" type="text" maxlength="24" placeholder="输入兑换码" autocomplete="off" spellcheck="false" autocapitalize="off" aria-label="兑换码">'
          + '<button class="btn primary sm" id="btnRedeem" type="button">兑换</button></div></div></div>';
  }
  html += '<div class="card"><div class="sec">考试倒计时 <span>按题库各设一个考试日</span></div>';
  (DATA.banks || []).forEach(function(b){
    html += '<div class="aifield"><label>' + esc(b.name || b.id) + '</label>'
          + '<input type="date" data-exdate="' + b.id + '" value="' + esc(examDateOf(b.id)) + '"></div>';
  });
  html += '<div class="shade">默认按题库自带考试安排填写（中医外科学 1 月 4 日、内科学 1 月 6 日）；清空则暂停该库的倒计时。'
        + '练习页顶部与题库选择页会显示剩余天数。</div></div>';
  html += '<div class="card"><div class="sec">进度备份</div>'
        + '<div class="actions"><button class="btn ghost sm" id="btnBackup" type="button">导出进度 JSON</button>'
        + '<button class="btn ghost sm" id="btnRestore" type="button">导入进度</button>'
        + '<input type="file" id="restoreFile" accept=".json,application/json" hidden></div>'
        + '<div class="shade">导出含各题库进度与设置，不含 API Key 等本机配置；导入前建议先导出备份。</div></div>';
  html += '<div class="card"><div class="sec">重置题库进度 <span>清空已练与错题本</span></div>'
        + '<div class="aifield"><label>选择题库</label>'
        + '<select id="resetBank">' + resetBankOptions() + '</select></div>'
        + '<div class="shade" id="resetHint">' + esc(resetHint(st.activeBank)) + '</div>'
        + '<div class="actions" style="margin-top:10px">'
        + '<button class="btn ghost sm danger" id="btnResetProgress" type="button">重置该题库进度</button></div>'
        + '<div class="shade">若有分库（按套卷），可在下拉里选择只重置某一个分库。重置把「已练 / 正确率 / 错题本」清零并重新洗牌出题；收藏、打卡日历与累计数据保留。</div></div>';
  html += '<div class="card"><div class="set-row"><div><b>赞助开发者</b>'
        + '<small>如果这个题库帮到了你，可以扫码请作者喝杯咖啡；完全自愿，不影响任何功能</small></div>'
        + '<button class="btn ghost sm" id="meSponsor" type="button">去看看</button></div></div>';
  if(!DEMO){
    html += '<div class="card"><div class="set-row"><div><b>联系开发者</b>'
          + '<small>' + (OFFLINE ? '题目有误、功能建议请发邮件至 dongzirui62@gszy.edu.cn' : '题目有误、功能建议都可以提') + '</small></div>'
          + '<button class="btn ghost sm" id="meFeedback" type="button">' + (OFFLINE ? '发邮件' : '去反馈') + '</button></div></div>';
  }
  html += '</div>';
  return html;
}

function bindMe(){
  var n = gel("meNick"); if(n) n.addEventListener("click", function(){ openNick(false); });
  document.querySelectorAll("[data-goal]").forEach(function(b){
    b.addEventListener("click", function(){
      st.settings.goal = Number(b.dataset.goal);
      save(); render(); toast("每日目标已更新");
    });
  });
  var padSw = gel("padSwitch");
  if(padSw) padSw.addEventListener("change", function(){
    setGamepadPref(!!padSw.checked);
    if(padSw.checked){
      startPad();
      toast(firstPad() ? "手柄控制已开启" : "已开启，连接手柄后即可使用");
    }else{
      stopPad();
      toast("手柄控制已关闭");
    }
  });
  // 玻璃开关（v3.8.0）：位移走 transition（弹簧），拉伸走 class 触发的 keyframes（线性）；
  // 关的时候切 off-dir 换 transform-origin，旋钮才会朝前进方向拉长而不是原地变胖。
  document.querySelectorAll(".switch input").forEach(function(inp){
    inp.addEventListener("change", function(){
      var lb = inp.closest ? inp.closest(".switch") : null;
      if(!lb) return;
      lb.classList.toggle("off-dir", !inp.checked);
      lb.classList.remove("stretching");
      void lb.offsetWidth;
      lb.classList.add("stretching");
    });
  });
  var fs = gel("fastSwitch");
  if(fs) fs.addEventListener("change", function(){
    st.settings.instant = !!fs.checked;
    save();
    toast(fs.checked ? "极速模式已开启" : "已切回一般模式");
  });
  var sw = gel("srsSwitch");
  if(sw) sw.addEventListener("change", function(){
    st.settings.srs = !!sw.checked;
    save();
    toast(sw.checked ? "已开启间隔复习" : "已关闭间隔复习");
  });
  var an = gel("autoNextSwitch");
  if(an) an.addEventListener("change", function(){
    st.settings.autoNext = !!an.checked;
    save();
    toast(an.checked ? "答对后将自动进入下一题" : "已关闭答对自动下一题");
  });
  var mo = gel("memoSwitch");
  if(mo) mo.addEventListener("change", function(){
    if(mo.checked){ memoOpen(); toast("背题模式已开启"); }
    else { memoClose(); toast("已退出背题模式"); }
  });
  var rb = gel("resetBank");
  if(rb) rb.addEventListener("change", function(){
    var hint = gel("resetHint");
    if(hint) hint.textContent = resetHint(rb.value);
  });
  if(gel("btnResetProgress")) gel("btnResetProgress").addEventListener("click", function(){
    var sid = (gel("resetBank") || {}).value || st.activeBank;
    if(!BANK_MAP[sid]){ toast("题库不存在"); return; }
    if(!confirm(resetHint(sid) + "\n\n确定重置？")) return;
    var wasActive = (sid === st.activeBank);
    var renamed = resetBankProgress(sid);
    st.review = null;
    save();
    if(wasActive){
      st.tab = "practice";
      if(!st.queue.length && !renamed){ ensureBankData(sid).then(function(){ render(); }); }
      serveNext();
    }else{
      render();
    }
    toast(wasActive ? "已重置「" + BANK_MAP[sid].name + "」进度" : "已重置该题库进度，切换题库后生效");
  });
  if(gel("btnAiSave")) gel("btnAiSave").addEventListener("click", function(){
    var ep = (gel("aiEndpoint").value || "").trim().replace(/\/+$/, "");
    var key = (gel("aiKey").value || "").trim();
    var model = (gel("aiModel").value || "").trim();
    if(!ep || !key || !model){ toast("端点、Key、模型都要填"); return; }
    setAiCfg({ endpoint: ep, key: key, model: model });
    aiCache = {};
    toast("已保存，题目下方可用「AI 增强解析」");
  });
  if(gel("btnRedeem")) gel("btnRedeem").addEventListener("click", async function(){
    var inp = gel("redeemCode");
    var btn = gel("btnRedeem");
    if(btn.dataset.busy === "1") return;
    var raw = inp ? inp.value : "";
    // 服务端码（如 happynewyear）要联网兑换，按钮先锁住避免连点重复提交
    btn.dataset.busy = "1";
    btn.disabled = true;
    var res;
    try{
      res = await redeemCodeApply(raw);
    }finally{
      btn.dataset.busy = "";
      btn.disabled = false;
    }
    toast(res.msg);
    if(res.ok){
      if(inp) inp.value = "";
      save(); render();
    }
  });
  if(gel("redeemCode")) gel("redeemCode").addEventListener("keydown", function(e){
    if(e.key === "Enter"){ e.preventDefault(); if(gel("btnRedeem")) gel("btnRedeem").click(); }
  });
  document.querySelectorAll("[data-exdate]").forEach(function(inp){
    inp.addEventListener("change", function(){
      if(!st.settings.examDates) st.settings.examDates = {};
      var id = inp.dataset.exdate;
      st.settings.examDates[id] = inp.value || "";
      if(st.settings.examDate) st.settings.examDate = "";   // 改为按库设置后不再走旧的单一日期
      save(); render();
    });
  });
  if(gel("btnBackup")) gel("btnBackup").addEventListener("click", exportProgress);
  if(gel("btnRestore")) gel("btnRestore").addEventListener("click", function(){
    var f = gel("restoreFile"); if(f) f.click();
  });
  if(gel("restoreFile")) gel("restoreFile").addEventListener("change", importProgress);
  if(gel("btnAiClear")) gel("btnAiClear").addEventListener("click", function(){
    var m = JSON.parse(localStorage.getItem(AI_OUT_KEY) || "{}");
    if(!Object.keys(m).length){ toast("没有已存的解析"); return; }
    if(!confirm("清空已保存的 AI 解析（" + Object.keys(m).length + " 条）？")) return;
    try{ localStorage.removeItem(AI_OUT_KEY); }catch(e){}
    aiCache = {};
    gel("btnAiClear").textContent = "清空已存解析（0）";
    toast("已清空");
  });
  if(gel("btnAiModels")) gel("btnAiModels").addEventListener("click", async function(){
    var btn = gel("btnAiModels");
    var ep = (gel("aiEndpoint").value || "").trim().replace(/\/+$/, "");
    var key = (gel("aiKey").value || "").trim();
    if(!ep || !key){ toast("先填端点和 Key"); return; }
    btn.disabled = true; btn.textContent = "获取中…";
    try{
      var res = await fetch(ep + "/models", { headers: { Authorization: "Bearer " + key } });
      if(!res.ok) throw new Error("HTTP " + res.status);
      var j = await res.json();
      var arr = j.data || j.models || [];
      var list = arr.map(function(m){ return typeof m === "string" ? m : (m.id || m.name || ""); })
                    .filter(Boolean).sort();
      if(!list.length) throw new Error("没有返回模型");
      var sel = document.getElementById("aiModelPick");
      sel.innerHTML = '<option value="">共 ' + list.length + ' 个模型，点此选择</option>'
        + list.map(function(m){
            return '<option value="' + esc(m) + '">' + esc(m) + '</option>';
          }).join("");
      var mi = gel("aiModel");
      if(!mi.value || list.indexOf(mi.value) < 0){
        var pref = list.filter(function(m){ return /deepseek-chat|deepseek-reasoner|gpt-4o-mini|gpt-4o|qwen-plus|qwen-max|glm-4|moonshot|kimi/i.test(m); });
        mi.value = (pref[0] || list[0]);
      }
      sel.value = mi.value;
      btn.textContent = "重新获取（" + list.length + "）";
      toast("已获取 " + list.length + " 个模型，下拉选择后保存");
    }catch(e){
      toast("获取失败：" + (e && e.message ? e.message : "网络或跨域问题"));
    }finally{
      btn.disabled = false;
      if(btn.textContent === "获取中…") btn.textContent = "获取模型列表";
    }
  });
  if(gel("aiModelPick")) gel("aiModelPick").addEventListener("change", function(){
    if(this.value) gel("aiModel").value = this.value;
  });
  document.querySelectorAll("[data-aiep]").forEach(function(b){
    b.addEventListener("click", function(){
      gel("aiEndpoint").value = b.dataset.aiep;
      var sel = gel("aiModelPick");
      if(sel) sel.innerHTML = '<option value="">先点「获取模型列表」，或手动填模型名</option>';
      var m = gel("aiModel");
      if(m) m.value = "";
      toast("已填入 " + b.textContent + " 端点，请填 Key 后点「获取模型列表」");
    });
  });
  var pb = gel("btnPwa");
  if(pb) pb.addEventListener("click", enablePwa);
  document.querySelectorAll("[data-skin-opt]").forEach(function(b){
    b.addEventListener("click", function(){
      var v = skinOf(b.getAttribute("data-skin-opt"));
      if(skinOf(st.settings.skin) === v) return;   /* 点已选中的皮肤不做无意义重渲染 */
      st.settings.skin = v;
      save(); applyAppearance(); render();
      var hit = SKINS.filter(function(sk){ return sk.id === v; })[0];
      toast("已切换皮肤：" + (hit ? hit.name : v));
    });
  });
  document.querySelectorAll("[data-theme-opt]").forEach(function(b){
    b.addEventListener("click", function(){
      var v = b.getAttribute("data-theme-opt");
      st.settings.theme = v;
      save(); applyAppearance(); render();
      toast(v === "dark" ? "已切换深色主题" : v === "auto" ? "已跟随系统主题" : "已切换浅色主题");
    });
  });
  document.querySelectorAll("[data-fs]").forEach(function(b){
    b.addEventListener("click", function(){
      st.settings.fontScale = Number(b.getAttribute("data-fs"));
      save(); applyAppearance(); render();
      toast("字号已调整");
    });
  });
  var f = gel("meFeedback"); if(f) f.addEventListener("click", openFeedback);
  if(gel("btnPwdChange")) gel("btnPwdChange").addEventListener("click", submitUserPasswordChange);
  ["pwNew", "pwNew2"].forEach(function(id){
    var el = gel(id);
    if(el) el.addEventListener("keydown", function(e){ if(e.key === "Enter"){ e.preventDefault(); submitUserPasswordChange(); } });
  });
  var spBtn = gel("meSponsor"); if(spBtn) spBtn.addEventListener("click", function(){ openSponsor(false); });
  var cv = gel("radar");
  if(cv){
    var rows = radarRows();
    drawRadar(cv, rows);
    renderRadarList(rows);
    // 列表是动态生成的，绑定必须放在渲染之后
    document.querySelectorAll("[data-topic]").forEach(function(b){
      b.addEventListener("click", function(){ startTopic(b.dataset.topic, 10); });
    });
  }
}

