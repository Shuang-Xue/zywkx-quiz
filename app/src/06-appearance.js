/* ---------- 外观：主题与字号 ---------- */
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
}
function watchSystemTheme(){
  try{
    var mq = window.matchMedia("(prefers-color-scheme: dark)");
    var fn = function(){ if(st && st.settings && st.settings.theme === "auto") applyAppearance(); };
    if(mq.addEventListener) mq.addEventListener("change", fn);
    else if(mq.addListener) mq.addListener(fn);
  }catch(e){}
}

function startTopic(topic){
  var ids = QS.filter(function(q){ return TOPIC_MAP[q.id] === topic; }).map(function(q){ return q.id; });
  if(!ids.length){ toast("这个板块暂时没有题目"); return; }
  st.review = {queue: shuffle(ids), total: ids.length, kind: "topic", label: topic, done: 0};
  st.tab = "practice";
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
  var kept = st.mistakes, keptTotals = st.totals;
  st = freshState();
  st.mistakes = kept || {};
  if(keptTotals) st.totals = keptTotals;
  save();
  serveNext();
}

