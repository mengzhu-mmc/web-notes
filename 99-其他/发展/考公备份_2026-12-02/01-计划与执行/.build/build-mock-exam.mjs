// 生成 S0 摸底自测卷（静态 HTML，含答题卡与答案串生成器，不含答案）
// 格式事实（2025国考执法卷/2025河南统考，gwy-zhenti）：
//   - "## 题目" 主节含非资料分析题；资料分析题内嵌在文末 "## 材料 N" 小节中（材料文本在前，题组随后）
//   - 答案解析在每个题的 <details> 块内
// 用法: node "F:/【考公】/.build/build-mock-exam.mjs"
import fs from 'node:fs';

const HENAN = 'F:/【考公】/10-资源_GitHub真题库/gwy-zhenti/省考/河南/2025/行测-统考.md';
const GKZF  = 'F:/【考公】/10-资源_GitHub真题库/gwy-zhenti/国考/2025/行测-行政执法.md';
const HENAN_PREFIX = '10-资源_GitHub真题库/gwy-zhenti/省考/河南/2025';
const GKZF_PREFIX  = '10-资源_GitHub真题库/gwy-zhenti/国考/2025';
const OUT = 'F:/【考公】/10-真题_S0摸底自测卷.html';
const KEY = 'F:/【考公】/.build/answer-key.json';

const md = fs.readFileSync(HENAN, 'utf8');
const gk = fs.readFileSync(GKZF, 'utf8');

function parseModuleTable(text) {
  const rows = [];
  let m;
  const re = /^\| ([^|*]+?) \| (\d+) \| (\d+)\s*[–-]\s*(\d+) \|/gm;
  while ((m = re.exec(text))) rows.push({ name: m[1].trim(), count: +m[2], start: +m[3], end: +m[4] });
  return rows;
}

function extractAnswer(body) {
  const dm = body.match(/<details>([\s\S]*?)<\/details>/);
  if (!dm) return { answer: null, clean: body };
  const am = dm[1].match(/\*\*参考答案[^*]*\*\*\s*\n+\s*([A-D]+)/);
  return { answer: am ? am[1] : null, clean: body.replace(/<details>[\s\S]*?<\/details>/g, '') };
}

function esc(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/&lt;ins&gt;/g, '<ins>').replace(/&lt;\/ins&gt;/g, '</ins>')
    .replace(/&amp;nbsp;/g, '&nbsp;');
}

function mdToHtml(text, imgPrefix) {
  const lines = text.split('\n');
  const html = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }
    const imgM = line.trim().match(/^!\[([^\]]*)\]\(([^)]+)\)/);
    if (imgM) { html.push(`<img class="qimg" loading="lazy" src="${imgPrefix}/${imgM[2]}" alt="">`); i++; continue; }
    if (/^\s*\|/.test(line)) {
      const tbl = [];
      while (i < lines.length && /^\s*\|/.test(lines[i])) { tbl.push(lines[i].trim()); i++; }
      let t = '<table class="mdt">';
      tbl.forEach((r, ri) => {
        if (/^\|[\s:|-]+\|?$/.test(r)) return;
        const cells = r.replace(/^\||\|$/g, '').split('|').map(c => esc(c.trim()));
        t += '<tr>' + cells.map(c => `<${ri === 0 ? 'th' : 'td'}>${c}</${ri === 0 ? 'th' : 'td'}>`).join('') + '</tr>';
      });
      html.push(t + '</table>');
      continue;
    }
    const para = [line]; i++;
    while (i < lines.length && lines[i].trim() && !/^\s*\|/.test(lines[i]) && !/^\s*!\[/.test(lines[i])) { para.push(lines[i]); i++; }
    html.push('<p>' + esc(para.join('\n').trim()).replace(/\n/g, '<br>') + '</p>');
  }
  return html.join('\n');
}

