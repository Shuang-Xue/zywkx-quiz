/* ---------- AI 增强解析（自带 OpenAI 兼容 API） ---------- */
var AI_CFG_KEY = "zywkx_ai_cfg";
/* 公共体验通道：密钥与端点仅保存在服务端环境变量（ZYWKX_AI_*），前端不再内嵌任何凭据 */
var AI_DEFAULT = { proxy: true, available: false };
var AI_SERVER_QUOTA = null;          // 服务端返回的当日额度 { enabled, dailyLimit, used, left }
var AI_DAILY_FREE = 10;              // 前端本地显示默认值；实际限额以服务端为准
/* 兑换码规则表：每个码各自配置（以后新增兑换码只需在这里加一条，互不影响）
 *   limit    : 兑换当日 AI 解析额度上限提升到多少题
 *   weekdays : 仅这些星期可用（0=周日 … 6=周六；不填 / 空数组 = 不限）
 *   cooldown : 同一码使用后的冷却毫秒数（0 = 不冷却；各码独立记录，总使用次数不限）
 *   once     : true = 每位用户仅可兑换一次（永久记录，不可重复）
 *   gamble   : { p, bonus } = 兑换后按概率 p 获得 bonus 次额外解析机会，否则什么也没有
 *   server   : true = 该码由服务端记账发放 credits 次公共通道解析机会（改本地存档拿不到）
 * 具体规则不在界面写死说明，以兑换时的提示为准。 */
var AI_REDEEM_CODES = {
  "kfcv50": { limit: 50, weekdays: [4], cooldown: 24 * 3600 * 1000 },
  "哦鲸鲸": { once: true, gamble: { p: 0.5, bonus: 10 } },
  "happynewyear": { server: true, credits: 2027 }
};
var WEEK_NAMES = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
function redeemCfg(code){
  return Object.prototype.hasOwnProperty.call(AI_REDEEM_CODES, code) ? AI_REDEEM_CODES[code] : null;
}
function weekdaysText(list){
  return list.map(function(d){ return WEEK_NAMES[d] || ""; }).filter(Boolean).join("、");
}

