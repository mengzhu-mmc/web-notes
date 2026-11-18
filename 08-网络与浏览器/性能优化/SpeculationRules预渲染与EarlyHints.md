# Speculation Rules 与 Early Hints — 声明式预加载体系

> 复核于 2026-11-14 | 来源：[Chrome Developers](https://developer.chrome.com/docs/web-platform/prerender-pages)、[Speculation Rules 改进公告](https://developer.chrome.com/blog/speculation-rules-improvements)、MDN
>
> 定位：资源加载优化的"新一代主力"。老一套（`preload`/`prefetch`/`dns-prefetch`）解决"资源提前下载"，Speculation Rules 解决"**整个页面提前加载甚至提前渲染**"；Early Hints 解决"服务端响应慢导致的加载启动延迟"。三者在 [资源加载优先级与预取策略](./资源加载优先级与预取策略.md) 中只有片段提及，本文独立成篇。

## 一、全景图：谁在什么阶段起作用

```text
导航开始
 ├─ 103 Early Hints ──────→ 服务器响应慢？先把 <link> 提示发出去（preload/preconnect 提前跑）
 ├─ Speculation Rules
 │    ├─ prefetch ────────→ 提前下载目标页的文档（不执行）
 │    └─ prerender ───────→ 提前下载 + 执行 JS + 渲染整页（隐藏 tab 里跑）
 └─ 正式导航 → 命中则瞬间呈现（prerender 是"瞬间"，prefetch 是"快"）
```

## 二、Speculation Rules：JSON 声明式预渲染

```html
<!-- 内联在页面里的 JSON，浏览器异步读取并调度 -->
<script type="speculationrules">
{
  "prerender": [
    {
      "source": "document",
      "where": {
        "and": [
          { "href_matches": "/product/*" },
          { "not": { "href_matches": "/*logout*" } }
        ]
      },
      "eagerness": "moderate"
    }
  ]
}
</script>
```

### 关键概念

- **两种规则来源**：`list`（手工列 URL）与 `document`（按 `where` 条件匹配页面内所有链接，即"悬停即预热"的规则化版本）
- **`eagerness` 四档**（成本收益的调节旋钮；具体毫秒阈值属于 Chrome 实现启发式，规范未固定）：
  - `immediate`：规则被观察到就立即开始（页面一加载就投机）——**list 规则的默认档**
  - `eager`：**轻微暗示**即触发。它已不再是 `immediate` 的别名：Chrome 143 起，桌面端指针悬停约 **10ms** 即触发；移动端自 2026-01 起改为"锚点进入视口约 50ms 后"的简单视口启发式
  - `moderate`：桌面端 hover 约 **200ms**、或 pointerdown 提前触发（取更早者）——官方推荐的"甜点档"；移动端自 2025-08 起改用复杂视口启发式（停止滚动 500ms 后，距上次 pointerdown 垂直距离 30% 内、且尺寸不小于视口最大锚点 0.5 倍的链接）
  - `conservative`：用户按下（pointerdown / touchstart）才开始（几乎零浪费，收益也最小）——**document 规则的默认档**
- **选档口径**：document 规则命中大量链接 → `moderate` / `conservative`；list 规则指向几乎必访的路径（购物车、结算）→ `immediate` / `eager`
- **prefetch vs prerender 选择**：目标页含大量 JS 才值得 prerender；静态内容 prefetch 足够且便宜得多

> [!NOTE]
> 与 `<link rel="prefetch">` 的区别：Speculation Rules 是**导航级**预取（服务端能通过 `Sec-Purpose: prefetch` 头识别并降级响应，比如返回轻量版），而 link prefetch 是资源级。prerender 更是完整执行——包括 JS、渲染、甚至发起子请求，命中后通过激活（activation）瞬间呈现。

### prerender 的三个必知坑

| 坑 | 说明 | 应对 |
| --- | --- | --- |
| 埋点双计数 | 预渲染时页面就已"执行"，PV 会在用户点开前上报 | 判断 `document.prerendering`，在 `prerenderingchange` 事件后再上报 |
| 有副作用的请求 | 预渲染页若发了 POST/幂等性差的请求会提前触发 | 服务端识别 `Sec-Purpose`；预渲染期间不做写操作 |
| 内存成本 | 每个预渲染页 ≈ 一个隐藏 tab | 只对几乎必访的路径用 `immediate`，其余 `moderate` / `conservative` |

```js
// 埋点正确的打开方式
if (document.prerendering) {
  document.addEventListener("prerenderingchange", track, { once: true });
} else {
  track();
}
```

### 能力检测与降级

```js
// 预渲染在 Safari/Firefox 尚未对齐（Chrome 独有阶段），务必能力检测
if (HTMLScriptElement.supports?.("speculationrules")) {
  // 动态注入 rules，或确认内联规则已生效
}
// 不支持时自然回退为普通导航——声明式 API 的好处：没有 JS 也无损
```

## 三、Early Hints：HTTP 103 抢跑

**问题**：服务端动态渲染响应头要 300-500ms，浏览器在这之前**连 CSS/JS 的解析都没法开始**——资源发现被卡在"等 HTML"。

**方案**：服务端先发 `103 Early Hints`（带关键 `<link>`），**再**慢慢算最终响应：

```text
HTTP/1.1 103 Early Hints
Link: </style.css>; rel=preload; as=style
Link: </font.woff2>; rel=preload; as=font; crossorigin

（……服务端继续计算 ……）

HTTP/1.1 200 OK
Content-Type: text/html; charset=utf-8
```

- Chrome 103+ / Firefox 顺向支持；Safari 不支持时忽略 103，无副作用
- **它替代的是 HTTP/2 Server Push**（Chrome 106 已移除）：Push 是服务端猜资源，容易重复发送；Early Hints 只是把"浏览器本来就会做的发现"提前，浏览器自己决定拉不拉——这正是 Push 失败的教训
- 实操：通常由 CDN/边缘（Cloudflare、Fastly）自动从响应头提取生成，应用代码不用改

## 四、与老牌 hint 的分工速查

| 手段 | 粒度 | 典型场景 |
| --- | --- | --- |
| `dns-prefetch` / `preconnect` | 连接 | 提前与第三方域握手（字体、CDN） |
| `preload` | 资源 | 当前页关键资源（首屏 CSS、字体） |
| `prefetch`（link） | 资源 | 下一页大概率用的资源 |
| **Speculation Rules prefetch** | 导航 | 下一页文档整体 |
| **Speculation Rules prerender** | 导航 | 高价值路径整页预渲染 |
| **Early Hints** | 时机 | 服务端 TTFB 慢时抢跑资源发现 |

## 五、面试速答

- **prerender 和 iframe 预加载的区别？** prerender 用的是完整导航管线（同源策略、缓存、BFCache 兼容），激活时零重复加载；且浏览器会推迟某些副作用 API 直到激活
- **Server Push 为什么被移除？** 服务端单方面推送常与浏览器已有缓存重复，无法协商；Early Hints 把决定权还给浏览器
- **如何判断一次导航是 prerender 激活的？** 看 `performance.getEntriesByType("navigation")[0].activationStart > 0`（预渲染进行中则是 `document.prerendering === true`）。**不要用 `navigation.type`**——该字段只会返回 `navigate` / `reload` / `back_forward`，Chrome 文档明确说明它不使用 `prerender` 值。
- **如何度量收益？** 激活数 ÷ 规则命中数 = 命中率，再对比激活页面的 LCP 分布；服务端按 `Sec-Purpose` 统计投机请求的命中率。prefetch 可在 Resource Timing 里看 `deliveryType === "navigational-prefetch"`。

## 相关笔记

- [资源加载优先级与预取策略](./资源加载优先级与预取策略.md) — hint 体系全景与优先级原理
- [Web Vitals与INP指标详解](./Web%20Vitals与INP指标详解.md) — prerender 对 LCP/INP 的影响度量
- [前端性能优化全景](./前端性能优化全景.md)
