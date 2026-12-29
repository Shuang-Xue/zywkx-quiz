/* ---------- 收藏夹 ---------- */
function allMarkIds(){
  return Object.keys(st.marks || {}).map(Number).filter(function(id){ return byId.has(id); });
}
function markIds(){
  var cfg = st.settings || {};
  var ids = allMarkIds();
  if(cfg.markTopic) ids = ids.filter(function(id){ return TOPIC_MAP[id] === cfg.markTopic; });
  var sort = cfg.markSort || "recent";
  ids.sort(function(a, b){
    if(sort === "no"){
      var qa = byId.get(a), qb = byId.get(b);
      return (qa ? qa.no : 0) - (qb ? qb.no : 0);
    }
    return (Number(st.marks[b]) || 0) - (Number(st.marks[a]) || 0);
  });
  return ids;
}
/* ---------- 长列表分段渲染（v3.8.7）----------
   错题本 / 收藏夹原来一次性 innerHTML 全量输出，几百条时单次渲染 270ms+，
   并同时生成几百个毛玻璃节点。改成分段：先渲染 WRONG_PAGE 条，
   点「加载更多」再追加，筛选/排序变化时计数归零。 */
var WRONG_PAGE = 50;
function pagedList(ids, limit, itemHTML){
  var n = Math.min(ids.length, Math.max(WRONG_PAGE, Number(limit) || WRONG_PAGE));
  var out = [];
  for(var i = 0; i < n; i++){
    var h = itemHTML(ids[i]);
    if(h) out.push(h);
  }
  var more = "";
  if(ids.length > n){
    more = '<div class="more-wrap"><button class="btn ghost" id="btnMoreList">加载更多（还有 '
         + (ids.length - n) + ' 题）</button></div>';
  }
  try{ console.log("[perf] 列表渲染 " + n + "/" + ids.length + " 条"); }catch(e){}
  return { html: out.join(""), more: more };
}
function bindMoreList(){
  var b = document.getElementById("btnMoreList");
  if(!b) return;
  b.addEventListener("click", function(){
    var cfg = st.settings || {};
    cfg.wrongLimit = (Number(cfg.wrongLimit) || WRONG_PAGE) + WRONG_PAGE;
    cfg.markLimit = (Number(cfg.markLimit) || WRONG_PAGE) + WRONG_PAGE;
    try{ console.log("[perf] 加载更多 -> " + cfg.wrongLimit + " 条/页"); }catch(e){}
    save(); render();
  });
}