/* ---------- 体验额度 / 兑换码状态（存在 st.ai，随账号同步） ---------- */
function freshAiState(){
  return { day: "", n: 0, boostDay: "", boostLimit: 0, bonus: 0, redeems: {} };
}
function normalizeAiState(raw){
  var a = (raw && typeof raw === "object") ? raw : {};
  var okDay = function(v){ return (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v)) ? v : ""; };
  var out = freshAiState();
  out.day = okDay(a.day);
  out.n = Math.max(0, Math.min(9999, Math.floor(Number(a.n) || 0)));
  out.boostDay = okDay(a.boostDay);
  var bl = Math.floor(Number(a.boostLimit) || 0);
  out.boostLimit = (bl > 0 && bl <= 999) ? bl : 0;
  // 额外解析机会（兑换码抽奖获得，不随每日重置）
  out.bonus = Math.max(0, Math.min(9999, Math.floor(Number(a.bonus) || 0)));
  if(a.redeems && typeof a.redeems === "object"){
    Object.keys(a.redeems).forEach(function(k){
      var key = String(k).toLowerCase().slice(0, 40), ts = Math.max(0, Number(a.redeems[k]) || 0);
      if(key && ts) out.redeems[key] = ts;
    });
  }
  // v2.4.0 旧字段迁移：lastRedeem 属于 kfcv50
  if(!out.redeems.kfcv50 && Number(a.lastRedeem) > 0) out.redeems.kfcv50 = Math.max(0, Number(a.lastRedeem) || 0);
  return out;
}
function aiRecord(){
  if(!st) return freshAiState();
  if(!st.ai || typeof st.ai !== "object") st.ai = freshAiState();
  return st.ai;
}
function aiRedeems(){
  var a = aiRecord();
  if(!a.redeems || typeof a.redeems !== "object") a.redeems = {};
  return a.redeems;
}
function aiQuotaInfo(tk){
  var a = aiRecord();
  tk = tk || todayKey();
  if(a.day !== tk){ a.day = tk; a.n = 0; }
  var used = Math.max(0, Number(a.n) || 0);
  var limit = AI_DAILY_FREE;
  if(a.boostDay === tk && Number(a.boostLimit) > limit) limit = Math.min(999, Number(a.boostLimit));
  var bonus = Math.max(0, Math.floor(Number(a.bonus) || 0));
  return { used: used, limit: limit, left: Math.max(0, limit - used), bonus: bonus,
           totalLeft: Math.max(0, limit - used) + bonus, boosted: limit > AI_DAILY_FREE };
}
/* 消耗 1 次解析机会：优先扣当日额度，不够再扣额外机会。返回 "daily" / "bonus" / ""（已用尽） */
function aiQuotaConsume(){
  var q = aiQuotaInfo();
  if(q.used < q.limit){
    aiRecord().n = q.used + 1;
    return "daily";
  }
  if(q.bonus > 0){
    aiRecord().bonus = q.bonus - 1;
    return "bonus";
  }
  return "";
}
function aiQuotaRefund(kind){
  var a = aiRecord();
  if(kind === "bonus"){
    a.bonus = Math.max(0, (Number(a.bonus) || 0) + 1);
    return;
  }
  if(a.day === todayKey() && Number(a.n) > 0) a.n = Number(a.n) - 1;
}
function redeemCooldownLeft(code, now){
  var key = String(code || "").trim().toLowerCase();
  var cfg = redeemCfg(key);
  if(!cfg || !cfg.cooldown) return 0;
  var last = Number(aiRedeems()[key]) || 0;
  if(!last) return 0;
  return Math.max(0, cfg.cooldown - ((now ? now.getTime() : Date.now()) - last));
}
function redeemCode(input, now){
  now = now || new Date();
  var code = String(input == null ? "" : input).trim().toLowerCase();
  if(!code) return { ok: false, msg: "请输入兑换码" };
  var cfg = redeemCfg(code);
  if(!cfg) return { ok: false, msg: "兑换码无效" };
  // 服务端码：次数必须由服务端记账，本地这条路径不发放（否则改存档就能白拿）
  if(cfg.server) return { ok: false, msg: "这个兑换码需要联网兑换，请直接点右边「兑换」" };
  var rd = aiRedeems();
  if(cfg.once && rd[code]) return { ok: false, msg: "每位用户仅可兑换一次，你已经兑换过啦" };
  if(Array.isArray(cfg.weekdays) && cfg.weekdays.length && cfg.weekdays.indexOf(now.getDay()) < 0){
    return { ok: false, msg: "该兑换码仅限" + weekdaysText(cfg.weekdays) + "使用" };
  }
  var left = redeemCooldownLeft(code, now);
  if(left > 0){
    var mins = Math.ceil(left / 60000);
    return { ok: false, msg: "冷却中，还需 " + Math.floor(mins / 60) + " 小时 " + (mins % 60) + " 分钟" };
  }
  var a = aiRecord();
  rd[code] = now.getTime();
  var dayK = dateKey(now);
  if(cfg.limit != null){
    var prev = (a.boostDay === dayK) ? (Number(a.boostLimit) || 0) : 0;
    var uplift = Math.max(prev, Math.floor(Number(cfg.limit) || 0), AI_DAILY_FREE);
    a.boostDay = dayK;
    a.boostLimit = Math.min(999, uplift);
  }
  if(cfg.gamble && typeof cfg.gamble === "object"){
    // 概率奖励：命中得额外解析机会（不随每日重置），未命中什么也没有；兑换本身已消耗（once 码不可再试）
    var hit = Math.random() < (Number(cfg.gamble.p) || 0);
    var gain = hit ? Math.max(0, Math.floor(Number(cfg.gamble.bonus) || 0)) : 0;
    if(gain > 0) a.bonus = Math.max(0, Math.min(9999, (Number(a.bonus) || 0) + gain));
    return { ok: true, bonus: gain,
      msg: gain > 0 ? ("恭喜！获得 " + gain + " 次 AI 解析机会")
                    : "差一点点～这次什么也没有发生（该码每位用户仅可兑换一次）" };
  }
  return { ok: true, msg: "兑换成功：今日 AI 解析上限已提升至 " + a.boostLimit + " 题" };
}
/* 兑换入口：本地码走 redeemCode（存 st.ai、随账号同步）；
   服务端码走 /api/user/redeem，次数记在服务端 ai_credits，换设备也不丢。 */