function splitOptions(text) {
  const lines = text.split('\n');
  let aIdx = -1;
  for (let i = lines.length - 1; i >= 0; i--) {
    if (/^A[.．、]/.test(lines[i].trim())) {
      const b = lines.findIndex((l, j) => j > i && /^B[.．、]/.test(l.trim()));
      const c = lines.findIndex((l, j) => j > i && /^C[.．、]/.test(l.trim()));
      const d = lines.findIndex((l, j) => j > i && /^D[.．、]/.test(l.trim()));
      if (b > i && c > b && d > c) { aIdx = i; break; }
    }
  }
  if (aIdx < 0) return { stem: text, options: [], figure: false };
  const optLines = lines.slice(aIdx);
  const marks = [];
  optLines.forEach((l, j) => { if (/^[A-D][.．、]/.test(l.trim())) marks.push(j); });
  const options = [];
  for (let k = 0; k < marks.length; k++) {
    const seg = optLines.slice(marks[k], k + 1 < marks.length ? marks[k + 1] : optLines.length);
    const letter = seg[0].trim()[0];
    const content = seg.slice(1).join('\n').trim() || seg[0].trim().replace(/^[A-D][.．、]\s*/, '').trim();
    options.push({ letter, content });
  }
  const figure = options.length === 4 && options.every(o => o.content === o.letter);
  return { stem: lines.slice(0, aIdx).join('\n'), options, figure };
}

