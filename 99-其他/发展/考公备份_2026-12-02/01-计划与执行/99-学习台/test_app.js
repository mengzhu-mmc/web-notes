const test = require("node:test");
const assert = require("node:assert/strict");
const {
  stripHtml,
  searchDocs,
  errorStats,
  filterMistakes,
  mergeState,
  mistakeKeyOf,
  applyReview,
  REVIEW_INTERVALS,
  addDays,
  todayKey,
  dueMistakes,
  diagnoseCauses,
  moduleRate,
  mergeQuizRows,
  QUIZ_TARGETS,
  MODULE_ALIASES,
  parseDuration,
  formatDuration,
  addDuration,
  weekStart,
  buildSyncPayload,
  renderSyncMarkdown,
  APPLY_INSTRUCTIONS,
  themeOf,
  nextTheme,
  heroEntrySpec,
} = require("./app.js");

const mistakes = [
  { module: "言语·逻辑填空", question: "稳住经济基本盘", answer: "D", cause_code: "M" },
  { module: "言语·逻辑填空", question: "学以致思", answer: "C", cause_code: "K" },
  { module: "言语·片段阅读", question: "金融协同", answer: "D", cause_code: "M" },
  { module: "数量·概率", question: "33 人", answer: "D", cause_code: "M" },
  { module: "数量·概率", question: "插空法", answer: "C", cause_code: "K" },
];

test("stripHtml removes tags and collapses whitespace", () => {
  assert.equal(stripHtml("<p>概率 <strong>专项</strong>\n  练习</p>"), "概率 专项 练习");
});

test("searchDocs matches titles and rendered content", () => {
  const docs = [
    { id: "05", title: "05 学习进度打卡", content: "<p>S1 资料分析</p>" },
    { id: "06", title: "06 错题本", content: "<p>插空法公式</p>" },
  ];
  assert.deepEqual(searchDocs(docs, "插空法").map((d) => d.id), ["06"]);
  assert.deepEqual(searchDocs(docs, "S1").map((d) => d.id), ["05"]);
  assert.deepEqual(searchDocs(docs, "").map((d) => d.id), []);
});

test("errorStats counts every K/M/C/T/R code", () => {
  assert.deepEqual(errorStats(mistakes), {
    total: 5,
    byCode: { K: 2, M: 3, C: 0, T: 0, R: 0 },
  });
});

test("filterMistakes supports cause code and query", () => {
  assert.equal(filterMistakes(mistakes, { code: "K" }).length, 2);
  assert.equal(filterMistakes(mistakes, { query: "插空法" }).length, 1);
  assert.equal(
    filterMistakes(mistakes, { code: "M", query: "稳住" })[0].module,
    "言语·逻辑填空"
  );
});

test("mergeState preserves existing marks and rejects invalid input", () => {
  const merged = mergeState({ reviewed: ["a"] }, { reviewed: ["b"], note: "ok" });
  assert.deepEqual(merged.reviewed.sort(), ["a", "b"]);
  assert.equal(mergeState({}, "bad").note, undefined);
});

test("mistakeKeyOf is stable for module+question", () => {
  assert.equal(
    mistakeKeyOf({ module: "a", question: "b" }),
    mistakeKeyOf({ module: "a", question: "b" })
  );
  assert.notEqual(
    mistakeKeyOf({ module: "a", question: "b" }),
    mistakeKeyOf({ module: "a", question: "c" })
  );
});

test("applyReview first mark schedules learning for today", () => {
  const key = mistakeKeyOf(mistakes[0]);
  const state = applyReview({ byKey: {}, reviewed: [] }, key, "again", "2026-12-26");
  assert.equal(state.byKey[key].status, "learning");
  assert.equal(state.byKey[key].due, "2026-12-26");
  assert.equal(state.byKey[key].reps, 0);
});

test("applyReview learning step is 1 day and increments reps", () => {
  const key = mistakeKeyOf(mistakes[0]);
  const first = applyReview({ byKey: {}, reviewed: [] }, key, "again", "2026-12-26");
  const second = applyReview(first, key, "again", "2026-12-26");
  assert.equal(second.byKey[key].due, addDays("2026-12-26", REVIEW_INTERVALS.learning));
  assert.equal(second.byKey[key].reps, 1);
});

test("applyReview pass moves to review interval, fail resets to learning", () => {
  const key = mistakeKeyOf(mistakes[0]);
  const base = applyReview({ byKey: {}, reviewed: [] }, key, "again", "2026-12-26");
  const passed = applyReview(base, key, "passed", "2026-12-26");
  assert.equal(passed.byKey[key].status, "review");
  assert.equal(passed.byKey[key].due, addDays("2026-12-26", REVIEW_INTERVALS.review[0]));
  const failed = applyReview(passed, key, "fail", "2026-12-26");
  assert.equal(failed.byKey[key].status, "learning");
  assert.equal(failed.byKey[key].due, addDays("2026-12-26", REVIEW_INTERVALS.learning));
});