async function redeemCodeApply(input){
  var code = String(input == null ? "" : input).trim().toLowerCase();
  if(!code) return { ok: false, msg: "请输入兑换码" };
  var cfg = redeemCfg(code);
  if(cfg && !cfg.server) return redeemCode(input);
  if(OFFLINE || DEMO) return { ok: false, msg: "离线版 / 演示版无法兑换这类兑换码" };
  if(!currentUser || currentUser.id === "offline" || currentUser.id === "demo"){
    return { ok: false, msg: "请先登录后再兑换" };
  }
  try{
    var r = await apiReq("POST", "/api/user/redeem", { code: code });
    refreshAiStatus();
    return { ok: true, msg: "兑换成功：获得 " + (Number(r && r.credits) || 0) + " 次公共通道解析机会" };
  }catch(e){
    if(e && e.status === 401) return { ok: false, msg: "登录状态已过期，请重新登录后再兑换" };
    return { ok: false, msg: (e && e.message) || "兑换失败，请稍后重试" };
  }
}
function openQuotaModal(){
  var m = document.getElementById("mQuota");
  if(!m) return;
  // 走服务端公共通道时额度记在服务端，本地 aiQuotaInfo 的 n 不再递增，
  // 直接用它会显示「已用 0 / 10」。有服务端额度就以它为准。
  var srv = AI_SERVER_QUOTA;
  var q = srv ? { used: Number(srv.used) || 0, limit: Number(srv.dailyLimit) || 0 } : aiQuotaInfo();
  try{ console.log("[ai] 额度弹窗 used=" + q.used + " limit=" + q.limit + " source=" + (srv ? "server" : "local")); }catch(e){}
  var d = document.getElementById("quotaDesc");
  if(d) d.textContent = "今天的 AI 解析体验额度已用完（" + q.used + " / " + q.limit + " 题），明天会重置。"
    + "想继续不限次数使用，可在「我的」填写自己的 API Key（只存本机，不随账号同步）。";
  m.hidden = false;
}
function goOwnApi(){
  var m = document.getElementById("mQuota");
  if(m) m.hidden = true;
  st.tab = "me"; save(); render();
  setTimeout(function(){
    var card = document.getElementById("meAiCard");
    if(card && card.scrollIntoView){ try{ card.scrollIntoView({ behavior: "smooth", block: "center" }); }catch(e){} }
    var ep = document.getElementById("aiEndpoint");
    if(ep && ep.focus){ try{ ep.focus(); }catch(e){} }
  }, 80);
}
var AI_PRESETS = [
  ["DeepSeek", "https://api.deepseek.com/v1"],
  ["通义千问", "https://dashscope.aliyuncs.com/compatible-mode/v1"],
  ["Kimi", "https://api.moonshot.cn/v1"],
  ["智谱 GLM", "https://open.bigmodel.cn/api/paas/v4"],
  ["硅基流动", "https://api.siliconflow.cn/v1"],
  ["OpenRouter", "https://openrouter.ai/api/v1"],
  ["OpenAI", "https://api.openai.com/v1"],
  ["火山方舟", "https://ark.cn-beijing.volces.com/api/v3"]
];
var aiCache = {};
function aiCfg(){
  try{
    var c = JSON.parse(localStorage.getItem(AI_CFG_KEY) || "{}");
    return {
      endpoint: String(c.endpoint || "").replace(/\/+$/, ""),
      key: String(c.key || ""),
      model: String(c.model || "")
    };
  }catch(e){ return { endpoint: "", key: "", model: "" }; }
}
function setAiCfg(c){
  try{ localStorage.setItem(AI_CFG_KEY, JSON.stringify(c)); }catch(e){}
}
var AI_OUT_KEY = "zywkx_ai_out";
function aiOutGet(ck){
  try{ var m = JSON.parse(localStorage.getItem(AI_OUT_KEY) || "{}"); return (typeof m[ck] === "string") ? m[ck] : ""; }
  catch(e){ return ""; }
}
function aiOutSet(ck, text){
  try{
    var m = JSON.parse(localStorage.getItem(AI_OUT_KEY) || "{}");
    m[ck] = text;
    var keys = Object.keys(m);
    if(keys.length > 200){ keys.slice(0, keys.length - 200).forEach(function(k){ delete m[k]; }); }
    localStorage.setItem(AI_OUT_KEY, JSON.stringify(m));
  }catch(e){}
}
function aiOutCount(){
  try{ return Object.keys(JSON.parse(localStorage.getItem(AI_OUT_KEY) || "{}")).length; }catch(e){ return 0; }
}
function aiUsingOwn(){
  var c = aiCfg();
  return !!(c.endpoint && c.key && c.model);
}
function aiReady(){
  if(aiUsingOwn()) return true;
  if(OFFLINE || DEMO) return false;   // 离线版与纯静态演示版不含公共 AI 代理
  return !!(AI_DEFAULT && AI_DEFAULT.available);
}
async function refreshAiStatus(){
  if(OFFLINE || DEMO || !currentUser || currentUser.id === "offline" || currentUser.id === "demo"){
    AI_DEFAULT.available = false;
    AI_SERVER_QUOTA = null;
    return false;
  }
  try{
    var r = await apiReq("GET", "/api/ai/status");
    AI_DEFAULT.available = !!(r && r.enabled);
    AI_DEFAULT.reason = (r && r.reason) || "";
    // 兑换码换来的额外次数记在服务端：通道临时未开时也要能看到剩余次数
    var _srvBonus = Math.max(0, Number(r && r.bonus) || 0);
    AI_SERVER_QUOTA = (r && (r.enabled || _srvBonus > 0)) ? {
      enabled: !!(r && r.enabled),
      dailyLimit: Number(r && r.dailyLimit) || AI_DAILY_FREE,
      used: Math.max(0, Number(r && r.used) || 0),
      left: Math.max(0, Number(r && r.left) || 0),
      bonus: _srvBonus,
      totalLeft: Math.max(0, Math.round(Number(r && r.totalLeft) || 0))
    } : null;
    return AI_DEFAULT.available;
  }catch(e){
    AI_DEFAULT.available = false;
    AI_SERVER_QUOTA = null;
    return false;
  }
}
function unescapeEx(s){
  return String(s).replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&").replace(/&quot;/g, '"');
}
/* 多选题的正确答案可能是多个：统一拼成 "B．乙；D．丁" 送进提示词 */
function aiAnsText(q){
  return qAns(q).map(function(i){ return LETTERS[i] + "．" + q.options[i]; }).join("；");
}
function buildAiPrompt(q){
  var opts = q.options.map(function(o, i){ return LETTERS[i] + "．" + o; }).join("\n");
  var stem = q.stem.replace(/^\s*【[^】]*】\s*/, "");
  return "请为下面这道" + (qMulti(q) ? "多选题（答案不止一个，判断时必须逐项核对）" : "单选题") + "写一段更详细的解析，帮助理解和记忆。\n\n"
    + "题干：" + stem + "\n"
    + "选项：\n" + opts + "\n"
    + "正确答案：" + aiAnsText(q) + "\n"
    + (q.ex ? "现有简析：" + unescapeEx(q.ex) + "\n" : "")
    + "\n要求：\n"
    + "1. 第一句点明考点归属（疾病、机制、诊断标准或治疗原则）；\n"
    + "2. 说明正确答案为何成立；\n"
    + "3. 指出其余选项错在哪里，同类可合并；\n"
    + "4. 最后给一句易错点或记忆提示；\n"
    + "5. 全文 200 至 350 字，纯中文，不使用 Markdown 符号与小标题。";
}
/* 本次解析用的模型：服务端在 SSE 响应头 X-AI-Model 里回传，按题号缓存，
   刷新页面后再看同一个解析也还能知道是哪个模型写的。 */
