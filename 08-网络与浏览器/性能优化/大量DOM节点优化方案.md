# 减少 DOM 数量及大量 DOM 时的优化

## 一、减少DOM数量的方法

1. 可以使用伪元素实现的内容尽量不使用DOM实现
2. 使用 CSS 实现的效果（分隔线、图标、装饰性内容）不要用额外 DOM 节点
3. 列表/表格中，通过 `display: none` 隐藏的元素仍然存在 DOM 中占用内存，高频隐藏/显示场景考虑用 `v-if`（Vue）或条件渲染而非 `v-show`

---

## 二、大量DOM时的优化

### 1. 缓存DOM对象

不管在什么场景下，操作 DOM 一般首先会去访问 DOM，尤其是像循环遍历这种事件复杂度可能会比较高的操作。那么可以在循环之前就将主节点、不必循环的 DOM 节点先获取到，在循环里直接引用，而不必每次重新查询。

```js
let root = document.querySelector(".list");
let childList = root.children;
for (let i = 0; i < childList.length; i++) {
  // 直接引用缓存的 DOM，不重复查询
}
```

### 2. DocumentFragment — 批量操作 DOM

`document.createDocumentFragment()` 创建一个**虚拟文档片段节点**，它不是真实 DOM 树的一部分。向 Fragment 中添加/修改节点不会触发重排重绘；最后一次性将 Fragment 插入 DOM，只触发一次重排。

```javascript
// ❌ 低效：每次 appendChild 都触发一次重排
for (let i = 0; i < 1000; i++) {
  const li = document.createElement("li");
  li.textContent = `Item ${i}`;
  document.querySelector("ul").appendChild(li); // 触发 1000 次重排
}

// ✅ 高效：先批量操作 Fragment，最后一次性插入
const fragment = document.createDocumentFragment();
for (let i = 0; i < 1000; i++) {
  const li = document.createElement("li");
  li.textContent = `Item ${i}`;
  fragment.appendChild(li); // 不触发重排
}
document.querySelector("ul").appendChild(fragment); // 只触发 1 次重排
```

**`innerHTML` 批量设置也是同类思路**：

```js
// 比循环 appendChild 性能更好（字符串拼接后一次赋值）
// ⚠️ 模板串里插值的内容必须先转义——d.name 来自用户输入时，
// 直接拼 HTML 是 XSS 注入口（<img onerror=...> 之类会真的执行）
const esc = (s) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const items = data.map((d) => `<li>${esc(d.name)}</li>`).join("");
document.querySelector("ul").innerHTML = items;
// 内容是纯文本时，先 createElement + textContent 再进 Fragment 则天然免疫
```

### 3. 虚拟 DOM（Virtual DOM）

JS 模拟 DOM 树的技术（React/Vue 核心机制）：

- Virtual DOM 是纯 JS 对象（Plain Object），操作成本极低
- DOM 变化时，先对 Virtual DOM 进行操作
- 通过 **DOM Diff 算法**比对新旧 Virtual DOM，计算出最小变更集
- 最终**批量**修改真实 DOM，避免频繁重排重绘

---

## 三、虚拟列表（Virtual List）—— 万行数据的终极解法

### 原理

渲染长列表时，只渲染**可视区域内的 DOM 节点**，其余节点不插入 DOM，通过滚动偏移量动态替换渲染内容。

```
┌─────────────────────────────┐  ← 容器（固定高度 + overflow: scroll）
│  [占位：撑开总高度]            │
│  ┌───────────────────────┐  │
│  │   Item 105（可视区）   │  │  ← 只有这几个 DOM 节点
│  │   Item 106（可视区）   │  │
│  │   Item 107（可视区）   │  │
│  └───────────────────────┘  │
│  [占位：剩余空间]              │
└─────────────────────────────┘
```

### 手写简单虚拟列表

```html
<div class="virtual-list-container" id="container">
  <div class="virtual-list-phantom" id="phantom"></div>
  <!-- 撑开高度 -->
  <div class="virtual-list-content" id="content"></div>
  <!-- 实际渲染区 -->
</div>
```

