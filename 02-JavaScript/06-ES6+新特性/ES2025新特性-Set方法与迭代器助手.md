# ES2025 新特性：Set 方法七件套与迭代器助手

> 复核于 2026-11-05 | 来源：[TC39 finished-proposals](https://github.com/tc39/proposals/blob/main/finished-proposals.md)、[ECMAScript 2025 定稿报道](https://socket.dev/blog/ecmascript-2025-finalized)
>
> 定位：ES2025（2025 年 6 月定稿，第 16 版）是"日常工具箱"含金量最高的一版——集合运算和迭代器管道几乎每个业务项目都用得上。全文示例均可直接跑（Node 22+ / 现代浏览器）。

## 一、Set 方法七件套（本次最实用）

过去做集合运算要么手写循环，要么展开成数组再 filter——O(n×m) 且语义不直观。ES2025 一次性补齐 7 个数学语义方法，全部返回**新 Set**（除判断类），不修改原集合：

| 方法 | 数学含义 | 返回 |
| --- | --- | --- |
| `a.union(b)` | 并集 A∪B | 新 Set |
| `a.intersection(b)` | 交集 A∩B | 新 Set |
| `a.difference(b)` | 差集 A−B（a 有 b 无） | 新 Set |
| `a.symmetricDifference(b)` | 对称差（仅一方有） | 新 Set |
| `a.isSubsetOf(b)` | a ⊆ b？ | boolean |
| `a.isSupersetOf(b)` | a ⊇ b？ | boolean |
| `a.isDisjointFrom(b)` | a∩b 为空？ | boolean |

```js
const fe = new Set(["React", "Vue", "Node"]);      // 前端技能
const job = new Set(["React", "Node", "Rust"]);    // 岗位要求

// 缺口分析：岗位要求里我还没有的 —— 过去要 [...job].filter(x => !fe.has(x))
job.difference(fe);          // Set(1) {"Rust"}

// 能力重合度：我和岗位都会的 —— 过去要 filter + includes 双层循环
fe.intersection(job);        // Set(2) {"React", "Node"}

// 并集去重合并：过去 new Set([...fe, ...job]) 还行，但语义没有 union 直白
fe.union(job);               // Set(4) {"React", "Vue", "Node", "Rust"}

// 一行实现"权限点校验"：所需权限 ⊆ 用户权限
const granted = new Set(["read", "write"]);
const required = new Set(["read"]);
granted.isSupersetOf(required); // true，放行
```

> [!NOTE]
> 参数比 Set 更宽松：这 7 个方法接受任何"类 Set 结构"（有 `has`/`keys`/`size` 的对象即可，规范叫 set-like），所以可以无缝对接 DOM 的 `NodeList` 场景——先 `new Set(nodes)` 一下再运算即可。方法内部按较小集合遍历、较大集合查询，性能优于手写双循环。

## 二、Iterator Helpers（迭代器助手）

给 `Iterator` 原型补齐了 `map`/`filter`/`take`/`drop`/`flatMap`/`reduce`/`toArray`/`some`/`every`/`find` 等方法。与数组同名的链式 API，关键区别是**惰性求值**：

```js
// 数组版：每一步都立刻生成新数组——1 万条数据，map + filter 会产生两个中间数组
const arrResult = bigList.map(x => x.score).filter(s => s > 80);

// 迭代器版：先 .values() 拿迭代器，管道只在最终消费时逐个执行
const top10 = bigList.values()
  .map(x => x.score)      // 不执行
  .filter(s => s > 80)    // 不执行
  .take(10)               // 只取前 10 个，第 11 条之后的数据根本不会被 map/filter 碰到
  .toArray();             // 到这里才真正驱动整条管道
```

适用判断：**数据量大 + 中途会提前终止（take/some/find）**时收益最大；小数组用数组方法即可，别为了炫技多写一个 `.values()`。

```js
// 无限序列也能安全消费——数组方法永远做不到这一点
function* fib() {
  let [a, b] = [0, 1];
  while (true) { yield a; [a, b] = [b, a + b]; }
}
fib().take(8).toArray();     // [0,1,1,2,3,5,8,13]，不会死循环
```

## 三、`Promise.try()` — 统一同步/异步入口

```js
// 痛点：函数可能同步抛错，也可能返回 Promise。
// 过去两种死法：
//   new Promise(() => fn())          — 同步异常会被捕获，但写法别扭
//   Promise.resolve().then(() => fn()) — 多一层 then 语义
// ES2025 给了标准入口：
Promise.try(() => parseConfig(raw))   // 同步抛错 → rejected promise
  .then(validate)
  .catch(handle);
```

与 `Promise.withResolvers()`（ES2024，见 [Promise.try与withResolvers](../05-异步编程/Promise.try与withResolvers.md)）配套，错误处理入口终于齐了。

## 四、Import Attributes 与 JSON 模块

```js
// 显式声明导入的模块类型，浏览器/打包器按属性决定解析方式
// 注意语法是 with（早期草稿曾是 assert，已废弃——面试别答错）
import config from "./config.json" with { type: "json" };
import legacy from "./widget.js"   with { type: "javascript" };
```

意义：JSON 模块成为标准能力（Vite/Node 双端行为一致）；`type` 属性同时是安全声明——防止把不可信响应当 JS 执行。配套的动态形式：

```js
const data = await import("./data.json", { with: { type: "json" } });
```

## 五、RegExp 两个增强

```js
// 1. RegExp.escape：用户输入安全转义为字面量（过去要手写 /[-[\]{}()*+?.,\\^$|#\s]/g）
const kw = "C++ (2026)?";
new RegExp(RegExp.escape(kw)); // 精确匹配字面 "C++ (2026)?"，不再是正则元字符

// 2. 重复命名捕获组：多个分支可共用同一组名，后续处理只认一个名字
const re = /(?<year>\d{4})-(?<month>\d{2})|(?<month>\d{2})\/(?<year>\d{4})/;
"2026-11".match(re).groups.year;  // "2026"
"11/2026".match(re).groups.year;  // "2026"，两种格式取同一个字段
```

## 六、版本记忆表（ES2024 → ES2026 串成线）

| 版次 | 定稿 | 记忆锚点 |
| --- | --- | --- |
| ES2024 | 2024-06 | `Object.groupBy` / `Map.groupBy`、`Promise.withResolvers`、`Array.fromAsync`* |
| ES2025 | 2025-06 | **Set 七件套、Iterator Helpers**、`Promise.try`、Import Attributes、`RegExp.escape` |
| ES2026 | 2026 年中 | `Error.isError`、`Math.sumPrecise`、`Uint8Array` base64/hex、`Map.getOrInsert`、`Iterator.concat` |
| ES2027（进行中） | — | **Temporal、`using`**（Stage 4，引擎已可用） |

\* `Array.fromAsync` 实际定稿于 ES2026（常见误记为 ES2024，本库技术雷达曾误记，已修正）。

## 相关笔记

- [ES2026新特性与API指南](./ES2026新特性与API指南.md) — 下一版逐项展开
- [Promise.try与withResolvers](../05-异步编程/Promise.try与withResolvers.md) — 异步入口两件套深挖
- [迭代器与生成器](./迭代器与生成器.md) — Iterator Helpers 的协议基础