var AI_MODEL_KEY = "zywkx_ai_model";
function aiModelGet(ck){
  try{ var m = JSON.parse(localStorage.getItem(AI_MODEL_KEY) || "{}"); return (typeof m[ck] === "string") ? m[ck] : ""; }
  catch(e){ return ""; }
}
function aiModelSet(ck, model){
  if(!model) return;
  try{
    var m = JSON.parse(localStorage.getItem(AI_MODEL_KEY) || "{}");
    m[ck] = model;
    var keys = Object.keys(m);
    if(keys.length > 200){ keys.slice(0, keys.length - 200).forEach(function(k){ delete m[k]; }); }
    localStorage.setItem(AI_MODEL_KEY, JSON.stringify(m));
  }catch(e){}
}
/* 在解析结果下方注明模型；没有模型信息（旧缓存 / 离线版浏览器直连）就整行隐藏 */
function showAiModel(elId, model){
  var el = document.getElementById(elId);
  if(!el) return;
  if(!model){ el.hidden = true; el.textContent = ""; return; }
  el.textContent = "解析模型：" + model;
  el.hidden = false;
}
async function readSSEStream(res, out, onMeta){
  // 公共通道每次随机挑一个模型，服务端把本次实际用的模型放在响应头里
  if(onMeta){
    var mm = "";
    try{ mm = res.headers.get("X-AI-Model") || ""; }catch(e){}
    if(mm) onMeta(mm);
  }
  var reader = res.body.getReader();
  var dec = new TextDecoder();
  var buf = "", text = "";
  out.textContent = "";
  while(true){
    var r = await reader.read();
    if(r.done) break;
    buf += dec.decode(r.value, { stream: true });
    var lines = buf.split("\n");
    buf = lines.pop();
    for(var i = 0; i < lines.length; i++){
      var line = lines[i].trim();
      if(line.indexOf("data:") !== 0) continue;
      var payload = line.slice(5).trim();
      if(!payload || payload === "[DONE]") continue;
      try{
        var j = JSON.parse(payload);
        var ch = j.choices && j.choices[0];
        var delta = ch && (ch.delta || ch.message);
        if(delta && delta.content){ text += delta.content; out.textContent = text; }
      }catch(e){}
    }
  }
  if(!text) out.textContent = "（模型没有返回内容，请检查模型名与端点）";
  return text;
}
async function streamAI(cfg, q, out, prompt, onMeta){
  var text = prompt || buildAiPrompt(q);
  // 离线单文件版 / 纯静态演示版没有本站服务端，只能浏览器直连（会受厂商跨域限制）
  if(OFFLINE || DEMO){
    var res = await fetch(cfg.endpoint + "/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + cfg.key },
      body: JSON.stringify({
        model: cfg.model,
        stream: true,
        temperature: 0.3,
        messages: [
          { role: "system", content: "你是临床医学考试辅导老师，回答准确、简洁、只说中文。" },
          { role: "user", content: text }
        ]
      })
    });
    if(!res.ok){
      var msg = "";
      try{ msg = (await res.text()).slice(0, 90); }catch(e){}
      throw new Error("HTTP " + res.status + (msg ? "：" + msg : ""));
    }
    return readSSEStream(res, out, onMeta);
  }
  // 在线版：自备 API 也走本站服务端中转，绕开厂商不返回 CORS 头导致的失败
  var r2 = await fetch("/api/ai/proxy", {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      endpoint: cfg.endpoint,
      key: cfg.key,
      model: cfg.model,
      prompt: text
    })
  });
  if(!r2.ok){
    var data = null;
    try{ data = await r2.json(); }catch(e){}
    var err = new Error((data && (data.message || data.error)) || ("HTTP " + r2.status));
    err.status = r2.status;
    throw err;
  }
  return readSSEStream(r2, out, onMeta);
}
async function streamAIProxy(q, out, prompt, onMeta){
  // 公共体验通道：不带任何凭据，由服务端用自己的密钥中转并计额度
  var res = await fetch("/api/ai/proxy", {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      bank: st.activeBank,
      qid: q.id,
      prompt: prompt || buildAiPrompt(q)
    })
  });
  if(!res.ok){
    var data = null;
    try{ data = await res.json(); }catch(e){}
    var err = new Error((data && (data.message || data.error)) || ("HTTP " + res.status));
    err.status = res.status;
    throw err;
  }
  return readSSEStream(res, out, onMeta);
}
async function runAI(q, regen){
  if(!q) return;
  var out = document.getElementById("aiOut");
  var btn = document.getElementById("btnAI");
  if(!out || !btn) return;
  if(!aiReady()){ toast("AI 解析暂不可用，请在「我的」配置自己的 API"); return; }
  var ck = st.activeBank + ":" + q.id;
  var useOwn = aiUsingOwn();
  // 公共通道每次随机挑一个模型，服务端在响应头回传本次实际用的模型
  var usedModel = "";
  function onMeta(m){ usedModel = m; showAiModel("aiModelNote", m); }
  if(!regen){
    // 已生成过（本机缓存）直接展示，不扣次数；再次点击「重新生成」才重新调用（重复生成也计 1 次）
    var hit = aiCache[ck] || aiOutGet(ck);
    if(hit){
      aiCache[ck] = hit;
      out.hidden = false; out.textContent = hit;
      showAiModel("aiModelNote", aiModelGet(ck));
      btn.textContent = "✨ 重新生成";
      var agHit = document.getElementById("btnAiAgain");
      if(agHit) agHit.hidden = false;
      return;
    }
  }
  out.hidden = false;
  out.textContent = "正在生成…";
  btn.disabled = true; btn.textContent = "生成中…";
  try{
    var text = useOwn ? await streamAI(aiCfg(), q, out, null, onMeta)
                      : await streamAIProxy(q, out, null, onMeta);
    if(!text) throw new Error("EMPTY_REPLY");
    aiCache[ck] = text;
    aiOutSet(ck, text);
    aiModelSet(ck, usedModel);
    var agNew = document.getElementById("btnAiAgain");
    if(agNew) agNew.hidden = false;
    if(!useOwn){
      refreshAiStatus();
      toast("已生成 AI 解析");
    }
  }catch(e){
    console.warn("[ai] 生成失败 status=" + (e && e.status) + " msg=" + (e && e.message) + " own=" + useOwn);
    if(!useOwn && e && e.status === 429){
      openQuotaModal();
    }
    var detail;
    if(useOwn){
      var raw = (e && e.message === "EMPTY_REPLY")
        ? "模型没有返回内容，请检查模型名与端点"
        : esc(e && e.message ? e.message : "网络或跨域问题");
      detail = "生成失败：" + raw + '<br>常见原因：Key 无效、模型名不对、端点地址写错。'
        + '在线版由本站服务端中转，不受厂商浏览器跨域限制。';
    }else if(e && e.status === 429){
      detail = "今天的 AI 解析体验额度已用完，也可在「我的」填写自己的 API。";
    }else if(e && e.status === 401){
      detail = "登录状态已过期，请重新登录后再试。";
    }else if(e && e.status === 503){
      detail = "公共 AI 通道未配置，请在「我的 → 我的 AI API」填写自己的端点、Key 与模型。";
    }else{
      detail = "生成失败，请稍后重试；生成失败不扣次数。也可在「我的」填写自己的 API。";
    }
    out.innerHTML = '<span class="aierr">' + detail + '</span>';
  }finally{
    btn.disabled = false; btn.textContent = "✨ 重新生成";
  }
}