```css
.virtual-list-container {
  height: 500px;
  overflow-y: scroll;
  position: relative;
}
.virtual-list-phantom {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  /* 总高度由 JS 设置 */
}
.virtual-list-content {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  /* translateY 由 JS 设置 */
}
```

```js
const ITEM_HEIGHT = 50; // 每项固定高度
const BUFFER = 3; // 上下各多渲染 3 条（防闪烁）

const container = document.getElementById("container");
const phantom = document.getElementById("phantom");
const content = document.getElementById("content");

const data = Array.from({ length: 10000 }, (_, i) => ({
  id: i,
  text: `Item ${i}`,
}));

// 撑开滚动高度
phantom.style.height = data.length * ITEM_HEIGHT + "px";

function render(scrollTop) {
  const containerHeight = container.clientHeight;
  const startIndex = Math.max(0, Math.floor(scrollTop / ITEM_HEIGHT) - BUFFER);
  const endIndex = Math.min(
    data.length,
    Math.ceil((scrollTop + containerHeight) / ITEM_HEIGHT) + BUFFER,
  );

  const offset = startIndex * ITEM_HEIGHT;
  content.style.transform = `translateY(${offset}px)`;

  content.innerHTML = data
    .slice(startIndex, endIndex)
    .map((item) => `<div style="height:${ITEM_HEIGHT}px">${item.text}</div>`)
    .join("");
}

render(0);
container.addEventListener("scroll", () => render(container.scrollTop));
```

**生产环境推荐库**：

- React：`react-window`、`react-virtual`（TanStack Virtual）
- Vue：`vue-virtual-scroller`
- 原生：`@tanstack/virtual-core`

**动态高度**：上面手写版假设每项固定 50px；真实数据里行高往往不定（文本换行）。做法是渲染后**测量**实际高度回填缓存、用估算值兜底（TanStack Virtual 的 dynamic/estimateSize 模式），滚动条会随测量结果微调——这是手写方案与成熟库差距最大的地方。

---

## 三点五、`content-visibility: auto` —— 零 JS 的屏外渲染跳过

虚拟列表解决"DOM 太多"，但更常见的情况是 **DOM 数量还行、只是屏外的部分在白白消耗渲染**（长文章、评论区、信息流）。CSS 给了一个声明式答案：

```css
.comment {
  /* 浏览器跳过不在视口内的条目的渲染工作（布局/绘制），
     滚近时才真正渲染——相当于浏览器原生的"按需渲染" */
  content-visibility: auto;
  /* 配套：预设一个占位尺寸，让滚动条高度稳定。
     值格式 = height width（height 值在前），此处 0 500px 表示高度估 500px */
  contain-intrinsic-size: 0 500px;
}
```

- **原理**：`content-visibility: auto` 隐式给元素上了 `contain: layout style paint`（containment，把元素的内部布局/绘制与页面其余部分隔离）——屏外元素直接跳过渲染，滚入视口才"点亮"；`contain-intrinsic-size` 用估算高度撑住滚动条，避免渲染前后高度跳变
- **与虚拟列表的分工**：DOM 仍全部存在（内存不省），省的是**渲染工作量**——适合内容流页面（几百到几千条）；上万行的表格/聊天记录仍要虚拟列表（连 DOM 都不建）
- **与 `display: none` 的区别**：`display: none` 不渲染也不参与布局且拿不到内容（图片不加载、无障碍树消失）；`content-visibility: auto` 的内容**对无障碍和查找是可见的**，只是跳过渲染成本
- 成本提示：滚入瞬间才渲染会产生短暂的首帧开销（配合预估尺寸缓解）；Chrome/Edge/Firefox/Safari 118+ 已支持（最新覆盖以 caniuse 为准）

---

## 四、requestAnimationFrame 节流 DOM 操作

对于高频触发的事件（scroll、resize、mousemove），使用 `requestAnimationFrame`（rAF）节流，将 DOM 操作对齐到浏览器每帧绘制时机，避免一帧内多次重排。

