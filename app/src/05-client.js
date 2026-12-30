/* ---------- 手柄控制答题（内测 Alpha） ---------- */
var PAD_KEY = "zywkx_gamepad";
var padRAF = 0, padHeld = {}, padSel = 0, padCurSeen = null, padLastMove = 0, padIndex = null;
function gamepadEnabled(){
  try{ return localStorage.getItem(PAD_KEY) === "1"; }catch(e){ return false; }
}
function setGamepadPref(on){
  try{ localStorage.setItem(PAD_KEY, on ? "1" : "0"); }catch(e){}
}
function firstPad(){
  if(!navigator.getGamepads) return null;
  try{
    var pads = navigator.getGamepads();
    for(var i = 0; i < pads.length; i++){
      if(pads[i] && pads[i].connected) return pads[i];
    }
  }catch(e){}
  return null;
}
function padDown(gp, i){
  var b = gp.buttons && gp.buttons[i];
  return !!(b && (b.pressed || Number(b.value) > 0.5));
}
function padEdge(gp, i){
  var on = padDown(gp, i);
  var was = !!padHeld["b" + i];
  padHeld["b" + i] = on;
  return on && !was;
}
function padAxisY(gp){
  var v = (gp.axes && gp.axes.length > 1) ? Number(gp.axes[1]) : 0;
  return isFinite(v) ? v : 0;
}
function padHighlight(){
  var opts = document.querySelectorAll("#view .opt");
  if(!opts.length) return;
  // 没连手柄（或手柄控制已关闭）时不画光标，并清掉可能残留的 .pad。
  // 否则 render() 里的 padHighlight 会因为 padSel 初始为 0 把 A 选项画成高亮。
  if(!gamepadEnabled() || !firstPad()){
    var cleared = 0;
    for(var c = 0; c < opts.length; c++){
      if(opts[c].classList.contains("pad")){ opts[c].classList.remove("pad"); cleared++; }
    }
    if(cleared) console.debug("[pad] 无手柄，清掉残留光标", cleared);
    padCurSeen = null;
    return;
  }
  if(padSel < 0 || padSel >= opts.length) padSel = 0;
  for(var i = 0; i < opts.length; i++) opts[i].classList.toggle("pad", i === padSel);
  console.debug("[pad] 手柄已连接，画光标 sel=" + padSel + " / 共 " + opts.length + " 项");
}
function padSwitchTab(dir){
  var tabs = [];
  document.querySelectorAll(".tab").forEach(function(b){ tabs.push(b.dataset.tab); });
  if(!tabs.length) return;
  var idx = tabs.indexOf(st.tab);
  if(idx < 0) idx = 0;
  st.tab = tabs[(idx + dir + tabs.length) % tabs.length];
  save(); render();
  window.scrollTo({ top: 0, behavior: "smooth" });
}
function padTick(){
  padRAF = 0;
  if(!gamepadEnabled()) return;
  var gp = firstPad();
  if(gp && currentUser){
    if(padIndex !== gp.index){ padIndex = gp.index; padHeld = {}; }
    var blocked = !!document.querySelector(".modal:not([hidden])");
    if(!blocked){
      if(padEdge(gp, 5)) padSwitchTab(1);
      if(padEdge(gp, 4)) padSwitchTab(-1);

      if(st.tab === "practice" && st.cur != null){
        var opts = document.querySelectorAll("#view .opt");
        if(st.cur !== padCurSeen){ padCurSeen = st.cur; padSel = 0; padHighlight(); }
        var up = padDown(gp, 12) || padAxisY(gp) < -0.65;
        var down = padDown(gp, 13) || padAxisY(gp) > 0.65;
        var now = Date.now();
        if(!st.revealed && opts.length && (up || down)){
          var dirKey = up ? "u" : "d";
          // 按住可连续移动，但至少间隔 260ms，避免一次按键滚过头
          if(padHeld.move !== dirKey || now - padLastMove > 260){
            padHeld.move = dirKey;
            padLastMove = now;
            padSel = (padSel + (up ? -1 : 1) + opts.length) % opts.length;
            padHighlight();
          }
        }
        if(!up && !down) padHeld.move = "";

        if(padEdge(gp, 0)){                      // A：提交 / 下一题
          if(st.revealed){ serveNext(); }
          else if(opts.length){
            pick(padSel);
            // 多选题用十字键勾选、A 切换；判分要手动提交，避免勾一半就交卷
            if(!st.revealed && !qMulti(byId.get(st.cur))) submit();
          }
        }
        if(padEdge(gp, 1)){                      // B：不会 / 下一题
          if(st.revealed) serveNext(); else pass();
        }
        if(padEdge(gp, 2) && st.cur != null) openReport(st.cur);   // X：报错
        if(padEdge(gp, 3)){                      // Y：极速模式
          st.settings.instant = !st.settings.instant;
          save(); render();
          toast(st.settings.instant ? "极速模式已开启" : "已切回一般模式");
        }
        if(padEdge(gp, 9)) serveNext();          // Start：下一题
      }
    }
  }
  padRAF = requestAnimationFrame(padTick);
}
function startPad(){
  if(padRAF) return;
  padHeld = {};
  padCurSeen = null;
  padRAF = requestAnimationFrame(padTick);
}
function stopPad(){
  if(padRAF) cancelAnimationFrame(padRAF);
  padRAF = 0;
  document.querySelectorAll(".opt.pad").forEach(function(el){ el.classList.remove("pad"); });
}
window.addEventListener("gamepadconnected", function(e){
  var name = (e.gamepad && e.gamepad.id ? String(e.gamepad.id) : "手柄").slice(0, 20);
  toast(gamepadEnabled() ? ("手柄已连接：" + name) : "检测到手柄，可在「我的 → 学习设置」开启控制");
  if(gamepadEnabled()){ padHeld = {}; startPad(); }
});
window.addEventListener("gamepaddisconnected", function(){
  if(gamepadEnabled()) toast("手柄已断开");
});