/* ---------- AI 追问：换个说法（v3.9.1） ---------- */
/* 复用同一条 SSE 通道（自备 API / 服务端代理），只是把上一版解析带上并要求彻底换讲法。
   结果覆盖同一题的缓存，多次追问只保留最新一版。 */
async function runAIFollow(q){
  if(!q) return;
  var out = document.getElementById("aiOut");
  var btn = document.getElementById("btnAiAgain");
  var ai = document.getElementById("btnAI");
  if(!out || !btn) return;
  if(!aiReady()){ toast("AI 解析暂不可用，请在「我的」配置自己的 API"); return; }
  var prev = String(out.textContent || "").trim();
  var ck = st.activeBank + ":" + q.id;
  var prompt = buildAiPrompt(q)
    + (prev ? "\n\n上一版解析（考生读完仍然没懂）：\n" + prev : "")
    + "\n\n这次请完全换一种讲法：用最通俗的生活化类比讲机制，逐个选项说清为什么不选，最后给一句记忆口诀；"
    + "不要重复上一版的原句，不要使用 Markdown 符号，200 至 300 字，纯中文。";
  var useOwn = aiUsingOwn();
  var followModel = "";
  function onFollowMeta(m){ followModel = m; showAiModel("aiModelNote", m); }
  btn.disabled = true;
  if(ai){ ai.disabled = true; ai.textContent = "生成中…"; }
  out.hidden = false; out.textContent = "正在换个说法…";
  try{
    var text = useOwn ? await streamAI(aiCfg(), q, out, prompt, onFollowMeta)
                      : await streamAIProxy(q, out, prompt, onFollowMeta);
    if(!text) throw new Error("EMPTY_REPLY");
    aiCache[ck] = text;
    aiOutSet(ck, text);
    aiModelSet(ck, followModel);
    if(!useOwn) refreshAiStatus();
  }catch(e){
    console.warn("[ai] 换个说法失败 status=" + (e && e.status) + " msg=" + (e && e.message) + " own=" + useOwn);
    if(!useOwn && e && e.status === 429) openQuotaModal();
    var why = "换个说法失败了，请稍后重试（失败不扣次数）。";
    if(!useOwn && e && e.status === 429) why = "今天的 AI 解析体验额度已用完，也可在「我的」填写自己的 API。";
    else if(e && e.status === 401) why = "登录状态已过期，请重新登录后再试。";
    else if(e && e.status === 503) why = "公共 AI 通道未配置，请在「我的 → 我的 AI API」填写自己的端点、Key 与模型。";
    out.innerHTML = '<span class="aierr">' + why + '</span>';
  }finally{
    btn.disabled = false;
    if(ai){ ai.disabled = false; ai.textContent = "✨ 重新生成"; }
  }
}

