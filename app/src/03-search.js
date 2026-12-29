/* ---------- 题库检索 ---------- */
var sTimer = null;
function openSearch(){
  if(!currentUser) return;
  gel("mSearch").hidden = false;
  gel("sInput").value = "";
  gel("sRes").innerHTML = '<div class="sres-empty">共 ' + TOTAL + ' 题，可按题号、题干或选项内容查找。</div>';
  setTimeout(function(){ try{ gel("sInput").focus(); }catch(e){} }, 80);
}
function closeSearch(){ gel("mSearch").hidden = true; }
function searchQuestions(kw){
  var raw = String(kw || "").trim();
  if(!raw) return [];
  var low = raw.toLowerCase();
  var num = /^\d+$/.test(raw) ? Number(raw) : 0;
  var exact = [], hitNo = [], hitStem = [], hitOpt = [];
  for(var i = 0; i < QS.length; i++){
    var q = QS[i];
    if(num && q.no === num){ exact.push(q); continue; }
    if(num && String(q.no).indexOf(raw) === 0 && hitNo.length < 8){ hitNo.push(q); continue; }
    if(q.stem.toLowerCase().indexOf(low) >= 0){ hitStem.push(q); continue; }
    for(var j = 0; j < q.options.length; j++){
      if(String(q.options[j]).toLowerCase().indexOf(low) >= 0){ hitOpt.push(q); break; }
    }
  }
  return exact.concat(hitNo, hitStem, hitOpt).slice(0, 30);
}
function renderSearch(){
  var kw = gel("sInput").value;
  if(!String(kw).trim()){
    gel("sRes").innerHTML = '<div class="sres-empty">共 ' + TOTAL + ' 题，可按题号、题干或选项内容查找。</div>';
    return;
  }
  var list = searchQuestions(kw);
  if(!list.length){
    gel("sRes").innerHTML = '<div class="sres-empty">没有匹配的题目，换个关键词试试。</div>';
    return;
  }
  gel("sRes").innerHTML = list.map(function(q){
    var stem = esc(q.stem.replace(/^\s*【[^】]*】\s*/, ""));
    var tag = TOPIC_MAP[q.id] ? '<span class="stag">' + TOPIC_MAP[q.id] + '</span>' : "";
    return '<div class="sres" data-qid="' + q.id + '"><div class="sno">题库 ' + q.no + tag
         + (q.off ? '<span class="stag">可能非本库 · ' + esc(q.off) + '</span>' : '') + '</div>'
         + '<div class="sstem">' + stem + '</div></div>';
  }).join("");
}
function bindSearch(){
  var inp = gel("sInput");
  if(inp) inp.addEventListener("input", function(){
    clearTimeout(sTimer);
    sTimer = setTimeout(renderSearch, 160);
  });
  var rs = gel("sRes");
  if(rs) rs.addEventListener("click", function(e){
    var item = e.target.closest ? e.target.closest("[data-qid]") : null;
    if(!item) return;
    closeSearch();
    reviewOne(Number(item.dataset.qid), "single");
  });
}