function toggleMark(id){
  if(!byId.has(id)) return;
  if(st.marks[id]){
    delete st.marks[id];
    toast("已取消收藏");
  }else{
    st.marks[id] = Date.now();
    toast("已加入收藏夹");
  }
  save(); render();
}
function marksHTML(){
  var all = allMarkIds();
  if(!all.length){
    return '<div class="card"><div class="empty"><div class="big">☆</div>还没有收藏的题目'
      + '<div style="font-size:12px;color:var(--ink3);margin-top:6px">练习时点题目上方的「☆ 收藏」即可加入</div>'
      + '</div></div>';
  }
  var cfg = st.settings || {};
  var ids = markIds();
  var label = cfg.markTopic ? (ids.length + " / " + all.length) : String(all.length);
  var head = '<div class="wh"><h2>收藏夹</h2><span class="pill">' + label + ' 题</span>'
    + '<span class="sp"><button class="btn primary sm" id="btnMarkPractice">开始练习</button>'
    + '<button class="btn ghost sm" id="btnMarkExport">导出</button>'
    + '<button class="btn ghost sm" id="btnMarkClear">清空</button></span></div>';
  var topicOpts = '<option value="">全部板块（' + all.length + '）</option>'
    + TOPICS.map(function(tt){
        var c = all.filter(function(id){ return TOPIC_MAP[id] === tt; }).length;
        return '<option value="' + tt + '"' + (cfg.markTopic === tt ? " selected" : "") + '>'
             + tt + '（' + c + '）</option>';
      }).join("");
  var sortOpts = [["recent", "最近收藏"], ["no", "按题号"]].map(function(o){
    return '<option value="' + o[0] + '"' + ((cfg.markSort || "recent") === o[0] ? " selected" : "") + '>'
         + o[1] + '</option>';
  }).join("");
  var filter = '<div class="wfilter"><select id="markTopic">' + topicOpts + '</select>'
             + '<select id="markSort">' + sortOpts + '</select></div>';
  if(!ids.length){
    return head + filter + '<div class="card"><div class="empty">这个板块还没有收藏</div></div>';
  }
  var list = pagedList(ids, cfg.markLimit, function(id){
    var q = byId.get(id);
    var stem = q.stem.replace(/^\s*【[^】]*】\s*/, "");
    return '<details class="witem" data-id="' + id + '"><summary>'
      + '<span class="qs"><span class="no">题库 ' + q.no + '</span>'
      + esc(stem.slice(0, 40)) + (stem.length > 40 ? "…" : "") + '</span>'
      + '<span class="arw">›</span></summary></details>';
  });
  return head + filter + list.html + list.more;
}
function bindMarks(){
  bindMoreList();
  var p = document.getElementById("btnMarkPractice");
  if(p) p.addEventListener("click", startMarked);
  var e = document.getElementById("btnMarkExport");
  if(e) e.addEventListener("click", exportMarks);
  var mt = document.getElementById("markTopic");
  if(mt) mt.addEventListener("change", function(){ st.settings.markTopic = mt.value; st.settings.markLimit = WRONG_PAGE; save(); render(); });
  var ms = document.getElementById("markSort");
  if(ms) ms.addEventListener("change", function(){ st.settings.markSort = ms.value; st.settings.markLimit = WRONG_PAGE; save(); render(); });
  var c = document.getElementById("btnMarkClear");
  if(c) c.addEventListener("click", function(){
    if(!Object.keys(st.marks || {}).length) return;
    if(!confirm("清空收藏夹？此操作不可撤销。")) return;
    st.marks = {};
    save(); render();
    toast("收藏夹已清空");
  });
  document.querySelectorAll(".witem").forEach(function(d){
    d.addEventListener("toggle", function(){
      if(!d.open || d.dataset.rendered) return;
      d.dataset.rendered = "1";
      d.insertAdjacentHTML("beforeend", witemBody(Number(d.dataset.id)));
    });
  });
  // 只练这题：收藏夹里的 [data-retry] 也要能点（原来这个委托只在 bindWrong 里，
  // 登录后直接进收藏夹展开题目时按钮没反应）。标记放在 #view 上，两个页面共用一次绑定。
  var view = document.getElementById("view");
  if(view && !view.dataset.retryBound){
    view.dataset.retryBound = "1";
    view.addEventListener("click", function(e){
      var b = e.target.closest ? e.target.closest("[data-retry]") : null;
      if(!b || !b.dataset.retry) return;
      try{ console.log("[marks] 只练这题 id=" + b.dataset.retry); }catch(err){}
      reviewOne(Number(b.dataset.retry), "single");
    });
  }
}
function startMarked(){
  var ids = allMarkIds();
  if(!ids.length){ toast("还没有收藏的题目"); return; }
  st.review = { queue: shuffle(ids), total: ids.length, kind: "marked" };
  st.tab = "practice";
  clearHist();
  serveNext();
  save(); render();
}
function exportMarks(){
  var ids = allMarkIds();
  if(!ids.length){ toast("收藏夹是空的"); return; }
  ids.sort(function(a, b){
    var qa = byId.get(a), qb = byId.get(b);
    return (qa ? qa.no : 0) - (qb ? qb.no : 0);
  });
  var body = ids.map(function(id, i){
    var q = byId.get(id);
    var opts = q.options.map(function(o, k){
      return '<li class="' + (k === q.answer ? "ok" : "") + '"><b>' + LETTERS[k] + '．</b>' + esc(o) + '</li>';
    }).join("");
    var topic = TOPIC_MAP[id] ? ' <em>' + TOPIC_MAP[id] + '</em>' : "";
    return '<section>'
      + '<h3><span class="idx">' + (i + 1) + '</span>题库 ' + q.no + topic + '</h3>'
      + '<p class="stem">' + esc(q.stem.replace(/^\s*【[^】]*】\s*/, "")) + '</p>'
      + '<ul class="opts">' + opts + '</ul>'
      + '<p class="ans">正确答案：' + LETTERS[q.answer] + '．' + esc(q.options[q.answer]) + '</p>'
      + (q.ex ? '<p class="ex"><b>解析</b>' + q.ex + '</p>' : '')
      + '</section>';
  }).join("");
  var bk = BANK_MAP[st.activeBank];
  var doc = '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">'
    + '<title>' + esc(bk ? bk.name : "") + ' · 收藏夹 ' + todayKey() + '</title>'
    + '<style>'
    + '*{box-sizing:border-box}body{margin:0;padding:30px 28px 60px;color:#241f19;background:#fff;'
    + 'font-family:-apple-system,"PingFang SC","Microsoft YaHei",sans-serif;line-height:1.75;font-size:14px}'
    + 'h1{font-family:"Songti SC",serif;font-size:22px;margin:0 0 6px;letter-spacing:.04em}'
    + 'h1 span{color:#b23a2e}'
    + '.meta{font-size:12px;color:#918878;margin-bottom:20px}'
    + 'section{border-bottom:1px dashed #ddd5c6;padding:12px 0 16px;page-break-inside:avoid}'
    + 'h3{font-size:14px;margin:0 0 8px;color:#5d5548;font-weight:600}'
    + 'h3 .idx{display:inline-block;min-width:22px;height:22px;line-height:22px;text-align:center;'
    + 'background:#b23a2e;color:#fff;border-radius:50%;font-size:11.5px;margin-right:8px}'
    + 'h3 em{font-style:normal;font-size:11px;color:#a8823f;background:#faf6ec;border-radius:4px;padding:1px 6px;margin-left:6px}'
    + '.stem{margin:0 0 8px}'
    + 'ul.opts{list-style:none;margin:0;padding:0}ul.opts li{padding:2px 0}'
    + 'ul.opts li.ok{color:#2f6b5a;font-weight:600}'
    + 'p.ans{font-size:13px;color:#2f6b5a;margin:8px 0 0}'
    + 'p.ex{font-size:12.5px;color:#5d5548;background:#faf6ec;border-left:3px solid #c9b990;padding:8px 12px;margin:10px 0 0}'
    + 'p.ex b{display:block;font-size:10.5px;letter-spacing:.14em;color:#a8823f;margin-bottom:2px}'
    + '@media print{body{padding:0 6mm}section{page-break-inside:avoid}}'
    + '</style></head><body>'
    + '<h1><span>' + esc(bk ? bk.name : "") + '</span> · 收藏夹</h1>'
    + '<div class="meta">共 ' + ids.length + ' 题 · ' + esc(st.nickname || "同学") + ' · 导出于 ' + todayKey() + '</div>'
    + body
    + '</body></html>';
  downloadText(doc, "收藏夹-" + todayKey() + ".html", "text/html");
  toast("已导出 " + ids.length + " 道收藏题");
}

