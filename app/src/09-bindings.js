/* ---------- bindings ---------- */
function bindQuestion(){
  document.querySelectorAll(".opt").forEach(function(el){
    el.addEventListener("click", function(){ pick(Number(el.dataset.i)); });
    el.addEventListener("keydown", function(e){
      if(e.key === "Enter" || e.key === " "){ e.preventDefault(); pick(Number(el.dataset.i)); }
    });
  });
  var b = document.getElementById("btnSubmit");
  if(b) b.addEventListener("click", submit);
  var p = document.getElementById("btnPass");
  if(p) p.addEventListener("click", pass);
  var n = document.getElementById("btnNext");
  if(n) n.addEventListener("click", function(){ if(histFwd.length) goForward(); else serveNext(); });
  var bk = document.getElementById("btnBack");
  if(bk) bk.addEventListener("click", goBack);
  var fw = document.getElementById("btnFwd");
  if(fw) fw.addEventListener("click", goForward);
  var mm = document.getElementById("btnMemo");
  if(mm) mm.addEventListener("click", memoOpen);
  var qq = document.getElementById("btnQuit");
  if(qq) qq.addEventListener("click", quitReview);
  var dr = document.getElementById("btnDueReview");
  if(dr) dr.addEventListener("click", reviewDue);
  var rp = document.getElementById("btnReport");
  if(rp) rp.addEventListener("click", function(){ if(st.cur != null) openReport(st.cur); });
  var mk = document.getElementById("btnMark");
  if(mk) mk.addEventListener("click", function(){ if(st.cur != null) toggleMark(st.cur); });
  var ai = document.getElementById("btnAI");
  if(ai) ai.addEventListener("click", function(){
    if(st.cur == null) return;
    // 已展示后按钮文案为「重新生成」：此时再次调用会真实重新请求（重复生成计次）
    runAI(byId.get(st.cur), ai.textContent.indexOf("重新生成") >= 0);
  });
  var ag = document.getElementById("btnAiAgain");
  if(ag) ag.addEventListener("click", function(){ if(st.cur != null) runAIFollow(byId.get(st.cur)); });
  var ck = document.getElementById("btnAiCheck");
  if(ck) ck.addEventListener("click", function(){ if(st.cur != null) runAICheck(byId.get(st.cur)); });
  bindTagClicks();
}
function bindEnd(){
  var r = document.getElementById("btnRestart");
  if(r) r.addEventListener("click", restart);
  var g = document.getElementById("btnGoWrong");
  if(g) g.addEventListener("click", function(){ st.tab = "wrong"; save(); render(); });
}
function bindWrong(){
  bindMoreList();
  var a = document.getElementById("btnReviewAll");
  if(a) a.addEventListener("click", startReview);
  var c = document.getElementById("btnClear");
  if(c) c.addEventListener("click", clearMistakes);
  var ex = document.getElementById("btnExport");
  if(ex) ex.addEventListener("click", exportMistakes);

  var tp = document.getElementById("wTopic");
  if(tp) tp.addEventListener("change", function(){
    st.settings.wrongTopic = tp.value;
    st.settings.wrongLimit = WRONG_PAGE;   // 筛选变化后回到首屏条数
    save(); render();
  });
  var so = document.getElementById("wSort");
  if(so) so.addEventListener("change", function(){
    st.settings.wrongSort = so.value;
    st.settings.wrongLimit = WRONG_PAGE;
    save(); render();
  });

  // 展开时才生成正文，避免一次性构建上千节点
  document.querySelectorAll(".witem").forEach(function(d){
    d.addEventListener("toggle", function(){
      if(!d.open || d.dataset.rendered) return;
      d.dataset.rendered = "1";
      d.insertAdjacentHTML("beforeend", witemBody(Number(d.dataset.id)));
    });
  });

  // 只练这题：事件委托，绑一次即可（#view 元素本身不会被替换）
  var view = document.getElementById("view");
  if(view && !view.dataset.retryBound){
    view.dataset.retryBound = "1";
    view.addEventListener("click", function(e){
      var b = e.target.closest ? e.target.closest("[data-retry]") : null;
      if(b && b.dataset.retry) reviewOne(Number(b.dataset.retry));
    });
  }
}
document.querySelectorAll(".tab").forEach(function(b){
  b.addEventListener("click", function(){
    st.tab = b.dataset.tab; save(); render();
    window.scrollTo({top:0, behavior:"smooth"});
  });
});

/* ---------- keyboard ---------- */
document.addEventListener("keydown", function(e){
  if(!currentUser) return;
  if(document.querySelector(".modal:not([hidden])")) return;
  if(e.metaKey || e.ctrlKey || e.altKey) return;
  if(st.tab !== "practice") return;
  // 背题模式：→ / Enter 下一题，← 上一题，N 背完这题
  if(st.settings && st.settings.memo){
    var mk2 = e.key.toUpperCase();
    if(e.key === "ArrowRight" || e.key === "ArrowDown" || e.key === "Enter"){ e.preventDefault(); memoGo(1); }
    else if(e.key === "ArrowLeft" || e.key === "ArrowUp"){ e.preventDefault(); memoGo(-1); }
    else if(mk2 === "N"){ e.preventDefault(); memoQuizThis(); }
    else if(mk2 === "M" && st.memoId != null){ e.preventDefault(); memoDoneNext(st.memoId); }
    return;
  }
  if(st.cram){
    var ck2 = e.key.toUpperCase();
    if(e.key === "ArrowRight" || e.key === "ArrowDown" || e.key === "Enter"){ e.preventDefault(); cramNext(1); }
    else if(e.key === "ArrowLeft" || e.key === "ArrowUp"){ e.preventDefault(); cramNext(-1); }
    else if(e.key === "Escape"){ e.preventDefault(); cramClose(); }
    else if(ck2 === "A"){ e.preventDefault(); cramToggleAuto(); }
    else if(ck2 === "M" && st.cram){ e.preventDefault(); toggleMemoDone(st.cram.ids[st.cram.i]); save(); render(); }
    return;
  }
  if(st.cur == null) return;
  // 上一题回看：← 回退（最多 5 题），→ 回到最新
  if(e.key === "ArrowLeft"){ e.preventDefault(); goBack(); return; }
  if(e.key === "ArrowRight" && histFwd.length){ e.preventDefault(); goForward(); return; }
  var k = e.key.toUpperCase();
  if(!st.revealed){
    var idx = LETTERS.indexOf(k);
    var num = parseInt(e.key, 10);
    if(idx >= 0 && idx < byId.get(st.cur).options.length){ e.preventDefault(); pick(idx); }
    else if(num >= 1 && num <= 5){ e.preventDefault(); pick(num - 1); }
    else if(k === "N"){ e.preventDefault(); pass(); }
    else if(e.key === "Enter"){ e.preventDefault(); submit(); }
  }else if(e.key === "Enter" || k === "N"){
    // 回看态下还有回放缓存：与「下一题 →」按钮一致，先回放而不是直接跳新题
    if(histFwd.length){
      e.preventDefault();
      try{ console.log("[hist] 键盘前进：回放缓存 " + histFwd.length + " 题"); }catch(err){}
      goForward();
      return;
    }
    e.preventDefault(); serveNext();
  }
});