/* ---------- AI 题目自查：题目有没有可能出错（v3.9.4） ---------- */
/* 题库是脚本从试卷抽出来的，历史上出现过「题干残缺」「解析正文正确但结论挂错选项」
 * 「混进非本库题目」等缺陷。学生觉得答案别扭时，可以让 AI 以命题审核的角度核对
 * 题干 / 选项 / 题库答案 / 解析是否自相矛盾，再决定要不要「报错」反馈。
 * 结论只作提示：不改题、不改判分、不进统计，最终以管理员核实为准。 */
function buildAiCheckPrompt(q){
  var opts = q.options.map(function(o, i){ return LETTERS[i] + "．" + o; }).join("\n");
  var stem = q.stem.replace(/^\s*【[^】]*】\s*/, "");
  var bk = BANK_MAP[st.activeBank] || {};
  return "请以医学考试命题审核老师的身份，核对下面这道" + (qMulti(q) ? "多选题（答案应为 2 个及以上）" : "单选题") + "本身有没有出题缺陷。"
    + "不要默认它是对的，也不要为了让题库答案成立而编造理由。\n\n"
    + "题库：" + (bk.name || "未知") + "　题号：" + q.no + "\n"
    + "题干：" + stem + "\n"
    + "选项：\n" + opts + "\n"
    + "题库给出的答案：" + aiAnsText(q) + "\n"
    + (q.ex ? "题库自带解析：" + unescapeEx(q.ex) + "\n" : "题库没有提供解析。\n")
    + (q.off ? "注意：这道题已被标注「可能非本库题目（" + q.off + "）」，请判断它是否属于本学科。\n" : "")
    + (q.fimg ? "注意：这道题缺少配图，题干可能依赖一张影像或示意图。\n" : "")
    + "\n请依次核对：\n"
    + "1. 题干是否残缺、是否缺前提（例如只写「其」「上述」「该患者」却没有病例信息），是否缺少解题必需的关键信息；\n"
    + "2. 选项是否存在两个都成立、互相重复、全部错误或没有正确答案的情况；\n"
    + "3. 题库答案是不是真的最优解，与选项内容、教材结论是否一致；\n"
    + "4. 题库解析的结论有没有挂到错误的选项上（正文讲的是 A，结论却标 B 这类错位）。\n\n"
    + "输出格式（严格照做）：\n"
    + "第一行只写「结论：可能没问题」或「结论：可能有问题」；\n"
    + "之后分条说明理由，每条不超过 40 字，最多 4 条；\n"
    + "若可能有问题，最后一句写「建议反馈给管理员」。\n"
    + "全文 120 至 250 字，纯中文，不使用 Markdown 符号与小标题。";
}
/* 从回答开头判断结论倾向：openai 兼容模型常会把「结论」写成一句话，不能只看关键词顺序 */
function aiCheckVerdict(text){
  var head = String(text || "").replace(/^\s+/, "").slice(0, 60);
  if(/可能没问题|没有(明显)?问题|无问题|不属于.*问题|应为正确/.test(head)) return "ok";
  if(/可能有问题|存在问题|有缺陷|有误|疑似|建议反馈/.test(head)) return "bad";
  return "";
}
/* 把「可能有问题」的自查结论上报到后台，供管理员汇总成可疑题清单。
   同一台设备同一题一天只报一次；上报失败静默，绝不影响刷题。 */
