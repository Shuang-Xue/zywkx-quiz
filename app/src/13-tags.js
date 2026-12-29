/* ---------- 考点标签网（v3.9.1） ---------- */
/* 标签由构建期打在题目上（q.tg = [[类型, 名称], ...]，见 app/build.py 的 TAG_RULES），
   前端只做渲染与跳转：点标签 → 按 tags.json 的跨题库索引列出同考点的其他题。
   索引取不到（离线版 / 演示版 / 老旧缓存）时退化为在当前已加载题库里找。 */
var TAG_INDEX = null;          // {name: {k, b: {bank: [id...]}}}
var TAG_INDEX_LOADING = null;
var TAG_PANEL = null;          // 当前打开的标签名
var TAG_PANEL_BANK = "";       // 标签面板的主视角题库（默认当前库，可切到别的库）

function qTags(q){ return (q && q.tg) ? q.tg : []; }
/* 题干下方一行可点标签；没有标签时返回空串，不影响原有排版 */
function tagHTML(q, cls){
  var tg = qTags(q);
  if(!tg.length) return "";
  var html = "";
  for(var i = 0; i < tg.length; i++){
    var kind = tg[i][0], name = tg[i][1];
    html += '<button class="tg" type="button" data-tag="' + esc(name) + '" data-tagk="' + esc(kind) + '">'
          +   '<i>' + esc(kind) + '</i>' + esc(name)
          + '</button>';
  }
  return '<div class="tags' + (cls ? " " + cls : "") + '">' + html + '</div>';
}
function tagIndexOf(name){
  return (TAG_INDEX && TAG_INDEX[name]) ? TAG_INDEX[name] : null;
}
function loadTagIndex(){
  if(TAG_INDEX) return Promise.resolve(TAG_INDEX);
  if(TAG_INDEX_LOADING) return TAG_INDEX_LOADING;
  TAG_INDEX_LOADING = fetch("tags.json" + _shareQuery())
    .then(function(r){ if(!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
    .then(function(j){ TAG_INDEX = (j && j.index) || {}; return TAG_INDEX; })
    .catch(function(){ TAG_INDEX = {}; return TAG_INDEX; })
    .then(function(v){ TAG_INDEX_LOADING = null; return v; });
  return TAG_INDEX_LOADING;
}
/* 没有索引时的兜底：当前题库里扫一遍 */
function tagLocalHits(name){
  var out = {};
  QS.forEach(function(q){
    var tg = qTags(q);
    for(var i = 0; i < tg.length; i++){
      if(tg[i][1] === name){ (out[st.activeBank] = out[st.activeBank] || []).push(q.id); break; }
    }
  });
  return out;
}
function tagEntries(name){
  var e = tagIndexOf(name);
  if(e && e.b) return { kind: e.k || "", banks: e.b };
  var local = tagLocalHits(name);
  var tg = (byId.get(st.cur) || {}).tg || [];
  var kind = "";
  for(var i = 0; i < tg.length; i++){ if(tg[i][1] === name) kind = tg[i][0]; }
  return { kind: kind, banks: local };
}

/* ---------- 考点面板 ---------- */
function openTagPanel(name){
  TAG_PANEL = name;
  TAG_PANEL_BANK = st.activeBank;
  var m = document.getElementById("mTag");
  if(!m) return;
  bindTagPanelOnce();
  m.hidden = false;
  renderTagPanel();
  loadTagIndex().then(function(){ if(TAG_PANEL === name) renderTagPanel(); });
}
function closeTagPanel(){
  TAG_PANEL = null;
  var m = document.getElementById("mTag");
  if(m) m.hidden = true;
}
function tagBankName(bid){
  var b = BANK_MAP[bid];
  if(!b) return bid;
  return b.parent ? ((BANK_MAP[b.parent] || {}).name || bid) + " · " + b.name : b.name;
}
async function renderTagPanel(){
  var body = document.getElementById("tagBody");
  var title = document.getElementById("tagTitle");
  if(!body || !TAG_PANEL) return;
  var ent = tagEntries(TAG_PANEL);
  var banks = ent.banks || {};
  var ids = Object.keys(banks);
  var total = ids.reduce(function(s, k){ return s + banks[k].length; }, 0);
  if(title) title.innerHTML = '<i>' + esc(ent.kind || "考点") + '</i>' + esc(TAG_PANEL);
  if(!total){
    body.innerHTML = '<div class="shade">还没有其他题目命中这个考点。可以把这个标签当成你自己的记忆锚点。</div>';
    return;
  }
  // 主视角题库：优先当前库，否则取题最多的那个库
  if(ids.indexOf(TAG_PANEL_BANK) < 0){
    TAG_PANEL_BANK = ids.slice().sort(function(a, b){ return banks[b].length - banks[a].length; })[0];
  }
  var tabs = ids.map(function(bid){
    return '<button class="tagbank' + (bid === TAG_PANEL_BANK ? " on" : "") + '" type="button" data-tagbank="' + esc(bid) + '">'
         +   esc(BANK_MAP[bid] ? BANK_MAP[bid].short || BANK_MAP[bid].name : bid)
         +   '<b>' + banks[bid].length + '</b></button>';
  }).join("");
  var list = banks[TAG_PANEL_BANK] || [];
  var loading = !(BANK_MAP[TAG_PANEL_BANK] && BANK_MAP[TAG_PANEL_BANK].loaded);
  var rows = "";
  if(!loading){
    var qs = [];
    if(TAG_PANEL_BANK === st.activeBank){ qs = QS; }
    else { qs = (BANK_MAP[TAG_PANEL_BANK] || {}).questions || []; }
    var map = new Map(qs.map(function(q){ return [q.id, q]; }));
    rows = list.map(function(id){
      var q = map.get(id);
      if(!q) return "";
      var stem = q.stem.replace(/^\s*【[^】]*】\s*/, "");
      if(stem.length > 48) stem = stem.slice(0, 48) + "…";
      return '<button class="tgi" type="button" data-tagjump="' + esc(TAG_PANEL_BANK) + '" data-tagid="' + id + '">'
           +   '<span class="no">' + (q.no || id) + '</span>' + esc(stem)
           + '</button>';
    }).join("");
  }
  // 命中几十题时列表很长，练题按钮要放在列表上方，否则得滚到底才看得见
  body.innerHTML = '<div class="tagbanks">' + tabs + '</div>'
    + '<div class="tagtop"><div class="shade" id="tagHint">共 ' + total + ' 道题命中「' + esc(TAG_PANEL) + '」，分布在 ' + ids.length + ' 个题库。</div>'
    + '<button class="btn primary tagdrill" type="button" data-tagdrill="' + esc(TAG_PANEL_BANK) + '">练这个考点的 10 题</button></div>'
    + (loading ? '<div class="shade">正在加载该题库题目…</div>' : rows)
    + '<div class="actions"><button class="btn ghost" type="button" id="tagClose2">关闭</button></div>';
  if(loading){
    var okLoad = await ensureBankData(TAG_PANEL_BANK);
    if(TAG_PANEL && okLoad) renderTagPanel();
  }
}
/* 从标签面板跳题：同库直接单题练习，跨库先切库再进 */
async function tagJump(bankId, id){
  closeTagPanel();
  if(bankId === st.activeBank){ reviewOne(id); return; }
  await switchBank(bankId);
  if(st.activeBank === bankId) reviewOne(id);
}
/* 该考点在当前库的专项卷（不足 10 题就全练） */
function tagDrill(bankId){
  var name = TAG_PANEL;                 // 必须先存：closeTagPanel() 会把 TAG_PANEL 置空
  if(!name){ try{ console.warn("[tag] 面板已关闭，忽略考点练题"); }catch(e){} return; }
  if(bankId && bankId !== st.activeBank){
    try{ console.log("[tag] 跨库练考点 " + name + " bank=" + bankId + "（当前 " + st.activeBank + "）"); }catch(e){}
    closeTagPanel();
    switchBank(bankId).then(function(){ startTopicTag(name); });
    return;
  }
  try{ console.log("[tag] 同库练考点 " + name + " bank=" + st.activeBank); }catch(e){}
  closeTagPanel();
  startTopicTag(name);
}
function startTopicTag(name){
  var ids = QS.filter(function(q){
    return qTags(q).some(function(t){ return t[1] === name; });
  }).map(function(q){ return q.id; });
  if(!ids.length){ toast("当前题库没有这个考点的题"); return; }
  st.review = {queue: shuffle(ids).slice(0, 10), total: Math.min(10, ids.length), kind: "tag", label: name, done: 0};
  st.tab = "practice";
  clearHist();
  save(); serveNext();
}

/* 退出按钮文案：专项 / 考点 / 单题 / 收藏 / 重练 */
function reviewQuitLabel(){
  var k = (st.review && st.review.kind) || "";
  return k === "topic" ? "专项" : k === "tag" ? "考点" : k === "single" ? "单题" : k === "marked" ? "收藏" : "重练";
}

/* 弹层事件：绑在 #mTag 上，绑一次即可（弹层 DOM 不随 render() 重建） */
function bindTagPanelOnce(){
  var m = document.getElementById("mTag");
  if(!m || m.dataset.bound) return;
  m.dataset.bound = "1";
  m.addEventListener("click", function(e){
    var el = e.target;
    if(el === m || (el.closest && (el.closest("#tagClose") || el.closest("#tagClose2")))){ closeTagPanel(); return; }
    var bankBtn = el.closest ? el.closest("[data-tagbank]") : null;
    if(bankBtn){ TAG_PANEL_BANK = bankBtn.dataset.tagbank; renderTagPanel(); return; }
    var drill = el.closest ? el.closest("[data-tagdrill]") : null;
    if(drill){ tagDrill(drill.dataset.tagdrill); return; }
    var jump = el.closest ? el.closest("[data-tagjump]") : null;
    if(jump){ tagJump(jump.dataset.tagjump, Number(jump.dataset.tagid)); return; }
  });
}
/* #view 里的标签点击：委托绑一次，练习页 / 背题 / 冲刺都能用 */
function bindTagClicks(){
  var view = document.getElementById("view");
  if(!view || view.dataset.tagBound) return;
  view.dataset.tagBound = "1";
  view.addEventListener("click", function(e){
    var t = e.target.closest ? e.target.closest("[data-tag]") : null;
    if(t && t.dataset.tag) openTagPanel(t.dataset.tag);
  });
}