```js
// ❌ 不好：scroll 每秒可能触发 100+ 次
window.addEventListener("scroll", () => {
  updateDOMBasedOnScroll(); // 可能一帧触发多次，浪费算力
});

// ✅ 好：rAF 节流，每帧最多执行一次
let ticking = false;
window.addEventListener("scroll", () => {
  if (!ticking) {
    requestAnimationFrame(() => {
      updateDOMBasedOnScroll();
      ticking = false;
    });
    ticking = true;
  }
});
```

```js
// 封装 rAF 节流函数
function rafThrottle(fn) {
  let rafId = null;
  return function (...args) {
    if (rafId) return;
    rafId = requestAnimationFrame(() => {
      fn.apply(this, args);
      rafId = null;
    });
  };
}

const onScroll = rafThrottle(() => {
  updateDOMBasedOnScroll();
});
window.addEventListener("scroll", onScroll);
```

**与 setTimeout 节流的区别**：

- `setTimeout(fn, 16)` 不精确，可能在帧间隔中间执行（导致视觉卡顿）
- `rAF` 保证在浏览器**下一帧绘制前**执行，天然对齐渲染时机，更流畅

---

## 五、其他优化技巧

- **离线操作 DOM**：先 `removeChild` 从 DOM 树中移除，批量操作后再 `appendChild` 回来
- **读写分离**：先批量读取（`offsetWidth` 等），再批量写入（避免强制同步布局）
- **使用 CSS 类切换**代替逐条修改 `style` 属性（减少多次 Reflow）
- **Intersection Observer**：替代 scroll 事件做懒加载，性能更好
- **避免布局抖动（Layout Thrashing）**：不要在循环中交替读写 DOM

```js
// ❌ 布局抖动：读-写-读-写
for (let el of elements) {
  const width = el.offsetWidth; // 强制同步布局（读）
  el.style.width = width * 2 + "px"; // 写，使布局失效
}

// ✅ 先批量读，再批量写
const widths = elements.map((el) => el.offsetWidth); // 批量读
elements.forEach((el, i) => {
  el.style.width = widths[i] * 2 + "px"; // 批量写
});
```

---

## 面试高频考点 🎯

### Q1：虚拟列表的原理？为什么能解决万级数据渲染？

只渲染**视口内**的 DOM（上下各留几条 buffer），用总高度占位元素撑住滚动条、`translateY` 对齐偏移，滚动时按 `scrollTop` 算出应渲染的起止索引替换内容。DOM 数量从 N 条恒定为"可视区 + buffer"十几条——滚动、交互、内存全部稳定。

### Q2：DocumentFragment 为什么快？

Fragment 是游离于文档树外的容器：往它里面 append 不触发重排（因为它不参与布局）；整块插入文档时才发生**一次**布局计算。省掉的是"每次 appendChild 都可能强制同步布局"的开销，而不是省掉 DOM 创建本身。

### Q3：`content-visibility: auto` 和 `v-show` / `display: none` 的区别？

`display: none` 的元素不渲染、不参与布局、从无障碍树消失；`content-visibility: auto` 的元素**保留完整可访问性**（屏幕阅读器/页内查找可达），只是浏览器跳过屏外内容的渲染计算——省的是渲染成本，不是内存，也不改变语义。

### Q4：大量 DOM 时你会怎么排优先级？

先测（Performance 面板看时间花在 Layout/Paint 还是 JS）；**能用 CSS 声明式解决的先用 `content-visibility: auto`（零 JS 成本）**；DOM/渲染都减不动且行数上万再上虚拟列表；最后配读写分离、rAF 节流、事件委托这类通用手段。顺序反了（一上来就手写虚拟列表）是典型的过度工程。

---

## 相关笔记

- [前端性能优化全景](./前端性能优化全景.md)
- [页面渲染流程与优化](../浏览器原理/渲染/页面渲染流程与优化.md)
- [CSS 性能优化属性](../../01-HTML-CSS/01-底层渲染与机制/CSS性能优化属性.md) — contain / content-visibility 详解
- [Web Vitals：INP 指标详解](./Web%20Vitals与INP指标详解.md) — 大 DOM 对 INP 呈现延迟的影响
- [浏览器回流和重绘](../浏览器原理/渲染/浏览器回流和重绘.html)