test("applyReview consecutive passes climb the review ladder", () => {
  const key = mistakeKeyOf(mistakes[0]);
  let state = applyReview({ byKey: {}, reviewed: [] }, key, "again", "2026-12-26");
  state = applyReview(state, key, "passed", "2026-12-26");
  const step1 = state.byKey[key].due;
  state = applyReview(state, key, "passed", "2026-12-26");
  const step2 = state.byKey[key].due;
  assert.equal(step1, addDays("2026-12-26", REVIEW_INTERVALS.review[0]));
  assert.equal(step2, addDays("2026-12-26", REVIEW_INTERVALS.review[1]));
});

test("applyReview drops legacy reviewed flag when scheduling the same key", () => {
  const key = mistakeKeyOf(mistakes[0]);
  const state = applyReview({ byKey: {}, reviewed: [key, "m:other"] }, key, "again", "2026-12-26");
  assert.deepEqual(state.reviewed, ["m:other"]);
});

test("addDays crosses month and year boundaries", () => {
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  assert.equal(addDays("2027-01-31", 1), "2027-02-01");
  assert.equal(addDays("2026-03-01", -1), "2026-02-28");
});

test("todayKey uses local date, not UTC", () => {
  const real = Date;
  const fixed = new Date(2026, 11, 26, 0, 5).getTime();
  global.Date = class extends real {
    constructor(...args) { super(...(args.length ? args : [fixed])); }
    static now() { return fixed; }
  };
  try {
    assert.equal(todayKey(), "2026-12-26");
  } finally {
    global.Date = real;
  }
});

test("dueMistakes includes due, unscheduled and legacy-reviewed items only", () => {
  const a = { module: "m", question: "a" };
  const b = { module: "m", question: "b" };
  const c = { module: "m", question: "c" };
  const d = { module: "m", question: "d" };
  const state = {
    reviewed: [mistakeKeyOf(d)],
    byKey: {
      [mistakeKeyOf(a)]: { status: "review", due: "2026-12-25", reps: 2, last: "2026-12-22" },
      [mistakeKeyOf(b)]: { status: "review", due: "2026-12-27", reps: 2, last: "2026-12-24" },
      [mistakeKeyOf(c)]: { status: "learning", due: "2026-12-26", reps: 0, last: "" },
    },
  };
  const due = dueMistakes([a, b, c, d], state, "2026-12-26");
  assert.deepEqual(due.map((item) => item.question), ["a", "c", "d"]);
});

test("dueMistakes tolerates a state without review data", () => {
  assert.equal(dueMistakes([{ module: "m", question: "a" }], {}, "2026-12-26").length, 1);
});

test("diagnoseCauses maps the dominant cause to an action", () => {
  assert.match(diagnoseCauses({ K: 2, M: 3, C: 0, T: 0, R: 0 }), /方法/);
  assert.match(diagnoseCauses({ K: 3, M: 0, C: 0, T: 0, R: 0 }), /知识点/);
  assert.match(diagnoseCauses({ K: 0, M: 0, C: 4, T: 0, R: 0 }), /粗心/);
  assert.match(diagnoseCauses({ K: 0, M: 0, C: 0, T: 4, R: 0 }), /限时/);
  assert.match(diagnoseCauses({ K: 0, M: 0, C: 0, T: 0, R: 4 }), /审题/);
  assert.match(diagnoseCauses({ K: 0, M: 0, C: 0, T: 0, R: 0 }), /暂无/);
});

test("moduleRate normalizes module names and parses rates", () => {
  const rows = [
    { module: "言语理解", total: "30", correct: "25", rate: "83.3%" },
    { module: "数量关系", total: "15", correct: "3", rate: "20%" },
    { module: "判断推理", total: "23", correct: "", rate: "%", time: "min" },
    { module: "**合计（核心四模块）**", total: "88", correct: "", rate: "%" },
  ];
  const result = moduleRate(rows);
  assert.equal(result.length, 3);
  assert.equal(result[0].key, "yuayan");
  assert.equal(result[0].rate, 83.3);
  assert.equal(result[1].rate, 20);
  assert.equal(result[2].rate, null);
  assert.deepEqual(
    Object.keys(QUIZ_TARGETS).sort(),
    ["changshi", "panduan", "shuju", "shuliang", "yuayan", "zhengzhi"]
  );
});

test("parseDuration accepts minutes or h/m text and rejects junk", () => {
  assert.equal(parseDuration("45"), 45);
  assert.equal(parseDuration("1h30"), 90);
  assert.equal(parseDuration("90m"), 90);
  assert.equal(parseDuration("abc"), null);
  assert.equal(parseDuration(""), null);
});

test("formatDuration and addDuration", () => {
  assert.equal(formatDuration(45), "45 分钟");
  assert.equal(formatDuration(90), "1 小时 30 分");
  assert.equal(formatDuration(60), "1 小时");
  assert.equal(formatDuration(0), "0 分钟");
  assert.equal(addDuration("1h30", "45"), "135");
  assert.equal(addDuration("", "30"), "30");
});

