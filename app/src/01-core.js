const RAW_DATA = /*__DATA__*/;
const DATA = (function(d){
  if(d && Array.isArray(d.banks) && d.banks.length){
    d.banks.forEach(function(b){
      if(!Array.isArray(b.questions)) b.questions = null;
      b.loaded = Array.isArray(b.questions);
      if(typeof b.count !== "number") b.count = b.loaded ? b.questions.length : 0;
    });
    return d;
  }
  // 兼容旧的单题库产物
  if(d && Array.isArray(d.questions)){
    var _b0 = { id: "default", name: "题库", short: "题库", seal: "题", desc: "",
                questions: d.questions, topics: [], ready: true,
                loaded: true, count: d.questions.length };
    return { banks: [_b0], defaultBank: "default" };
  }
  return { banks: [], defaultBank: "" };
})(RAW_DATA);
const BANK_MAP = {};
DATA.banks.forEach(function(b){ BANK_MAP[b.id] = b; });

/* 分库（套卷二级菜单）：把带 units 元信息的题库拆成虚拟子库（id = 父库@分库名），
   练习进度/错题本/队列与父库各自独立，题目数据复用父库懒加载结果 */
var UNIT_BANKS = [];
(function(){
  DATA.banks.slice().forEach(function(b){
    if(!Array.isArray(b.units) || !b.units.length) return;
    b.units.forEach(function(u){
      var setsMap = {};
      (u.sets || []).forEach(function(s){ setsMap[s] = 1; });
      var ub = {
        id: b.id + "@" + u.name, parent: b.id, unit: u.name, unitSets: setsMap,
        name: b.name + " · " + u.name, short: u.name, seal: u.seal || u.name.slice(0, 1),
        desc: "按套卷分库 · " + u.count + " 题", count: u.count,
        ready: !!b.ready, loaded: false, questions: null,
        topics: b.topics || [], aiEx: !!b.aiEx
      };
      BANK_MAP[ub.id] = ub;
      UNIT_BANKS.push(ub);
    });
  });
})();
function unitBanksOf(bankId){
  return UNIT_BANKS.filter(function(u){ return u.parent === bankId; });
}

var QS = [], TOTAL = 0, byId = new Map();
var TOPIC_RULES = [], TOPICS = [], TOPIC_MAP = {};

function computeTopicMap(){
  var m = {};
  QS.forEach(function(q){
    var stem = q.stem || "", hit = "";
    // 题库可显式指定板块（多系统合并题库），优先于正则匹配
    if(q.topic && TOPICS.indexOf(q.topic) >= 0){ m[q.id] = q.topic; return; }
    // 先看题干；题干没有线索时再用选项兜底（病例题的病名常只出现在选项里）
    for(var i = 0; i < TOPIC_RULES.length; i++){
      if(TOPIC_RULES[i][1].test(stem)){ hit = TOPIC_RULES[i][0]; break; }
    }
    if(!hit && q.options && q.options.length){
      var joined = stem + " " + q.options.join(" ");
      for(var j = 0; j < TOPIC_RULES.length; j++){
        if(TOPIC_RULES[j][1].test(joined)){ hit = TOPIC_RULES[j][0]; break; }
      }
    }
    m[q.id] = hit;
  });
  return m;
}
function bindBankData(id){
  var b = BANK_MAP[id] || DATA.banks[0] || null;
  if(!b){
    QS = []; TOTAL = 0; byId = new Map(); TOPIC_RULES = []; TOPICS = []; TOPIC_MAP = {};
    return null;
  }
  QS = b.questions || [];
  TOTAL = QS.length;
  byId = new Map(QS.map(function(q){ return [q.id, q]; }));
  TOPIC_RULES = (b.topics || []).map(function(t){
    var re;
    try{ re = new RegExp(t.pattern); }catch(e){ re = /$^/; }
    return [t.name, re];
  });
  TOPICS = TOPIC_RULES.map(function(r){ return r[0]; });
  TOPIC_MAP = computeTopicMap();
  return b;
}
/* 题库题目按库懒加载：启动时只带元信息，进入某库时才加载该库 JSON */
var _bankLoad = {};
function _shareQuery(){
  try{
    var m = location.search.match(/[?&]sharecode=([^&]+)/);
    return m ? ("?sharecode=" + m[1]) : "";
  }catch(e){ return ""; }
}
function ensureBankData(id){
  var b = BANK_MAP[id];
  if(!b) return Promise.resolve(false);
  if(b.loaded) return Promise.resolve(true);
  if(!(b.ready && b.count)) return Promise.resolve(false);
  if(b.parent){
    // 分库：先加载父库题目，再按 set 过滤出本分库的题目
    if(_bankLoad[id]) return _bankLoad[id];
    _bankLoad[id] = ensureBankData(b.parent).then(function(ok){
      if(!ok){ _bankLoad[id] = null; return false; }
      var p = BANK_MAP[b.parent];
      var qs = ((p && p.questions) || []).filter(function(q){ return !!b.unitSets[q.set]; });
      b.questions = qs;
      b.count = qs.length;
      b.loaded = true;
      return true;
    });
    return _bankLoad[id];
  }
  if(_bankLoad[id]) return _bankLoad[id];
  _bankLoad[id] = fetch("banks/" + id + ".json" + _shareQuery())
    .then(function(r){
      if(!r.ok) throw new Error("HTTP " + r.status);
      return r.json();
    })
    .then(function(j){
      b.questions = (j && j.questions) || [];
      b.loaded = true;
      b.count = b.questions.length;
      return true;
    })
    .catch(function(){ _bankLoad[id] = null; return false; });
  return _bankLoad[id];
}
const LETTERS = ["A","B","C","D","E"];
const KEY = "zywkx_quiz_v1";
const DEMO = !!window.__DEMO__;
const OFFLINE = !!window.__OFFLINE__;   // 离线单文件版：无登录/云同步/外部请求
const USER_KEY = "zywkx_user";

// 非本库题目标注：构建期由 app/build.py 的 OFF_TOPIC 规则给题目打 q.off（"妇科" / "儿科"）。
// 只做提示，不影响判分、统计与错题本。
function offTag(q){
  return (q && q.off) ? '<span class="offtag">可能非本库题目 · ' + esc(q.off) + '</span>' : "";
}

