const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const css = fs.readFileSync(path.join(__dirname, "app.css"), "utf8");

test("body base font size is readable", () => {
  const match = css.match(/body\s*\{[^}]*font-size:\s*(\d+(?:\.\d+)?)px/);
  assert.ok(match, "body should declare a px font-size");
  assert.ok(Number(match[1]) >= 15, `body font-size ${match[1]}px is below 15px`);
});

test("no text is smaller than 13px", () => {
  const sizes = [...css.matchAll(/font-size:\s*(\d+(?:\.\d+)?)px/g)].map((m) => Number(m[1]));
  assert.ok(sizes.length > 0, "no font-size declarations found");
  const tooSmall = sizes.filter((n) => n < 13);
  assert.deepEqual(tooSmall, [], `font sizes below 13px: ${tooSmall.join(", ")}`);
});
