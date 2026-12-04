// 整理仓库后批量修正笔记里的 file:/// 路径引用（固定字符串替换，仅根目录 md）
import fs from 'node:fs';
import path from 'node:path';

const ROOT = 'F:/【考公】';
const moves = [
  ['F:/【考公】/2027国考笔试系统班', 'F:/【考公】/11-资源_课程与题册/2027国考笔试系统班'],
  ['F:/【考公】/2026国考980系统班', 'F:/【考公】/11-资源_课程与题册/2026国考980系统班'],
  ['F:/【考公】/2026 河南省考', 'F:/【考公】/11-资源_课程与题册/2026河南省考-超大杯'],
  ['F:/【考公】/2024公考粉笔行测申论5000题（题本 答案）', 'F:/【考公】/11-资源_课程与题册/2024公考粉笔行测申论5000题（题本 答案）'],
];

for (const f of fs.readdirSync(ROOT).filter(f => f.endsWith('.md'))) {
  const p = path.join(ROOT, f);
  let text = fs.readFileSync(p, 'utf8');
  const before = text;
  for (const [oldS, newS] of moves) text = text.split(oldS).join(newS);
  if (text !== before) { fs.writeFileSync(p, text); console.log('已修正:', f, '（替换', moves.reduce((n, [o]) => n + (before.split(o).length - 1), 0), '处）'); }
}

// 验证：抽取所有 file:///F:/【考公】/ 链接，检查目标是否存在
let dead = 0, total = 0;
for (const f of fs.readdirSync(ROOT).filter(f => f.endsWith('.md'))) {
  const text = fs.readFileSync(path.join(ROOT, f), 'utf8');
  for (const m of text.matchAll(/file:\/\/\/F:\/【考公】\/[^)\n]+/g)) {
    total++;
    const target = decodeURIComponent(m[0].replace('file:///', ''));
    if (!fs.existsSync(target)) { dead++; console.log('死链:', f, '→', target.slice(30)); }
  }
}
console.log(`链接体检: 共 ${total} 个 file:/// 链接，死链 ${dead} 个`);
