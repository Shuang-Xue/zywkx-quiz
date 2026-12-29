/* ---------- 背题「冲刺 30 分钟」（v3.9.1） ---------- */
/* 只抽「高频错题（按刷错次数排）+ 未背过的题」，一屏一题大字，默认自动翻页，
   专门给考前最后一晚用。状态只放内存（st.cram 不进 serializeState，刷新即退出冲刺），
   不碰 queue / used / stats / mistakes / memoDone。 */
var CRAM_N = 40;                 // 一次冲刺抽多少题
var CRAM_STEP = 15000;           // 自动翻页间隔（毫秒）
var cramTimer = null;

function cramPool(){
  var wrong = Object.keys(st.mistakes || {}).map(Number).filter(function(id){
    var q = byId.get(id);
    return q && !q.fimg;
  });
  wrong.sort(function(a, b){ return (Number(st.mistakes[b].n) || 0) - (Number(st.mistakes[a].n) || 0); });
  var picked = wrong.slice(0, CRAM_N);
  var used = {};
  picked.forEach(function(id){ used[id] = 1; });
  var rest = QS.filter(function(q){ return !q.fimg && !used[q.id] && !isMemoDone(q.id); }).map(function(q){ return q.id; });
  return picked.concat(shuffle(rest).slice(0, Math.max(0, CRAM_N - picked.length)));
}
function cramStart(){
  var ids = cramPool();
  if(!ids.length){ toast("这个题库还没有题，先回题库页选一个"); return; }
  st.cram = {ids: ids, i: 0, auto: true, ts: Date.now()};
  st.settings.memo = false;      // 冲刺是独立视图，退出背题正文
  clearAutoNext();
  save(); render();
  toast("冲刺开始 · 共 " + ids.length + " 题");
}
function cramClose(){
  clearCramTimer();
  st.cram = null;
  save(); render();
}
function clearCramTimer(){
  if(cramTimer){ clearTimeout(cramTimer); cramTimer = null; }
}
function cramNext(step){
  var c = st.cram;
  if(!c) return;
  clearCramTimer();
  var i = (Number(c.i) || 0) + (step || 1);
  if(i >= c.ids.length){ c.i = c.ids.length - 1; save(); render(); toast("这一轮冲刺看完了"); return; }
  if(i < 0) i = 0;
  c.i = i;
  save(); render();
}
function cramToggleAuto(){
  if(!st.cram) return;
  st.cram.auto = !st.cram.auto;
  clearCramTimer();
  save(); render();
}
function ensureCramTimer(){
  clearCramTimer();
  if(!st.cram || !st.cram.auto) return;
  // 只在练习页跑：切到「我的」「错题本」或弹窗打开时不许自动翻页 + 重绘
  if(st.tab !== "practice") return;
  cramTimer = setTimeout(function(){
    cramTimer = null;
    if(!st.cram || !st.cram.auto) return;
    if(st.tab !== "practice"){ console.log("[cram] 已离开练习页，自动翻页暂停"); return; }
    cramNext(1);
  }, CRAM_STEP);
}
function cramHTML(){
  var c = st.cram;
  if(!c || !c.ids || !c.ids.length){
    return '<div class="card"><div class="sec">冲刺 30 分钟</div>'
         + '<div class="shade">没有可冲刺的题目。</div>'
         + '<div class="actions"><button class="btn ghost" id="btnCramClose" type="button">退出冲刺</button></div></div>';
  }
  var i = Math.min(Math.max(Number(c.i) || 0, 0), c.ids.length - 1);
  var q = byId.get(c.ids[i]);
  if(!q){
    return '<div class="card"><div class="sec">冲刺 30 分钟</div>'
         + '<div class="shade">题目读取失败，请退出冲刺重进题库。</div>'
         + '<div class="actions"><button class="btn ghost" id="btnCramClose" type="button">退出冲刺</button></div></div>';
  }
  var stem = q.stem.replace(/^\s*【[^】]*】\s*/, "");
  var n = Number(st.mistakes[q.id] && st.mistakes[q.id].n) || 0;
  var meta = '<span class="pill hot">冲刺</span>'
    + '<span class="pill">题库 ' + q.no + '</span>'
    + '<span class="pill dim">第 ' + (i + 1) + ' / ' + c.ids.length + ' 题</span>'
    + (n > 1 ? '<span class="pill hot">错 ' + n + ' 次</span>' : "")
    + (isMemoDone(q.id) ? '<span class="pill dim">已背过</span>' : "");
  var opts = "";
  for(var k = 0; k < q.options.length; k++){
    var right = (k === q.answer);
    opts += '<div class="opt locked' + (right ? " ok" : " dim") + '" data-i="' + k + '">'
          +   '<span class="l">' + LETTERS[k] + '</span>'
          +   '<span class="t">' + esc(q.options[k]) + '</span>'
          +   (right ? '<span class="mark">✓</span>' : "")
          + '</div>';
  }
  var ex = q.ex ? q.ex : '<em>' + LETTERS[q.answer] + '．' + esc(q.options[q.answer]) + '</em>，可对照教材再记一遍。';
  var actions = '<button class="btn ghost" id="btnCramPrev" type="button"' + (i <= 0 ? " disabled" : "") + '>上一题<span class="kbd">←</span></button>'
    + '<button class="btn primary" id="btnCramNext" type="button">下一题<span class="kbd">Enter</span></button>'
    + '<button class="btn ' + (c.auto ? "primary" : "ghost") + '" id="btnCramAuto" type="button">'
    + (c.auto ? "自动翻页：开" : "自动翻页：关") + '</button>'
    + '<button class="btn ghost" id="btnCramDone" type="button">标记已背过<span class="kbd">M</span></button>'
    + '<button class="btn ghost" id="btnCramClose" type="button">退出冲刺</button>';
  return '<div class="card cram">'
    + '<div class="qmeta">' + meta + '</div>'
    + offTag(q)
    + '<div class="stem cramstem">' + esc(stem) + '</div>'
    + '<div class="opts">' + opts + '</div>'
    + '<div class="actions">' + actions + '</div>'
    + '<div class="fb"><div class="ex"><div class="exh">解析</div><div class="ext">' + ex + '</div></div></div>'
    + '<div class="bar"><i style="width:' + Math.round((i + 1) / c.ids.length * 100) + '%"></i></div>'
    + '</div>';
}
function bindCram(){
  var pv = document.getElementById("btnCramPrev");
  if(pv) pv.addEventListener("click", function(){ cramNext(-1); });
  var nx = document.getElementById("btnCramNext");
  if(nx) nx.addEventListener("click", function(){ cramNext(1); });
  var au = document.getElementById("btnCramAuto");
  if(au) au.addEventListener("click", cramToggleAuto);
  var cl = document.getElementById("btnCramClose");
  if(cl) cl.addEventListener("click", cramClose);
  var dn = document.getElementById("btnCramDone");
  if(dn) dn.addEventListener("click", function(){
    if(!st.cram) return;
    var id = st.cram.ids[st.cram.i];
    toggleMemoDone(id);
    save(); render();
  });
  ensureCramTimer();
}