function reportAiDoubt(q, text){
  if(!q) return;
  var key = "zywkx_doubt_" + st.activeBank + "_" + q.id;
  // 必须用本地日期：UTC 日界在北京时间 00:00–08:00 会差一天，去重就会失效或早一天放开
  var today = (typeof todayKey === "function") ? todayKey() : new Date().toISOString().slice(0, 10);
  try{ if(localStorage.getItem(key) === today) return; localStorage.setItem(key, today); }catch(e){}
  var lines = String(text || "").split("\n").map(function(s){ return s.trim(); })
    .filter(function(s){ return s && !/^结论[:：]/.test(s); });
  apiReq("POST", "/api/user/doubt", {
    bank: st.activeBank, qid: q.id, no: q.no, verdict: "bad",
    reason: lines.join("；").slice(0, 600)
  }).catch(function(e){ console.warn("[ai] 质疑上报失败 status=" + (e && e.status)); });
}
function renderAiCheck(out, q, text, model){
  var v = aiCheckVerdict(text);
  var chip = v === "ok" ? '<span class="aichip ok">可能没问题</span>'
    : v === "bad" ? '<span class="aichip bad">可能有问题</span>' : "";
  var body = text;
  if(chip){
    var stripped = String(text).replace(/^\s*结论[:：][^\n]*\n?/, "");
    if(stripped.trim()) body = stripped;
  }
  out.hidden = false;
  out.innerHTML = chip + '<div class="aicktext">' + esc(body) + '</div>'
    + (model ? '<div class="aimodel">解析模型：' + esc(model) + '</div>' : '')
    + (v === "bad" ? '<button class="linkbtn" id="btnCheckReport" type="button">反馈给管理员（附带题库与题号）</button>' : "");
  var r = document.getElementById("btnCheckReport");
  if(r) r.addEventListener("click", function(){ openReport(q.id); });
  if(v === "bad") reportAiDoubt(q, text);
}
async function runAICheck(q){
  if(!q) return;
  var out = document.getElementById("aiCheckOut");
  var btn = document.getElementById("btnAiCheck");
  if(!out || !btn) return;
  if(!aiReady()){ toast("AI 解析暂不可用，请在「我的」配置自己的 API"); return; }
  var ck = st.activeBank + ":" + q.id + "|check";
  var useOwn = aiUsingOwn();
  // 核过一次就存本机，再点不重复消耗次数（换题或清缓存后才会重新问）
  var hit = aiCache[ck] || aiOutGet(ck);
  if(hit){ renderAiCheck(out, q, hit, aiModelGet(ck)); return; }
  var prompt = buildAiCheckPrompt(q);
  out.hidden = false;
  out.textContent = "正在核对题干、选项与答案是否自相矛盾…";
  btn.disabled = true;
  var checkModel = "";
  function onCheckMeta(m){ checkModel = m; }
  try{
    var text = useOwn ? await streamAI(aiCfg(), q, out, prompt, onCheckMeta)
                      : await streamAIProxy(q, out, prompt, onCheckMeta);
    if(!text) throw new Error("EMPTY_REPLY");
    aiCache[ck] = text;
    aiOutSet(ck, text);
    aiModelSet(ck, checkModel);
    renderAiCheck(out, q, text, checkModel);
    if(!useOwn) refreshAiStatus();
  }catch(e){
    console.warn("[ai] 题目自查失败 status=" + (e && e.status) + " msg=" + (e && e.message) + " own=" + useOwn);
    if(!useOwn && e && e.status === 429) openQuotaModal();
    var why;
    if(!useOwn && e && e.status === 429) why = "今天的 AI 解析体验额度已用完，也可在「我的」填写自己的 API。";
    else if(e && e.status === 401) why = "登录状态已过期，请重新登录后再试。";
    else if(e && e.status === 503) why = "公共 AI 通道未配置，请在「我的 → 我的 AI API」填写自己的端点、Key 与模型。";
    else why = "核对失败，请稍后重试（失败不扣次数）。";
    out.innerHTML = '<span class="aierr">' + why + '</span>';
  }finally{
    btn.disabled = false;
  }
}