/* v3.9.0：倒计时改按题库取日期（examDateOf / examDaysLeft 在 02-state.js），
   题库选择页列出每个库自己的考试日，练习页顶部再显示当前库的剩余天数。 */
function examBannerHTML(){
  var rows = (DATA.banks || []).map(function(b){
    var d = examDaysLeft(b.id), nm = esc(examNameOf(b.id));
    if(d == null) return "";
    var cls = d < 0 ? " over" : (d === 0 ? " today" : "");
    var txt = d < 0 ? (nm + ' 已过 ' + (-d) + ' 天')
            : d === 0 ? (nm + ' 就是今天，稳住！')
            : (nm + ' 还有 <b>' + d + '</b> 天');
    return '<div class="exambar' + cls + '">' + txt + '</div>';
  }).filter(function(x){ return x; }).join("");
  return rows;
}
/* 练习页顶部：今日到期复习 + 本库考试倒计时，两者都为空则不占位置 */
function dayBarHTML(){
  var due = dueReview().length;
  var srsOn = !!(st.settings && st.settings.srs);
  var d = examDaysLeft();
  var nm = esc(examNameOf());
  if(!due && d == null) return "";
  var left = "";
  if(d != null){
    left = d < 0 ? ('<span class="db-days">' + nm + ' 已过 ' + (-d) + ' 天</span>')
         : d === 0 ? ('<span class="db-days">' + nm + ' 就是今天</span>')
         : ('<span class="db-days">距 ' + nm + ' <b>' + d + '</b> 天</span>');
  }
  var right = "";
  if(due){
    right = '<span class="due">今日到期 <b>' + due + '</b> 题</span>'
          + '<button class="btn primary sm" id="btnDueReview" type="button">开始复习</button>';
  }else if(d != null){
    right = '<span class="due">今天没有到期复习</span>';
  }
  var off = (!srsOn && right) ? ' <span class="db-sep">·</span> <span>间隔复习已关闭</span>' : "";
  return '<div class="daybar">' + left + off + right + '</div>';
}
function exportProgress(){
  var doc = JSON.stringify(serializeState(), null, 2);
  downloadText(doc, "抽题进度备份-" + todayKey() + ".json", "application/json");
  toast("已导出进度备份");
}
function importProgress(e){
  var f = e && e.target && e.target.files && e.target.files[0];
  if(!f) return;
  var rd = new FileReader();
  rd.onload = function(){
    try{
      var j = JSON.parse(String(rd.result));
      var s = normalizeState(j);
      if(!s || !s.banks || !Object.keys(s.banks).length) throw new Error("文件不含进度数据");
      st = s;
      st.tab = "banks";
      save();
      render();
      toast("进度已导入，请选择题库继续");
    }catch(err){
      toast("导入失败：" + (err && err.message ? err.message : "文件格式不对"));
    }
    try{ e.target.value = ""; }catch(_){}
  };
  rd.readAsText(f);
}