/* ---------- PWA 内测（Alpha） ---------- */
// 托管平台要求静态资源带 sharecode，这里统一补上（Pages 版无 query，原样返回）
function withQuery(path){
  var q = (location.search || "").replace(/^\?/, "");
  if(!q) return path;
  var keep = q.split("&").filter(function(kv){ return /^sharecode=/.test(kv); });
  return keep.length ? (path + "?" + keep.join("&")) : path;
}
(function injectManifest(){
  if(OFFLINE) return;
  try{
    if(document.querySelector('link[rel="manifest"]')) return;
    var l = document.createElement("link");
    l.rel = "manifest";
    l.href = withQuery("./manifest.json");
    document.head.appendChild(l);
  }catch(e){}
})();
var deferredPrompt = null;
window.addEventListener("beforeinstallprompt", function(e){
  e.preventDefault();
  deferredPrompt = e;
});
function pwaEnabled(){
  try{ return localStorage.getItem("zywkx_pwa") === "1"; }catch(e){ return false; }
}
function pwaAvailable(){
  if(OFFLINE) return false;
  var h = location.hostname;
  return ("serviceWorker" in navigator) &&
         (location.protocol === "https:" || h === "localhost" || h === "127.0.0.1");
}
async function enablePwa(){
  if(!pwaAvailable()){
    toast("需要 https 环境才能开启离线缓存");
    return;
  }
  if(pwaEnabled()){
    toast("内测版已开启，可在浏览器菜单选「添加到主屏幕」");
    return;
  }
  try{
    await navigator.serviceWorker.register(withQuery("./sw.js"), { scope: "./" });
    try{ localStorage.setItem("zywkx_pwa", "1"); }catch(e){}
    save(); render();
    toast("内测版已开启");
    if(deferredPrompt){
      deferredPrompt.prompt();
      var choice = null;
      try{ choice = await deferredPrompt.userChoice; }catch(e){}
      deferredPrompt = null;
      if(choice && choice.outcome === "accepted"){ toast("已添加到桌面"); return; }
    }
    setTimeout(function(){ toast("可在浏览器菜单选「添加到主屏幕」"); }, 1600);
  }catch(e){
    toast("开启失败，浏览器可能不支持");
  }
}