// 全文解析：题目散布在 "## 题目" 与各 "## 材料 N" 小节中
function parsePaper(mdText, imgPrefix) {
  const modules = parseModuleTable(mdText);
  const qMarks = [...mdText.matchAll(/^### 第 (\d+) 题\s*$/gm)].map(m => ({ n: +m[1], idx: m.index, len: m[0].length }));
  const mMarks = [...mdText.matchAll(/^## 材料 (\d+)\s*$/gm)].map(m => ({ idx: +m[1], start: m.index, len: m[0].length }));
  const questions = qMarks.map((q, i) => {
    const end = i + 1 < qMarks.length ? qMarks[i + 1].idx : mdText.length;
    const { answer, clean } = extractAnswer(mdText.slice(q.idx + q.len, end));
    const { stem, options, figure } = splitOptions(clean);
    // 属于哪个材料小节（小节起始位置之前且最后一个）
    let mat = null;
    for (const mm of mMarks) if (mm.start < q.idx) mat = mm.idx;
    return { n: q.n, answer, stemHtml: mdToHtml(stem, imgPrefix), options, figure, mat };
  });
  const materials = mMarks.map((mm, i) => {
    const end = i + 1 < mMarks.length ? mMarks[i + 1].start : mdText.length;
    const inner = mdText.slice(mm.start + mm.len, end);
    const qStart = inner.search(/^### 第 \d+ 题\s*$/m);
    return { idx: mm.idx, html: mdToHtml(qStart >= 0 ? inner.slice(0, qStart) : inner, imgPrefix) };
  });
  return { modules, questions, materials };
}

const henan = parsePaper(md, HENAN_PREFIX);
const gkzf  = parsePaper(gk, GKZF_PREFIX);

const modOf = n => henan.modules.find(m => n >= m.start && n <= m.end)?.name || '?';
// Part A：河南卷 1-105，剔除图形题
const partA = henan.questions.filter(q => q.n <= 105 && !q.figure);
const skippedFigures = henan.questions.filter(q => q.n <= 105 && q.figure);
// Part B：执法卷 111-130（资料分析，材料在其所属材料小节中）
const partB = gkzf.questions.filter(q => q.n >= 111 && q.n <= 130);
const bzMatIdx = [...new Set(partB.map(q => q.mat))].sort((a, b) => a - b);

// ---------- 答案表 ----------
const key = { _判卷规则: '', 河南卷: {}, 国考资料: {} };
for (const q of henan.questions) if (q.answer) key.河南卷[q.n] = q.answer;
for (const q of partB) if (q.answer) key.国考资料[q.n] = q.answer;
// 判卷规则随脚本生成（防手工补的规则在重生成时丢失）：河南卷段与国考段题号有重叠（111-120），答案不同卷不同
key._判卷规则 = `答案串题号 ${partA[0].n}-${partA[partA.length - 1].n} 查「河南卷」段；题号 ${partB[0].n}-${partB[partB.length - 1].n} 一律查「国考资料」段（河南卷段的 106-120 为资料题，HTML 已用国考卷替换，勿用于判卷）`;
fs.writeFileSync(KEY, JSON.stringify(key, null, 1));

// ---------- 组卷 ----------
const LIMITS = { '言语理解与表达': 25, '数量关系': 15, '判断推理': 25, '资料分析': 30, '政治理论': 10, '常识判断': 10 };
const ORDER = ['言语理解与表达', '数量关系', '判断推理', '资料分析', '政治理论', '常识判断'];
const label = { '言语理解与表达': '言语', '数量关系': '数量', '判断推理': '判断', '资料分析': '资料', '政治理论': '政论', '常识判断': '常识' };

function qCard(q, src, imgPrefix) {
  const opts = q.options.map(o =>
    `<div class="opt" data-q="${q.n}" data-k="${o.letter}"><span class="k">${o.letter}</span><span class="c">${mdToHtml(o.content, imgPrefix)}</span></div>`).join('');
  return `<div class="qcard" id="q${q.n}" data-n="${q.n}">
    <div class="qhead"><b>第 ${q.n} 题</b><span class="src">${src}</span></div>
    <div class="stem">${q.stemHtml}</div>${opts}</div>`;
}

let body = '';
const cn = '一二三四五六';
for (const name of ORDER) {
  const lim = LIMITS[name];
  if (name === '资料分析') {
    body += `<section class="module" data-m="资料分析"><div class="mhead"><h2>四、资料分析（国考2025·行政执法卷 第 111–130 题）</h2>
      <div class="limit">限时 ${lim} 分钟</div><button class="tmr" data-m="资料分析">▶ 开始计时</button><span class="clock" id="clock-资料分析">30:00</span></div>
      <p class="tip">每篇资料后跟 5 道小题；图表为图片。</p>`;
    bzMatIdx.forEach((mi, gi) => {
      const qs = partB.filter(x => x.mat === mi);
      body += `<div class="material"><div class="mtag">资料 ${gi + 1}（对应第 ${qs[0].n}–${qs[qs.length - 1].n} 题）</div>${gkzf.materials.find(m => m.idx === mi).html}</div>`;
      for (const q of qs) body += qCard(q, '国考2025行政执法卷', GKZF_PREFIX);
    });
    body += '</section>';
  } else {
    const qs = partA.filter(q => modOf(q.n) === name);
    const range = `${qs[0].n}–${qs[qs.length - 1].n}`;
    body += `<section class="module" data-m="${name}"><div class="mhead"><h2>${cn[ORDER.indexOf(name)]}、${name}（第 ${range} 题）</h2>
      <div class="limit">限时 ${lim} 分钟</div><button class="tmr" data-m="${name}">▶ 开始计时</button><span class="clock" id="clock-${name}">${String(lim).padStart(2,'0')}:00</span></div>`;
    if (name === '判断推理') body += `<p class="tip">图形推理 ${skippedFigures.length} 题（第 ${skippedFigures.map(q => q.n).join('、')}）因选项缺图跳过，与 05 表口径一致。</p>`;
    for (const q of qs) body += qCard(q, '河南2025统考', HENAN_PREFIX);
    body += '</section>';
  }
}

const skippedNote = JSON.stringify(skippedFigures.map(q => q.n));
const html = `<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="UTF-8"><title>S0 摸底自测卷 · 河南2025行测 + 国考2025资料分析</title>
<script>try{var _t=localStorage.getItem('s0-theme');if(!_t)_t=matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light';if(_t==='dark')document.documentElement.setAttribute('data-theme','dark');}catch(e){}</script>
<style>
:root{--bd:#d8dce3;--acc:#2563eb;--ok:#16a34a;--bg:#fafafa;--fg:#1c1e21;--card:#fff;--soft:#f6f8fa;--hover:#f0f6ff;--sel:#e8f0fe;--rulesbg:#eef2ff;--rulesbd:#c7d2fe;--tipfg:#8a6d1a;--tipbg:#fef9e7;--muted:#999;--muted2:#666;--tag:#444;color-scheme:light}
html[data-theme="dark"]{--bd:#3a3f4b;--acc:#5ea1f7;--ok:#34d399;--bg:#12141a;--fg:#e5e7eb;--card:#1b1e26;--soft:#20242e;--hover:#243044;--sel:#1f3556;--rulesbg:#1c2333;--rulesbd:#31446e;--tipfg:#d9b45c;--tipbg:#2b2412;--muted:#8b92a1;--muted2:#9aa1b0;--tag:#c3c9d4;color-scheme:dark}
*{box-sizing:border-box}body{font:15px/1.75 "Microsoft YaHei",system-ui,sans-serif;margin:0 auto;max-width:900px;padding:18px;background:var(--bg);color:var(--fg)}
h1{font-size:21px}h2{font-size:17px;margin:6px 0}
.rules{background:var(--rulesbg);border:1px solid var(--rulesbd);border-radius:8px;padding:12px 16px;font-size:14px}
.module{background:var(--card);border:1px solid var(--bd);border-radius:10px;padding:14px 18px;margin:18px 0}
.mhead{display:flex;align-items:center;gap:12px;flex-wrap:wrap;border-bottom:2px solid var(--acc);padding-bottom:8px;margin-bottom:10px}
.mhead h2{margin:0;flex:1}.limit{font-size:13px;color:var(--muted2)}
.tmr{border:1px solid var(--acc);background:var(--card);color:var(--acc);border-radius:6px;padding:3px 12px;cursor:pointer}
.tmr.on{background:var(--acc);color:#fff}.clock{font-variant-numeric:tabular-nums;font-weight:bold;min-width:52px}
.tip{font-size:13px;color:var(--tipfg);background:var(--tipbg);border-radius:6px;padding:6px 10px}
.qcard{border-top:1px dashed var(--bd);padding:12px 4px}
.qhead b{color:var(--acc)}.qhead .src{font-size:12px;color:var(--muted);margin-left:8px}
.stem p{margin:6px 0}.stem img.qimg,.material img{max-width:100%;display:block;margin:8px auto;border:1px solid var(--bd);border-radius:4px}
html[data-theme="dark"] .stem img.qimg,html[data-theme="dark"] .material img{filter:brightness(.88)}
table.mdt{border-collapse:collapse;margin:8px auto}
table.mdt th,table.mdt td{border:1px solid var(--bd);padding:4px 14px;text-align:center}
.opt{display:flex;gap:8px;padding:6px 10px;margin:4px 0;border:1px solid var(--bd);border-radius:6px;cursor:pointer;align-items:flex-start}
.opt:hover{background:var(--hover)}.opt.sel{border-color:var(--acc);background:var(--sel)}
.opt .k{font-weight:bold;color:var(--acc)}.opt .c{flex:1}.opt .c p{margin:0}
.material{background:var(--soft);border:1px solid var(--bd);border-radius:8px;padding:10px 14px;margin:14px 0}
.mtag{font-weight:bold;color:var(--tag);margin-bottom:4px}
.panel{background:var(--card);border:1px solid var(--bd);border-radius:10px;padding:14px 18px;margin:18px 0}
.panel input{width:64px;padding:4px 6px;border:1px solid var(--bd);border-radius:6px;margin:2px 10px 2px 4px;background:var(--card);color:var(--fg)}
#out{width:100%;height:130px;font-family:Consolas,monospace;font-size:13px;border:1px solid var(--bd);border-radius:6px;padding:8px;background:var(--card);color:var(--fg)}
.copy{border:1px solid var(--ok);background:var(--card);color:var(--ok);border-radius:6px;padding:5px 14px;cursor:pointer}
.progress{font-size:13px;color:var(--muted2)}
.theme-toggle{position:fixed;top:14px;right:14px;z-index:99;width:42px;height:42px;border-radius:50%;border:1px solid var(--bd);background:var(--card);color:var(--fg);cursor:pointer;font-size:17px;line-height:1}
.theme-toggle:hover{border-color:var(--acc)}
@media print{html[data-theme="dark"]{--bd:#d8dce3;--acc:#2563eb;--ok:#16a34a;--bg:#fafafa;--fg:#1c1e21;--card:#fff;--soft:#f6f8fa;--hover:#f0f6ff;--sel:#e8f0fe;--rulesbg:#eef2ff;--rulesbd:#c7d2fe;--tipfg:#8a6d1a;--tipbg:#fef9e7;--muted:#999;--muted2:#666;--tag:#444}
html[data-theme="dark"] .stem img.qimg,html[data-theme="dark"] .material img{filter:none}
.tmr,.clock,.panel,.tip,.progress,.theme-toggle{display:none}.module{page-break-after:always;border:none}.opt{border:none}.opt.sel{background:none}.opt .k{color:#000}}
</style></head><body>
<button id="themeBtn" class="theme-toggle" title="切换深色/浅色主题" aria-label="切换深色/浅色主题">🌙</button>
<h1>S0 摸底自测卷（河南2025行测 · 国考2025执法卷资料部分）</h1>
<div class="rules">
<b>摸底三规则</b>（05 表 2026-11-27 修订）：<br>
① 做题顺序：言语 → 数量 → 判断 → 资料 → 政论 → 常识，每个模块点「▶ 开始计时」独立计时，超时自己叫停；<br>
② 政治理论/常识只记基线不计弱项，弱项只从言语/数量/判断/资料四个核心模块里选；<br>
③ 模块限时：言语 25min｜数量 15min｜判断 25min｜资料 30min｜政论 10min｜常识 10min。<b>跳过 ≠ 做错，分开记录</b>（图形 7 题已剔除）。<br>
<b>做法</b>：点选项作答（自动保存在本机浏览器），做完每个模块在页底填用时，点「生成答案串」→ 复制 → 发给 AI 判卷（错题自动五步归因写入 06-错题本）。答案不在本卷内。
</div>
<div class="progress" id="prog"></div>
${body}
<div class="panel">
<h2>答案串生成</h2>
<p>各模块实际用时（分钟，没做的模块留空）：</p>
<p>${ORDER.map(m => `${label[m]}<input id="t-${m}" type="number" min="0" max="180">`).join(' ')}</p>
<button class="copy" onclick="gen()">① 生成答案串</button> <button class="copy" onclick="cp()">② 复制</button> <button class="copy" onclick="clr()">清空重做</button>
<p>跳过的题记为 <code>_</code>；把下面的文本整段发给 AI 判卷：</p>
<textarea id="out" readonly></textarea>
</div>
<script>
const KEY='s0-mock-v1';
const S=JSON.parse(localStorage.getItem(KEY)||'{"ans":{},"times":{}}');
document.querySelectorAll('.opt').forEach(el=>el.onclick=()=>{
  const q=el.dataset.q;
  document.querySelectorAll('.opt[data-q="'+q+'"]').forEach(o=>o.classList.remove('sel'));
  if(S.ans[q]===el.dataset.k){delete S.ans[q];}else{S.ans[q]=el.dataset.k;el.classList.add('sel');}
  save();prog();
});
function restore(){document.querySelectorAll('.opt').forEach(el=>{if(S.ans[el.dataset.q]===el.dataset.k)el.classList.add('sel');});
  Object.entries(S.times||{}).forEach(([m,v])=>{const i=document.getElementById('t-'+m);if(i)i.value=v;});prog();}
function save(){localStorage.setItem(KEY,JSON.stringify(S));}
const mods=[...document.querySelectorAll('section.module')].map(s=>s.dataset.m);
const timers={};
document.querySelectorAll('.tmr').forEach(b=>b.onclick=()=>{
  const m=b.dataset.m;const clock=document.getElementById('clock-'+m);
  if(timers[m]&&timers[m].iv){clearInterval(timers[m].iv);b.textContent='▶ 继续';b.classList.remove('on');timers[m].iv=null;return;}
  timers[m]=timers[m]||{t:0};timers[m].t0=Date.now();
  b.textContent='⏸ 暂停';b.classList.add('on');
  const limit={'言语理解与表达':25,'数量关系':15,'判断推理':25,'资料分析':30,'政治理论':10,'常识判断':10}[m]*60;
  timers[m].iv=setInterval(()=>{
    const sec=timers[m].t+Math.floor((Date.now()-timers[m].t0)/1000);
    clock.textContent=String(Math.floor(sec/60)).padStart(2,'0')+':'+String(sec%60).padStart(2,'0');
    clock.style.color=sec>limit?'#dc2626':'';
  },500);
});
function prog(){
  const total=document.querySelectorAll('.qcard').length;
  const done=new Set(Object.keys(S.ans)).size;
  document.getElementById('prog').textContent='已作答 '+done+' / '+total+' 题（自动保存于本机浏览器，刷新不丢失）';
}
mods.forEach(m=>{const i=document.getElementById('t-'+m);if(i)i.onchange=()=>{S.times[m]=i.value;save();};});
function gen(){
  const out=[];let first=true;
  for(const m of mods){
    const qs=[...document.querySelectorAll('section.module[data-m="'+m+'"] .qcard')].map(c=>+c.dataset.n);
    if(!qs.length)continue;
    const parts=qs.map(n=>n+(S.ans[n]||'_'));
    const t=(document.getElementById('t-'+m)||{}).value||'?';
    out.push((first?'':'\\n')+m+' '+t+'min：'+parts.join(' '));first=false;
  }
  out.push('\\n（图形推理'+${skippedFigures.length}+'题缺图跳过：'+${skippedNote}+'）');
  document.getElementById('out').value=out.join('\\n');
}
function cp(){const o=document.getElementById('out');o.select();try{navigator.clipboard.writeText(o.value);}catch(e){document.execCommand('copy');}}
function clr(){if(confirm('清空全部作答记录？')){localStorage.removeItem(KEY);location.reload();}}
function applyTheme(t){document.documentElement.setAttribute('data-theme',t);document.getElementById('themeBtn').textContent=t==='dark'?'☀️':'🌙';try{localStorage.setItem('s0-theme',t);}catch(e){}}
document.getElementById('themeBtn').onclick=()=>applyTheme(document.documentElement.getAttribute('data-theme')==='dark'?'light':'dark');
applyTheme(document.documentElement.getAttribute('data-theme')||'light');
restore();
</script></body></html>`;

fs.writeFileSync(OUT, html);
const leak = html.match(/参考答案|<\/details>/);
console.log('Part A 题数:', partA.length, '(言语30/数量15/判断' + partA.filter(q => modOf(q.n) === '判断推理').length + '/政论15/常识15)');
console.log('跳过图形题:', skippedFigures.map(q => q.n).join(','));
console.log('Part B 题数:', partB.length, '| 材料分配:', bzMatIdx.map(mi => {
  const qs = partB.filter(x => x.mat === mi);
  return '材料' + mi + '→' + qs[0].n + '-' + qs[qs.length - 1].n;
}).join(', '));
console.log('材料首句抽查:', bzMatIdx.map(mi => '材料' + mi + ': ' + gkzf.materials.find(m => m.idx === mi).html.replace(/<[^>]+>/g, '').slice(0, 24) + '…').join(' | '));
console.log('答案解析: 河南卷', Object.keys(key.河南卷).length, '/120 题，国考资料', Object.keys(key.国考资料).length, '/20 题 →', KEY);
console.log('答案泄漏检查:', leak ? '!!! 发现: ' + JSON.stringify(leak[0]) : 'OK');
console.log('输出:', OUT, Math.round(fs.statSync(OUT).size / 1024) + 'KB');
