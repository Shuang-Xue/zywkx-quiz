/* ---------- 外观：主题、字号与皮肤 ---------- */
/* v3.8.8 皮肤中心：预设只在 CSS 里换底色 / 强调色 token，JS 只负责落 data-skin。
   sp/spd 是选择器里的渐变预览底色，sa 是强调色点，sb1/sb2 是背景光斑色。 */
var SKINS = [
  { id: "glass", name: "液态玻璃", desc: "冷调极光 · 默认",
    sp: "#e9eef9", spd: "#dde5f5", sa: "#e0533f", sb1: "rgba(255,116,92,.95)", sb2: "rgba(78,138,255,.92)" },
  { id: "paper", name: "宣纸", desc: "米白纸面 · 久看不累",
    sp: "#f5efe2", spd: "#ece3d2", sa: "#b8452f", sb1: "rgba(228,152,96,.6)", sb2: "rgba(162,132,79,.45)" },
  { id: "jade", name: "青玉", desc: "淡青底色 · 清爽",
    sp: "#e3efe9", spd: "#d5e6dd", sa: "#1a7f63", sb1: "rgba(96,206,160,.7)", sb2: "rgba(86,160,236,.55)" },
  { id: "dusk", name: "暮山", desc: "藕紫夜色 · 柔和",
    sp: "#ebe9f7", spd: "#e0ddf0", sa: "#6c5ce0", sb1: "rgba(138,118,244,.7)", sb2: "rgba(255,124,196,.55)" }
];
function skinOf(id){
  for(var i = 0; i < SKINS.length; i++){ if(SKINS[i].id === id) return id; }
  return "glass";
}
function resolveTheme(t){
  if(t === "auto"){
    try{ return (window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches) ? "dark" : "light"; }
    catch(e){ return "light"; }
  }
  return (t === "dark") ? "dark" : "light";
}
function applyAppearance(){
  var cfg = (st && st.settings) ? st.settings : {};
  var theme = resolveTheme(cfg.theme || "light");
  if(document.documentElement.getAttribute("data-theme") !== theme){
    document.documentElement.setAttribute("data-theme", theme);
  }
  var f = Number(cfg.fontScale);
  if(!(f >= 0 && f <= 2)) f = 1;
  document.documentElement.style.setProperty("--fs", String([0.94, 1, 1.12][f]));
  /* 皮肤：只改 data-skin，配色全部在 CSS 的 [data-skin="…"] 块里 */
  var skin = skinOf(cfg.skin);
  if(document.documentElement.getAttribute("data-skin") !== skin){
    document.documentElement.setAttribute("data-skin", skin);
    try{ console.log("[skin] 切换皮肤=" + skin); }catch(e){}
  }
}
function watchSystemTheme(){
  try{
    var mq = window.matchMedia("(prefers-color-scheme: dark)");
    var fn = function(){ if(st && st.settings && st.settings.theme === "auto") applyAppearance(); };
    if(mq.addEventListener) mq.addEventListener("change", fn);
    else if(mq.addListener) mq.addListener(fn);
  }catch(e){}
}

function startTopic(topic, limit){
  var ids = QS.filter(function(q){ return TOPIC_MAP[q.id] === topic; }).map(function(q){ return q.id; });
  if(!ids.length){ toast("这个板块暂时没有题目"); return; }
  var queue = shuffle(ids);
  if(limit && queue.length > limit) queue = queue.slice(0, limit);
  st.review = {queue: queue, total: queue.length, kind: "topic", label: topic, done: 0};
  st.tab = "practice";
  clearHist();
  save(); serveNext();
}
function quitReview(){
  var rk = (st.review && st.review.kind) || "wrong";
  var lb = st.review && st.review.label;
  st.review = null; st.cur = null;
  if(rk === "topic") st.tab = "me";
  else if(rk === "single") st.tab = "practice";
  else if(rk === "marked") st.tab = "marks";
  save(); render();
  if(rk === "topic") toast("已退出「" + lb + "」专项");
  else if(rk === "single") toast("已退出单题练习");
  else if(rk === "marked") toast("已退出收藏练习");
  else toast("已退出错题重练");
}
function clearMistakes(){
  if(!Object.keys(st.mistakes).length){ toast("错题本已经是空的"); return; }
  if(!confirm("确定清空错题本？此操作不可撤销。")) return;
  st.mistakes = {};
  save(); render(); toast("错题本已清空");
}
function restart(){
  if(!confirm("重新开始一轮？本轮进度与正确率会清零，错题本保留。")) return;
  // 只重开当前题库这一轮：不能走 freshState()，否则收藏/背题标记/打卡/累计/模考历史全被清空
  try{ console.log("[restart] 重开一轮 bank=" + st.activeBank + " marks=" + Object.keys(st.marks || {}).length); }catch(e){}
  newRound(true);
}