test("weekStart returns Monday of the current week", () => {
  assert.equal(weekStart("2026-12-26"), "2026-12-21");
  assert.equal(weekStart("2026-12-21"), "2026-12-21");
  assert.equal(weekStart("2026-12-27"), "2026-12-21");
  assert.equal(weekStart("2027-01-01"), "2026-12-28");
});

test("buildSyncPayload only includes entries not yet synced", () => {
  const state = {
    logs: [
      { id: "log-1", date: "2026-12-26", topic: "S1 资料分析", content: "先测 20 题", duration: "30", synced: false },
      { id: "log-2", date: "2026-12-25", topic: "S4 数量", content: "已同步过的记录", duration: "20", synced: true },
    ],
    quiz: [
      { id: "quiz-1", date: "2026-12-26", module: "资料分析", total: 20, correct: 16, rate: 80, duration: "25", synced: false },
      { id: "quiz-2", date: "2026-12-25", module: "判断推理", total: 23, correct: 17, rate: 73.9, duration: "25", synced: true },
    ],
    sync: { lastExportAt: "2026-12-25 10:00" },
  };
  const payload = buildSyncPayload(state);
  assert.deepEqual(payload.logs.map((l) => l.id), ["log-1"]);
  assert.deepEqual(payload.quiz.map((q) => q.id), ["quiz-1"]);
  assert.equal(payload.lastExportAt, "2026-12-25 10:00");
});

test("mergeQuizRows lets local quiz entries override the 06 baseline", () => {
  const baseline = [
    { module: "言语理解", total: "30", correct: "25", rate: "83.3%", time: "20min" },
    { module: "资料分析（国考卷）", total: "20", correct: "", rate: "%", time: "min" },
  ];
  const local = [
    { id: "quiz-1", date: "2026-12-26", module: "资料分析", total: 20, correct: 16, rate: 80, duration: "25" },
    { id: "quiz-2", date: "2026-12-27", module: "资料分析", total: 20, correct: 18, rate: 90, duration: "24" },
  ];
  const rows = moduleRate(mergeQuizRows(baseline, local));
  assert.equal(rows.length, 2);
  const shuju = rows.find((r) => r.key === "shuju");
  assert.equal(shuju.rate, 90);
  assert.equal(shuju.correct, 18);
  assert.equal(shuju.total, 20);
  assert.equal(rows.find((r) => r.key === "yuayan").rate, 83.3);
});

test("renderSyncMarkdown produces 06-style log rows", () => {
  const md = renderSyncMarkdown({
    logs: [
      { id: "log-1", date: "2026-12-26", topic: "S1 资料分析", content: "先测 20 题 | 正确 12", duration: "30" },
    ],
    quiz: [],
  });
  assert.match(md, /## 学习台同步/);
  assert.match(md, /2026-12-26/);
  assert.match(md, /S1 资料分析/);
  assert.doesNotMatch(md, /\| 2026-12-26 \| S1 资料分析 \| 先测 20 题 \| 正确 12 \|/, "pipes inside cells must be escaped");
  assert.match(md, /30/);
});

test("renderSyncMarkdown includes quiz table when present", () => {
  const md = renderSyncMarkdown({
    logs: [],
    quiz: [
      { date: "2026-12-26", module: "资料分析", total: 20, correct: 16, rate: 80, duration: "25" },
    ],
  });
  assert.match(md, /资料分析/);
  assert.match(md, /80%/);
});

test("APPLY_INSTRUCTIONS explain where to paste", () => {
  assert.match(APPLY_INSTRUCTIONS, /06/);
  assert.match(APPLY_INSTRUCTIONS, /build\.py/);
});

test("themeOf reads system default and saved override", () => {
  assert.equal(themeOf(undefined, "dark"), "dark");
  assert.equal(themeOf("light", "dark"), "light");
  assert.equal(themeOf("bogus", "light"), "light");
});

test("nextTheme cycles light, dark and auto", () => {
  assert.equal(nextTheme("auto"), "light");
  assert.equal(nextTheme("light"), "dark");
  assert.equal(nextTheme("dark"), "auto");
});

test("heroEntrySpec follows S1 current action and anchors to section 4", () => {
  const doc = '<section class="module" data-m="言语理解与表达"><div class="qcard" id="q1"></div></section>' +
    '<section class="module" data-m="资料分析"><div class="qcard" id="q111"></div></section>';
  const spec = heroEntrySpec({
    action: "S1 资料分析 · 先测 20 题（S0 自测卷「四、资料分析」，限时 30min）",
  }, doc);
  assert.equal(spec.isPriority, true);
  assert.match(spec.buttonText, /20 题/);
  assert.match(spec.hint, /30min/);
  assert.doesNotMatch(spec.hint, /105 题/);
  assert.equal(spec.target, "practice:10#q111");
});

test("heroEntrySpec degrades safely when action has no structured target", () => {
  const spec = heroEntrySpec({ action: "按 05 原文推进" }, "");
  assert.equal(spec.isPriority, false);
  assert.equal(spec.target, "practice:10");
  assert.match(spec.hint, /当前主线/);
});
