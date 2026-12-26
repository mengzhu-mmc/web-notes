const test = require("node:test");
const assert = require("node:assert/strict");

function boot(hash) {
  const elements = {};
  global.location = { hash };
  global.localStorage = { getItem: () => null, setItem: () => {} };
  global.document = {
    documentElement: { setAttribute: () => {}, getAttribute: () => null },
    addEventListener: () => {},
    getElementById: (id) => (elements[id] ||= {
      textContent: "",
      innerHTML: "",
      hidden: false,
      value: "",
      classList: { toggle: () => {} },
      addEventListener: () => {},
    }),
  };
  global.window = global;
  delete require.cache[require.resolve("./data.js")];
  delete require.cache[require.resolve("./app.js")];
  require("./data.js");
  require("./app.js");
  return elements;
}

test("practice view renders a well-formed embedded frame", () => {
  const elements = boot("#practice");
  assert.match(elements.view.innerHTML, /<iframe[^>]+title="10 S0 摸底自测卷"><\/iframe>/);
});

test("practice view lists the topic directory and excludes 09", () => {
  const elements = boot("#practice");
  const html = elements.view.innerHTML;
  assert.match(html, /题型目录/);
  assert.match(html, /data-topic="资料分析 · 文字资料"/);
  assert.doesNotMatch(html, /data-practice="09"/);
});

test("score view renders target lines for modules with targets", () => {
  const elements = boot("#score");
  const html = elements.view.innerHTML;
  assert.match(html, /成绩与薄弱/);
  assert.match(html, /score-target/);
  assert.match(html, /资料分析/);
});

test("mistakes view shows spaced repetition actions", () => {
  const elements = boot("#mistakes");
  assert.match(elements.view.innerHTML, /今日待复习/);
  const list = elements.mistakeList.innerHTML;
  assert.match(list, /data-result="again"/);
  assert.match(list, /data-result="passed"/);
  assert.match(list, /今天该复习|到期/);
});

test("home view leads with the current action entry", () => {
  const elements = boot("#home");
  const html = elements.view.innerHTML;
  assert.match(html, /class="hero-entry/);
  assert.match(html, /先测 20 题/);
  assert.match(html, /data-goto="practice:10#q111"/);
  assert.match(html, /data-goto="score"/);
  assert.doesNotMatch(html, /105 题网页卷/);
  const heroAt = html.indexOf("hero-entry");
  const metricAt = html.indexOf("metric-grid");
  assert.ok(heroAt > -1 && heroAt < metricAt, "current action entry must appear above metrics");
});

test("home view shows actionable metrics and stale note", () => {
  const elements = boot("#home");
  const html = elements.view.innerHTML;
  assert.match(html, /今日待复习/);
  assert.match(html, /本周学习/);
  assert.match(html, /id="staleNote"/);
  assert.match(html, /data-timer="1\.5"/);
});