/* ---------- 错题导出 ---------- */
function downloadText(text, name, mime){
  var blob = new Blob([text], { type: (mime || "text/html") + ";charset=utf-8" });
  var url = URL.createObjectURL(blob);
  var a = document.createElement("a");
  a.href = url; a.download = name;
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  setTimeout(function(){ try{ URL.revokeObjectURL(url); a.remove(); }catch(e){} }, 2000);
}
function exportMistakes(){
  var ids = Object.keys(st.mistakes).map(Number);
  if(!ids.length){ toast("错题本是空的"); return; }
  ids.sort(function(a, b){
    var qa = byId.get(a), qb = byId.get(b);
    return (qa ? qa.no : 0) - (qb ? qb.no : 0);
  });
  var name = (st.nickname || "同学");
  // 导出的独立 HTML 不继承页面 :root 变量，标题与文件名要跟当前题库走
  var bk = BANK_MAP[st.activeBank] || {};
  var bankName = bk.name || "题库";
  try{ console.log("[export] 错题本 bank=" + st.activeBank + " 题数=" + ids.length); }catch(e){}
  var body = ids.map(function(id, i){
    var q = byId.get(id), m = st.mistakes[id] || {};
    if(!q) return "";                 // 题号失效（换库/题库改版）时跳过，别让导出整页崩掉
    var opts = q.options.map(function(o, k){
      var cls = "dim";
      if(k === q.answer) cls = "ok";
      else if(!m.passed && m.picked === k) cls = "no";
      return '<li class="' + cls + '"><b>' + LETTERS[k] + '．</b>' + esc(o) + '</li>';
    }).join("");
    var yours = (m.passed || m.picked == null) ? "未作答" : (LETTERS[m.picked] + "．" + esc(q.options[m.picked]));
    var topic = TOPIC_MAP[id] ? ' <em>' + TOPIC_MAP[id] + '</em>' : "";
    return '<section>'
      + '<h3><span class="idx">' + (i + 1) + '</span>题库 ' + q.no + topic + '</h3>'
      + '<p class="stem">' + esc(q.stem.replace(/^\s*【[^】]*】\s*/, "")) + '</p>'
      + '<ul class="opts">' + opts + '</ul>'
      + '<p class="ans"><span class="bad">你的答案：' + yours + '</span>'
      + '<span class="good">正确答案：' + LETTERS[q.answer] + '．' + esc(q.options[q.answer]) + '</span></p>'
      + (q.ex ? '<p class="ex"><b>解析</b>' + q.ex + '</p>' : '')
      + '</section>';
  }).join("");

  var doc = '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">'
    + '<title>' + esc(bankName) + ' · 错题本 ' + todayKey() + '</title>'
    + '<style>'
    + '*{box-sizing:border-box}body{margin:0;padding:34px 30px 60px;background:#fff;color:#241f19;'
    + 'font-family:-apple-system,"PingFang SC","Microsoft YaHei",sans-serif;line-height:1.75;font-size:14px}'
    + 'header{border-bottom:2px solid #b23a2e;padding-bottom:14px;margin-bottom:22px}'
    + 'h1{font-family:"Songti SC",serif;font-size:23px;margin:0 0 8px;letter-spacing:.04em}'
    + '.meta{font-size:12px;color:#918878;line-height:1.9}'
    + 'section{border-bottom:1px dashed #ddd5c6;padding:14px 0 18px;page-break-inside:avoid}'
    + 'h3{font-size:14px;margin:0 0 8px;color:#5d5548;font-weight:600}'
    + 'h3 .idx{display:inline-block;min-width:22px;height:22px;line-height:22px;text-align:center;'
    + 'background:#b23a2e;color:#fff;border-radius:50%;font-size:11.5px;margin-right:8px}'
    + 'h3 em{font-style:normal;font-size:11px;color:#a8823f;background:#faf6ec;border-radius:4px;padding:1px 6px;margin-left:6px}'
    + '.stem{margin:0 0 9px;font-size:14.5px}'
    + '.opts{list-style:none;margin:0 0 9px;padding:0}'
    + '.opts li{padding:2px 0;font-size:13.5px;color:#3a332b}'
    + '.opts li b{font-weight:600;margin-right:3px}'
    + '.opts li.ok{color:#2f6b5a;font-weight:600}'
    + '.opts li.no{color:#b23a2e;text-decoration:line-through;text-decoration-thickness:1px}'
    + '.opts li.dim{color:#7a7263}'
    + '.ans{margin:0 0 6px;font-size:13px}'
    + '.ans .bad{color:#b23a2e;margin-right:20px}'
    + '.ans .good{color:#2f6b5a;font-weight:600}'
    + '.ex{margin:6px 0 0;background:#faf6ec;border-left:3px solid #c9b990;padding:8px 12px;'
    + 'font-size:12.8px;color:#5d5548;line-height:1.8}'
    + '.ex b{display:block;font-size:10.5px;letter-spacing:.16em;color:#a8823f;margin-bottom:2px;font-weight:500}'
    + 'footer{margin-top:26px;font-size:11px;color:#a9a092;text-align:center}'
    + '@media print{body{padding:0 6mm}section{page-break-inside:avoid}h1{font-size:20px}}'
    + '</style></head><body>'
    + '<header><h1>' + esc(bankName) + ' · 错题本</h1>'
    + '<div class="meta">' + esc(name) + ' · 共 ' + ids.length + ' 题 · 导出于 ' + new Date().toLocaleString("zh-CN") + '</div></header>'
    + body
    + '<footer>由「' + esc(bankName) + ' · 抽题练习」导出 · 建议用 Ctrl/⌘ + P 打印</footer>'
    + '</body></html>';

  downloadText(doc, bankName.replace(/[\\/:*?"<>|\s]+/g, "_") + "错题本-" + todayKey() + ".html", "text/html");
  toast("已导出 " + ids.length + " 道错题");
}