function wrongSorted(){
  var cfg = st.settings || {};
  var ids = Object.keys(st.mistakes).map(Number);
  if(cfg.wrongTopic){
    ids = ids.filter(function(id){ return TOPIC_MAP[id] === cfg.wrongTopic; });
  }
  var sort = cfg.wrongSort || "recent";
  ids.sort(function(a, b){
    var ma = st.mistakes[a] || {}, mb = st.mistakes[b] || {};
    if(sort === "no"){
      var qa = byId.get(a), qb = byId.get(b);
      return (qa ? qa.no : 0) - (qb ? qb.no : 0);
    }
    if(sort === "worst"){
      var na = Number(ma.n) || 0, nb = Number(mb.n) || 0;
      if(nb !== na) return nb - na;
      return (Number(mb.ts) || 0) - (Number(ma.ts) || 0);
    }
    return (Number(mb.ts) || 0) - (Number(ma.ts) || 0);
  });
  return ids;
}

function wrongHTML(){
  var all = Object.keys(st.mistakes).map(Number);
  if(!all.length){
    return '<div class="card"><div class="empty"><div class="big">✓</div>还没有错题，继续保持～</div></div>';
  }
  var cfg = st.settings || {};
  var ids = wrongSorted();
  var label = cfg.wrongTopic ? (ids.length + " / " + all.length) : String(all.length);

  var head = '<div class="wh"><h2>错题本</h2><span class="pill">' + label + ' 题</span>'
           + '<span class="sp"><button class="btn primary sm" id="btnReviewAll">开始重练</button>'
           + '<button class="btn ghost sm" id="btnExport">导出</button>'
           + '<button class="btn ghost sm" id="btnClear">清空</button></span></div>';

  var topicOpts = '<option value="">全部板块（' + all.length + '）</option>'
    + TOPICS.map(function(t){
        var c = all.filter(function(id){ return TOPIC_MAP[id] === t; }).length;
        return '<option value="' + t + '"' + (cfg.wrongTopic === t ? " selected" : "") + '>'
             + t + '（' + c + '）</option>';
      }).join("");
  var sortOpts = [["recent", "最近错的"], ["no", "按题号"], ["worst", "错得最多"]]
    .map(function(o){
      return '<option value="' + o[0] + '"' + ((cfg.wrongSort || "recent") === o[0] ? " selected" : "") + '>'
           + o[1] + '</option>';
    }).join("");
  var filter = '<div class="wfilter"><select id="wTopic">' + topicOpts + '</select>'
             + '<select id="wSort">' + sortOpts + '</select></div>';

  if(!ids.length){
    return head + filter + '<div class="card"><div class="empty">这个板块暂时还没有错题</div></div>';
  }

  // 折叠内容按需渲染：只输出 summary，正文在展开时插入；列表本身分段渲染
  var list = pagedList(ids, cfg.wrongLimit, function(id){
    var q = byId.get(id), m = st.mistakes[id] || {};
    if(!q) return "";
    var tag = m.passed ? '<span class="wtag pass">不会</span>' : '<span class="wtag wrong">答错</span>';
    var cnt = (Number(m.n) || 0) > 1 ? '<span class="wn">×' + m.n + '</span>' : "";
    var stem = q.stem.replace(/^\s*【[^】]*】\s*/, "");
    return '<details class="witem" data-id="' + id + '"><summary>' + tag + cnt
         + '<span class="qs">' + esc(stem.slice(0, 46)) + (stem.length > 46 ? "…" : "") + '</span>'
         + '<span class="arw">›</span></summary></details>';
  });
  return head + filter + list.html + list.more;
}

function witemBody(id){
  var q = byId.get(id), m = st.mistakes[id] || {};
  if(!q) return "";
  var body = '<div class="wbody">';
  body += '<div class="row" style="color:var(--ink)">' + esc(q.stem.replace(/^\s*【[^】]*】\s*/, "")) + '</div>';
  body += '<div class="row">你的选择：<b>' + (m.passed || m.picked == null ? "未作答" : LETTERS[m.picked] + "．" + esc(q.options[m.picked])) + '</b></div>';
  body += '<div class="row">正确答案：<b>' + LETTERS[q.answer] + '．' + esc(q.options[q.answer]) + '</b></div>';
  body += '<div class="opts">';
  for(var i = 0; i < q.options.length; i++){
    var c = "opt locked", mk = "";
    if(i === q.answer){ c += " ok"; mk = '<span class="mark">✓</span>'; }
    else if(!m.passed && m.picked === i){ c += " no"; mk = '<span class="mark">✕</span>'; }
    else { c += " dim"; }
    body += '<div class="' + c + '"><span class="l">' + LETTERS[i] + '</span><span class="t">'
          + esc(q.options[i]) + '</span>' + mk + '</div>';
  }
  body += '</div>';
  if(q.ex) body += '<div class="ex" style="margin-top:12px"><div class="exh">解 析</div><div class="ext">' + q.ex + '</div></div>';
  body += '<div class="actions"><button class="btn ghost sm" data-retry="' + id + '">只练这题</button></div>';
  body += '</div>';
  return body;
}

