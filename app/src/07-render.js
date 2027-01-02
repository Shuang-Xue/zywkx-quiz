/* ---------- render ---------- */
/* ---------- 视图切换：横向滑动 ---------- */
var lastTab = null, lastQ = null, navDir = 1;
function slideView(el, dir){
  if(!el) return;
  el.classList.remove("slide-next", "slide-prev");
  void el.offsetWidth;              // 强制重排，让同一元素上的动画能重放
  el.classList.add(dir < 0 ? "slide-prev" : "slide-next");
}
/* 只在「换页签」或「换题」时滑动；判分、改设置等原地刷新不重放 */
function slideAfter(prevTab, prevQ){
  var view = document.getElementById("view");
  if(!view) return;
  if(st.tab !== prevTab) slideView(view, 1);
  else if(st.cur !== prevQ) slideView(view, navDir);
}
/* ---------- 液体玻璃选中胶囊（v3.8.0） ----------
   位置：交给 .gl-cap 的 transition（弹簧曲线）；
   拉伸：交给 .gl-liq 的 @keyframes（线性）。两者分开，拉伸峰值才会落在途中。
   几何全部用 translate/height，不用 top/left。 */
var capPicked = null, capQ = null, capY = 0, capH = 0;
function syncCapsule(){
  var cap = document.getElementById("glCap");
  if(!cap) return;
  var wrap = cap.parentNode;
  var opts = wrap ? wrap.querySelectorAll(".opt") : [];
  if(Array.isArray(st.picked)){ cap.hidden = true; capPicked = null; return; }
  var idx = (typeof st.picked === "number") ? st.picked : -1;
  if(idx < 0 || !opts[idx] || !wrap){ cap.hidden = true; capPicked = null; return; }
  var row = opts[idx];
  var y = row.offsetTop, h = row.offsetHeight;
  var prev = capPicked, sameQ = (capQ === st.cur);
  cap.hidden = false;
  // render() 会重建 #view，新节点没有上一帧的 transform：
  // 先把它放回上次的几何位置并强制落一帧，再改到新位置，位移才有「滑过去」而不是从顶部跳。
  if(prev !== null && sameQ && prev !== idx){
    cap.style.setProperty("--gy", capY + "px");
    cap.style.setProperty("--gh", capH + "px");
    void cap.offsetWidth;
  }
  cap.style.setProperty("--gy", y + "px");
  cap.style.setProperty("--gh", h + "px");
  capPicked = idx; capQ = st.cur; capY = y; capH = h;
  if(prev === null || !sameQ) return;   // 首帧 / 换题：直接落位，不播拉伸
  if(prev === idx) return;              // 原地刷新（判分、收藏）：不重放
  cap.classList.toggle("up", idx < prev);
  cap.classList.remove("go");
  void cap.offsetWidth;                 // 强制重排，让动画能重放
  cap.classList.add("go");
}
function render(){
  var _pt = lastTab, _pq = lastQ;
  lastTab = st.tab; lastQ = st.cur;
  applyAppearance();
  var _tt = document.getElementById("totalTxt");
  if(_tt) _tt.textContent = (st.tab === "banks") ? ((BANK_MAP[st.activeBank] || {}).count || 0) : TOTAL;
  var _sub = document.getElementById("appSub");
  if(_sub){
    _sub.textContent = (st.tab === "banks")
      ? (OFFLINE ? "离线版 · 进度仅存本机，可导出 / 导入 JSON 备份" : "先选题库，再开始练")
      : ((BANK_MAP[st.activeBank] ? BANK_MAP[st.activeBank].name : "") + " · " + TOTAL + " 题");
  }
  if(currentUser) renderUser();
  renderStats();
  document.getElementById("badge").textContent = Object.keys(st.mistakes).length;
  var _bm = document.getElementById("badgeMark");
  if(_bm) _bm.textContent = Object.keys(st.marks || {}).length;
  document.querySelectorAll(".tab").forEach(function(b){
    b.classList.toggle("on", b.dataset.tab === st.tab);
  });
  var view = document.getElementById("view");
  var statsEl = document.getElementById("stats");
  if(statsEl) statsEl.style.display = (st.tab === "banks") ? "none" : "";
  if(st.tab === "banks"){ view.innerHTML = banksHTML(); bindBanks(); slideAfter(_pt, _pq); return; }
  if(st.tab === "exam"){ view.innerHTML = examHTML(); bindExam(); slideAfter(_pt, _pq); return; }
  if(st.tab === "marks"){ view.innerHTML = marksHTML(); bindMarks(); slideAfter(_pt, _pq); return; }
  if(st.tab === "me"){ view.innerHTML = meHTML(); bindMe(); slideAfter(_pt, _pq); return; }
  if(st.tab === "wrong"){ view.innerHTML = wrongHTML(); bindWrong(); slideAfter(_pt, _pq); return; }
  if(st.tab === "practice" && st.cram){ view.innerHTML = cramHTML(); bindCram(); slideAfter(_pt, _pq); return; }
  if(st.tab === "practice" && st.settings && st.settings.memo){ view.innerHTML = memoHTML(); bindMemo(); slideAfter(_pt, _pq); return; }
  if(st.cur == null && !st.review && st.queue.length){ serveNext(); return; }
  if(st.cur == null){ view.innerHTML = endHTML(); bindEnd(); slideAfter(_pt, _pq); return; }
  view.innerHTML = dayBarHTML() + questionHTML();
  slideAfter(_pt, _pq);
  bindQuestion();
  syncCapsule();
  if(padRAF) padHighlight();
}
function renderStats(){
  var answered = st.stats.answered, correct = st.stats.correct, passed = st.stats.passed;
  var acc = answered ? Math.round(correct / answered * 100) : 0;
  var rawPct = TOTAL ? st.used.length / TOTAL * 100 : 0;
  var pct = Math.round(rawPct);
  var pctTxt = (rawPct > 0 && rawPct < 1) ? rawPct.toFixed(1) : String(pct);
  var wrongCnt = Object.keys(st.mistakes).length;
  var goal = (st.settings && st.settings.goal) || 20;
  var tk = todayKey();
  var tp = (st.daily && st.daily[tk] ? Number(st.daily[tk].practiced) || 0 : 0);
  var gpct = Math.min(100, Math.round(tp / goal * 100));
  var html = "";
  html += '<div class="stat">'
        +   '<div class="k"><span>本轮进度</span><span>' + pctTxt + '%</span></div>'
        +   '<div class="v">' + st.used.length + '<small>/ ' + TOTAL + ' 题</small></div>'
        +   '<div class="bar"><i style="width:' + pct + '%"></i></div>'
        + '</div>';
  html += '<div class="stat">'
        +   '<div class="k"><span>正确率</span></div>'
        +   '<div class="v">' + (answered ? acc + '<small>%</small>' : '—') + '</div>'
        +   '<div class="sub">' + (answered ? '按已答 ' + answered + ' 题计算' : '尚未作答') + '</div>'
        + '</div>';
  html += '<div class="stat">'
        +   '<div class="k"><span>待复习</span></div>'
        +   '<div class="v">' + wrongCnt + '<small>题</small></div>'
        +   '<div class="sub">不会 ' + passed + ' 题</div>'
        + '</div>';
  html += '<div class="stat click" id="goalCard">'
        +   '<div class="k"><span>今日目标</span><span>' + (tp >= goal ? '已达成' : '去打卡') + '</span></div>'
        +   '<div class="v">' + tp + '<small>/ ' + goal + ' 题</small></div>'
        +   '<div class="bar"><i style="width:' + gpct + '%"></i></div>'
        + '</div>';
  document.getElementById("stats").innerHTML = html;
  var gc = document.getElementById("goalCard");
  if(gc) gc.addEventListener("click", function(){ st.tab = "me"; save(); render(); window.scrollTo({top:0, behavior:"smooth"}); });
}
function questionHTML(){
  var q = byId.get(st.cur);
  if(!q){
    // 题号失效（切库/存档串号）时给个可读提示，不能直接 q.stem 抛 TypeError 白屏
    try{ console.warn("[render] 题号不在当前题库 cur=" + st.cur + " bank=" + st.activeBank); }catch(e){}
    return '<div class="card"><div class="sec">题目读取失败</div>'
         + '<div class="shade">当前题号不在这个题库里，点下方「题库」重新进入即可。</div></div>';
  }
  var stem = q.stem.replace(/^\s*【[^】]*】\s*/, "");
  var meta = "";
  if(st.review){
    var rkMeta = st.review.kind || "wrong";
    if(rkMeta === "topic") meta += '<span class="pill hot">板块 · ' + esc(st.review.label || "") + '</span>';
    else if(rkMeta === "single") meta += '<span class="pill hot">单题练习</span>';
    else if(rkMeta === "marked") meta += '<span class="pill hot">收藏练习</span>';
    else if(st.review.label === "今日复习") meta += '<span class="pill hot">今日复习</span>';
    else meta += '<span class="pill hot">错题重练</span>';
    meta += '<span class="pill">不计入正确率</span>';
  }else{
    meta += '<span class="pill' + (qMulti(q) ? ' hot' : '') + '">' + (qMulti(q) ? '多选题' : '单选题') + '</span>';
  }
  meta += '<span class="pill">题库 ' + q.no + '</span>';
  meta += '<span class="pill combo' + (st.combo ? '' : ' dim') + '">连对 ' + (Number(st.combo) || 0) + ' 题</span>';
  if(st.settings && st.settings.instant) meta += '<span class="pill fast">极速</span>';
  if(histFwd.length) meta += '<span class="pill hot">回看中</span>';
  if(q.fimg) meta += '<span class="pill fig">⚠ 缺图</span>';
  meta += '<button class="linkbtn" id="btnReport" type="button">报错</button>';
  var _mk = !!(st.marks && st.marks[q.id]);
  meta += '<button class="linkbtn star' + (_mk ? ' on' : '') + '" id="btnMark" type="button">'
        + (_mk ? '★ 已收藏' : '☆ 收藏') + '</button>';
  if(st.review){
    var rTotal = st.review.total || 1;
    var rNow = rTotal - st.review.queue.length;
    meta += '<span class="right">重练 ' + Math.min(rNow, rTotal) + ' / ' + rTotal + ' 题</span>';
  }else{
    meta += '<span class="right">本轮第 ' + st.used.length + ' 题</span>';
  }

  var opts = "";
  // 液体玻璃选中胶囊（v3.8.0）：位移走 transition（弹簧），拉伸走 @keyframes（线性）
  // 多选：胶囊只跟最后一次勾选的那个选项走（st.pickedPad = 最近点的下标）
  var _isMulti = qMulti(q);
  var _pickTo = _isMulti ? ((st.picked != null && typeof st.pickedPad === "number") ? st.pickedPad : -1)
                         : ((typeof st.picked === "number") ? st.picked : -1);
  var _capOn = (_pickTo >= 0);
  var _capCorrect = st.revealed && ansEq(q, st.picked);
  var _capBad = st.revealed && st.picked != null && !_capCorrect;
  opts += '<div class="gl-cap' + (_capCorrect ? ' correct' : (_capBad ? ' bad' : '')) + '" id="glCap"' + (_capOn ? '' : ' hidden') + '>'
        +   '<div class="gl-liq"><i class="gl-ref"></i><i class="gl-shine"></i></div>'
        + '</div>';
  var _correctAns = qAns(q);
  for(var i=0;i<q.options.length;i++){
    var cls = "opt";
    var mark = "";
    if(st.revealed){
      cls += " locked";
      if(_correctAns.indexOf(i) >= 0){
        cls += " ok";
        mark = '<span class="mark"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.6l4.2 4.2L19 7"/></svg></span>';
        if(_isMulti && !pickedHas(st.picked, i)) cls += " missed";   // 多选漏选：标出该选的
      }
      else if(pickedHas(st.picked, i)){ cls += " no"; mark = '<span class="mark">✕</span>'; }
      else { cls += " dim"; }
    }else if(pickedHas(st.picked, i)){
      cls += " sel";
      if(_isMulti) mark = '<span class="mark">✓</span>';
    }
    opts += '<div class="' + cls + '" data-i="' + i + '" role="button" tabindex="0">'
          +   '<span class="l">' + LETTERS[i] + '</span>'
          +   '<span class="t">' + esc(q.options[i]) + '</span>'
          +   mark
          + '</div>';
  }

  var actions = "";
  var fast = !!(st.settings && st.settings.instant);
  // 上一题回看：快照来自内存缓存，最多回退 5 题
  var backBtn = '<button class="btn ghost" id="btnBack" type="button"' + (histBack.length ? "" : " disabled") + '>上一题<span class="kbd">←</span></button>';
  var fwdBtn = histFwd.length ? '<button class="btn ghost" id="btnFwd" type="button">回到最新</button>' : '';
  var memoBtn = '<button class="btn ghost" id="btnMemo" type="button">背题模式</button>';
  if(!st.revealed){
    actions += memoBtn;
    actions += backBtn;
    if(_isMulti){
      actions += '<div class="fastline">多选题：点选项切换勾选，选齐全部正确项后按「提交作答」（至少选 2 项）</div>';
      actions += '<button class="btn primary" id="btnSubmit"' + (pickedArr(st.picked).length < 2 ? " disabled" : "") + '>提交作答<span class="kbd">Enter</span></button>';
    }else if(fast){
      actions += '<div class="fastline">极速模式：点选项立即判分，无需再按提交'
               + ((st.settings && st.settings.autoNext) ? '；答对后自动进入下一题' : '')
               + '</div>';
    }else{
      actions += '<button class="btn primary" id="btnSubmit"' + (st.picked == null ? " disabled" : "") + '>提交作答<span class="kbd">Enter</span></button>';
    }
    actions += '<button class="btn ghost" id="btnPass">不会，直接看答案<span class="kbd">N</span></button>';
    actions += fwdBtn;
    if(st.review){
      actions += '<button class="btn ghost" id="btnQuit" type="button">退出'
               + reviewQuitLabel() + '</button>';
    }
  }else{
    actions += memoBtn;
    actions += backBtn;
    actions += '<button class="btn primary" id="btnNext">' + (histFwd.length ? "回到最新" : "下一题") + '<span class="kbd">Enter</span></button>';
    if(st.review){
      actions += '<button class="btn ghost" id="btnQuit" type="button">退出'
               + reviewQuitLabel() + '</button>';
    }
  }

  // 考点标签等于剧透（证型 / 方剂名常常直接指向答案）：作答前隐藏，判分后才列出来
  var tagBlock = st.revealed ? tagHTML(q) : "";
  if(!tagBlock && qTags(q).length){
    try{ console.log("[tag] 作答中隐藏考点标签 bank=" + st.activeBank + " qid=" + q.id + " tags=" + qTags(q).length); }catch(e){}
  }

  return '<div class="card">'
       +   '<div class="qmeta">' + meta + '</div>'
       +   (q.fimg ? '<div class="noimg">本题依赖附图，但题库未提供图片，无法准确作答（已从随机抽题中排除）。若通过检索/收藏进入，建议跳过或对照教材原图。</div>' : '')
       +   offTag(q)
       +   '<div class="stem">' + esc(stem) + '</div>'
       +   tagBlock
       +   '<div class="opts liquid">' + opts + '</div>'
       +   '<div class="actions">' + actions + '</div>'
       +   (st.revealed ? feedbackHTML(q) : "")
       + '</div>';
}
function feedbackHTML(q){
  var ok = ansEq(q, st.picked);
  var head, cls;
  if(st.passed){ cls = "pass"; head = '未作答 · 已记入错题本'; }
  else if(ok){ cls = "ok"; head = '回答正确'; }
  else { cls = "no"; head = '回答错误 · 已记入错题本'; }
  var icon = st.passed ? "–" : (ok ? "✓" : "✕");
  var _pl = pickedArr(st.picked);
  var yourTxt = _pl.map(function(i){ return LETTERS[i] + '．' + esc(q.options[i]); }).join('　');
  var ansTxt = qAns(q).map(function(i){ return LETTERS[i] + '．' + esc(q.options[i]); }).join('　');
  var yourLine = "";
  if(st.passed){
    yourLine = '<div class="ansline">你的选择：<b>未作答</b>（选择「不会」跳过）</div>';
  }else if(ok){
    yourLine = '<div class="ansline">你的选择：<b>' + yourTxt + '</b></div>';
  }else{
    yourLine = '<div class="ansline">你的选择：<b style="color:var(--danger)">' + (yourTxt || '—') + '</b></div>';
  }
  var ex = q.ex ? q.ex : '本题答案为 <em>' + ansTxt + '</em>。可结合教材相应章节复盘该考点。';
  var aiBlock = "";
  if(aiReady()){
    aiBlock = '<div class="aiwrap"><button class="btn ghost sm" id="btnAI" type="button">✨ AI 增强解析</button>'
                + '<div class="aiout" id="aiOut" hidden></div>'
                + '<div class="aimodel" id="aiModelNote" hidden></div>'
                + '<button class="btn ghost sm" id="btnAiAgain" type="button" hidden>我还是不懂，换个说法</button>'
            + '<button class="btn ghost sm" id="btnAiCheck" type="button">🔍 题目有没有可能出错？</button>'
            + '<div class="aiout" id="aiCheckOut" hidden></div></div>';
  }else if(!OFFLINE && !DEMO){
    // 公共通道没开（服务端缺 ZYWKX_AI_*）时原来整块不渲染，学生只会看到按钮凭空消失。
    // 留一行说明，把「没配置」和「功能坏了」区分开。
    if(!window.__aiOffLogged){
      window.__aiOffLogged = 1;
      try{ console.warn("[ai] 公共通道未开通（aiReady=false）：解析区改显示「AI 增强解析暂未开通」提示，不再是空白"); }catch(e){}
    }
    aiBlock = '<div class="aiwrap"><div class="ai-note" id="aiOffNote">'
            + (AI_DEFAULT.reason === "disabled"
              ? '公共 AI 解析通道已被管理员临时关闭，可在「我的 → AI 增强解析」填自己的 API 后使用。'
              : 'AI 增强解析暂未开通（公共通道未配置），可在「我的 → AI 增强解析」填自己的 API 后使用。') + '</div></div>';
  }
  var aiNote = "";
  if(q.ex){
    var _bk = BANK_MAP[st.activeBank];
    if(_bk && _bk.aiEx) aiNote = '<div class="ai-note">答案解析由 AI 生成，请注意鉴别</div>';
  }
  return '<div class="fb">'
       +   '<div class="verdict ' + cls + '"><span class="ico">' + icon + '</span>' + head
       +     '</div>'
       +   yourLine
       +   '<div class="ansline">正确答案：<b style="color:var(--green)">' + ansTxt + '</b></div>'
       +   '<div class="ex"><div class="exh">解 析</div><div class="ext">' + ex + '</div></div>'
       +   aiNote
       +   aiBlock
       + '</div>';
}
function memoHTML(){
  var ids = memoList();
  if(!ids.length){
    return '<div class="card"><div class="sec">背题模式</div>'
         + '<div class="shade">这个题库还没有加载题目，先回题库页选一个题库再进来背。</div>'
         + '<div class="actions"><button class="btn ghost" id="btnMemoOff" type="button">退出背题</button></div></div>';
  }
  var pos = ids.indexOf(st.memoId);
  if(pos < 0){ st.memoId = ids[0]; pos = 0; }
  var q = byId.get(st.memoId);
  if(!q){
    return '<div class="card"><div class="sec">背题模式</div>'
         + '<div class="shade">题目读取失败，请退出背题后重新进入题库。</div>'
         + '<div class="actions"><button class="btn ghost" id="btnMemoOff" type="button">退出背题</button></div></div>';
  }
  var stem = q.stem.replace(/^\s*【[^】]*】\s*/, "");
  var meta = '<span class="pill hot">背题模式</span>'
    + '<span class="pill">题库 ' + q.no + '</span>'
    + '<span class="pill' + (qMulti(q) ? ' hot' : '') + '">' + (qMulti(q) ? '多选题' : '单选题') + '</span>'
    + '<span class="pill dim">第 ' + (pos + 1) + ' / ' + ids.length + ' 题</span>';
  if(isMemoDone(q.id)) meta += '<span class="pill hot">✓ 已背过</span>';
  var _onlyNew = !!(st.settings && st.settings.memoOnlyNew);
  meta += '<button class="linkbtn' + (_onlyNew ? ' on' : '') + '" id="btnMemoFilter" type="button">'
        + (_onlyNew ? '只看未背过' : '显示全部') + '</button>';
  if(q.fimg) meta += '<span class="pill fig">⚠ 缺图</span>';
  meta += '<button class="linkbtn" id="btnReport" type="button">报错</button>';
  var _mk = !!(st.marks && st.marks[q.id]);
  meta += '<button class="linkbtn star' + (_mk ? ' on' : '') + '" id="btnMark" type="button">'
        + (_mk ? '★ 已收藏' : '☆ 收藏') + '</button>';
  meta += '<span class="right">已背 ' + memoDoneCount() + ' / ' + memoOrder().length + ' 题</span>';

  var opts = "";
  for(var i=0;i<q.options.length;i++){
    var right = qAns(q).indexOf(i) >= 0;
    var cls = "opt locked" + (right ? " ok" : " dim");
    opts += '<div class="' + cls + '" data-i="' + i + '">'
          +   '<span class="l">' + LETTERS[i] + '</span>'
          +   '<span class="t">' + esc(q.options[i]) + '</span>'
          +   (right ? '<span class="mark">✓</span>' : '')
          + '</div>';
  }

  var _ansTxt = qAns(q).map(function(i){ return LETTERS[i] + '．' + esc(q.options[i]); }).join('　');
  var ex = q.ex ? q.ex : '本题答案为 <em>' + _ansTxt + '</em>。可结合教材相应章节对照记忆。';
  var aiBlock = aiReady()
    ? '<div class="aiwrap"><button class="btn ghost sm" id="btnAI" type="button">✨ AI 增强解析</button>'
      + '<div class="aiout" id="aiOut" hidden></div>'
            + '<div class="aimodel" id="aiModelNote" hidden></div>'
            + '<button class="btn ghost sm" id="btnAiAgain" type="button" hidden>我还是不懂，换个说法</button>'
            + '<button class="btn ghost sm" id="btnAiCheck" type="button">🔍 题目有没有可能出错？</button>'
            + '<div class="aiout" id="aiCheckOut" hidden></div></div>'
    : ((OFFLINE || DEMO) ? ''
      : '<div class="aiwrap"><div class="ai-note" id="aiOffNote">'
        + (AI_DEFAULT.reason === "disabled"
          ? '公共 AI 解析通道已被管理员临时关闭，可在「我的 → AI 增强解析」填自己的 API 后使用。'
          : 'AI 增强解析暂未开通（公共通道未配置），可在「我的 → AI 增强解析」填自己的 API 后使用。') + '</div></div>');
  var fb = '<div class="fb">'
    + '<div class="verdict ok"><span class="ico">✓</span>正确答案 ' + _ansTxt + '</div>'
    + '<div class="ex"><div class="exh">解 析</div><div class="ext">' + ex + '</div></div>'
    + aiBlock
    + '<div class="shade" style="margin-top:12px">背题模式只按题号翻题看答案，不计入已练题数与正确率。想真正做一遍可点「背完这题」。</div>'
    + '</div>';

  var actions = '<button class="btn ghost" id="btnMemoPrev" type="button"' + (pos <= 0 ? " disabled" : "") + '>上一题<span class="kbd">←</span></button>'
    + '<button class="btn primary" id="btnMemoNext" type="button">下一题<span class="kbd">Enter</span></button>'
    + '<button class="btn ' + (isMemoDone(q.id) ? "primary" : "ghost") + '" id="btnMemoDone" type="button">'
    + (isMemoDone(q.id) ? '✓ 已背过' : '标记已背过<span class="kbd">M</span>') + '</button>'
    + '<button class="btn ghost" id="btnMemoQuiz" type="button">背完这题</button>'
    + '<button class="btn primary" id="btnCramStart" type="button">冲刺 30 分钟</button>'
    + '<button class="btn ghost" id="btnMemoOff" type="button">退出背题</button>';

  return '<div class="card">'
    + '<div class="qmeta">' + meta + '</div>'
    + (q.fimg ? '<div class="noimg">本题依赖附图，但题库未提供图片，建议对照教材原图背。</div>' : '')
    + offTag(q)
    + '<div class="stem">' + esc(stem) + '</div>'
    + tagHTML(q)
    + '<div class="opts">' + opts + '</div>'
    + '<div class="actions">' + actions + '</div>'
    + fb
    + '</div>';
}
function bindMemo(){
  var pv = document.getElementById("btnMemoPrev");
  if(pv) pv.addEventListener("click", function(){ memoGo(-1); });
  var nx = document.getElementById("btnMemoNext");
  if(nx) nx.addEventListener("click", function(){ memoGo(1); });
  var off = document.getElementById("btnMemoOff");
  if(off) off.addEventListener("click", memoClose);
  var qz = document.getElementById("btnMemoQuiz");
  if(qz) qz.addEventListener("click", memoQuizThis);
  var dn = document.getElementById("btnMemoDone");
  if(dn) dn.addEventListener("click", function(){ memoDoneNext(st.memoId); });
  var fl = document.getElementById("btnMemoFilter");
  if(fl) fl.addEventListener("click", toggleMemoFilter);
  var rp = document.getElementById("btnReport");
  if(rp) rp.addEventListener("click", function(){ if(st.memoId != null) openReport(st.memoId); });
  var mk = document.getElementById("btnMark");
  if(mk) mk.addEventListener("click", function(){ if(st.memoId != null) toggleMark(st.memoId); });
  var ai = document.getElementById("btnAI");
  if(ai) ai.addEventListener("click", function(){
    if(st.memoId == null) return;
    runAI(byId.get(st.memoId), ai.textContent.indexOf("重新生成") >= 0);
  });
  var ag = document.getElementById("btnAiAgain");
  if(ag) ag.addEventListener("click", function(){ if(st.memoId != null) runAIFollow(byId.get(st.memoId)); });
  var ck = document.getElementById("btnAiCheck");
  if(ck) ck.addEventListener("click", function(){ if(st.memoId != null) runAICheck(byId.get(st.memoId)); });
  var cs = document.getElementById("btnCramStart");
  if(cs) cs.addEventListener("click", cramStart);
  bindTagClicks();
}
function endHTML(){
  var answered = st.stats.answered, correct = st.stats.correct, passed = st.stats.passed;
  var acc = answered ? Math.round(correct / answered * 100) : 0;
  var C = 2 * Math.PI * 44;
  var dash = C * acc / 100;
  return '<div class="card"><div class="end">'
       +   '<div class="ring"><svg width="104" height="104" viewBox="0 0 104 104">'
       +     '<circle cx="52" cy="52" r="44" fill="none" stroke="#ece6da" stroke-width="9"/>'
       +     '<circle cx="52" cy="52" r="44" fill="none" stroke="#2f7d5f" stroke-width="9" stroke-linecap="round"'
       +       ' stroke-dasharray="' + dash + ' ' + C + '"/>'
       +   '</svg><div class="num"><b>' + acc + '%</b><span>正确率</span></div></div>'
       +   '<h2>' + (st.used.length >= TOTAL ? "题库已全部练完" : "本轮练习完成") + '</h2>'
       +   '<p>本轮共练习 <b>' + st.used.length + '</b> 题，答对 <b>' + correct + '</b> 题，答错 <b>'
       +     (answered - correct) + '</b> 题，不会 <b>' + passed + '</b> 题。</p>'
       +   '<div class="mini">'
       +     '<div><b>' + correct + '</b>答对</div>'
       +     '<div><b>' + (answered - correct) + '</b>答错</div>'
       +     '<div><b>' + passed + '</b>不会</div>'
       +     '<div><b>' + Object.keys(st.mistakes).length + '</b>待复习</div>'
       +   '</div>'
       +   '<div class="actions" style="justify-content:center">'
       +     '<button class="btn primary" id="btnRestart">再练一轮</button>'
       +     '<button class="btn ghost" id="btnGoWrong">看错题本</button>'
       +   '</div>'
       + '</div></div>';
}
function banksHTML(){
  var cards = DATA.banks.map(function(b){
    var ready = !!(b.ready && b.count);   // 懒加载下题目数据尚未下载，只能用 count 判断
    if(!ready){
      return '<div class="bank off"><div class="bk-top">'
        + '<span class="bk-seal off">' + esc(b.seal || "题") + '</span>'
        + '<div class="bk-txt"><b>' + esc(b.name) + '</b><small>' + esc(b.desc || "") + '</small></div>'
        + '<span class="bk-soon">准备中</span></div></div>';
    }
    var sum = bankSummary(b.id);
    var pct = sum.total ? Math.min(100, Math.round(sum.practiced / sum.total * 100)) : 0;
    var cur = (b.id === st.activeBank);
    var units = unitBanksOf(b.id);
    var inner = '<div class="bk-top"><span class="bk-seal">' + esc(b.seal || b.short.slice(0, 1)) + '</span>'
      + '<div class="bk-txt"><b>' + esc(b.name) + (cur ? ' <span class="bk-soon">当前</span>' : '') + '</b>'
      + '<small>' + sum.total + ' 题 · ' + esc(b.desc || "") + '</small></div>'
      + '<span class="bk-go">' + (units.length ? '进入总库 ›' : '进入 ›') + '</span></div>'
      + '<div class="bk-bar"><i style="width:' + pct + '%"></i></div>'
      + '<div class="bk-stat">已练 ' + sum.practiced + ' / ' + sum.total
      + ' · 正确率 ' + (sum.acc ? sum.acc + "%" : "—")
      + ' · 错题 ' + sum.wrong + '</div>';
    if(!units.length){
      return '<button class="bank" type="button" data-bank="' + b.id + '">' + inner + '</button>';
    }
    // 二级菜单：总库 + 各分库（按套卷，合并同单元的拆分卷）
    var chips = '<button class="bku' + (cur ? ' on' : '') + '" type="button" data-unit-bank="' + b.id + '"'
      + ' title="' + esc(b.name) + '总库 · 全部 ' + b.count + ' 题">总库 <small>'
      + (sum.practiced ? sum.practiced + '/' : '') + b.count + '</small></button>';
    chips += units.map(function(u){
      var usum = bankSummary(u.id);
      var on = (st.activeBank === u.id);
      var tip = u.name + '：' + u.count + ' 题'
        + (usum.practiced ? ' · 已练 ' + usum.practiced + ' · 正确率 ' + (usum.acc ? usum.acc + '%' : '—') : ' · 未开始');
      return '<button class="bku' + (on ? ' on' : '') + '" type="button" data-unit-bank="' + esc(u.id) + '"'
        + ' title="' + esc(tip) + '">' + esc(u.unit) + ' <small>'
        + (usum.practiced ? usum.practiced + '/' : '') + u.count + '</small></button>';
    }).join("");
    return '<div class="bank bk-has-units">'
      + '<button class="bk-main" type="button" data-bank="' + b.id + '">' + inner + '</button>'
      + '<div class="bk-sub"><span class="bk-sub-lbl">按套卷</span><div class="bk-chips">' + chips + '</div></div>'
      + '</div>';
  }).join("");
  return examBannerHTML() + (OFFLINE ? offlineIOHTML() : "")
    + '<div class="card"><div class="sec">选择题库 <span>进度按题库独立统计</span></div>'
    + '<div class="banks">' + cards + '</div>'
    + '<div class="shade">各题库的练习进度、错题本、模考记录与打卡日历互不影响。</div></div>';
}
function offlineIOHTML(){
  if(!OFFLINE) return "";
  return '<div class="card" id="offlineIO"><div class="sec">离线进度 <span>无需登录 · 仅存本机</span></div>'
    + '<div class="actions"><button class="btn primary sm" id="offImport" type="button">导入进度 JSON</button>'
    + '<button class="btn ghost sm" id="offExport" type="button">导出进度备份</button>'
    + '<input type="file" id="offFile" accept=".json,application/json" hidden></div>'
    + '<div class="shade">离线版进度只保存在本浏览器；换设备、换浏览器或清理缓存前，请先「导出进度备份」，之后点「导入进度 JSON」即可恢复。导入会覆盖当前本机进度。</div></div>';
}
function bindBanks(){
  document.querySelectorAll("[data-bank]").forEach(function(el){
    el.addEventListener("click", function(){ switchBank(el.dataset.bank); });
  });
  document.querySelectorAll("[data-unit-bank]").forEach(function(el){
    el.addEventListener("click", function(){ switchBank(el.dataset.unitBank); });
  });
  if(gel("offImport")) gel("offImport").addEventListener("click", function(){ var f = gel("offFile"); if(f) f.click(); });
  if(gel("offFile")) gel("offFile").addEventListener("change", importProgress);
  if(gel("offExport")) gel("offExport").addEventListener("click", exportProgress);
}

