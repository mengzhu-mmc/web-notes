# Service Worker 与 PWA 详解

> Updated: 2026-11-14，SW 本体 API 长期稳定；PWA 安装政策等浏览器行为以 Chromium 官方文档为最终口径。
> 定位：SW 是**页面之外的常驻代理**——离线、缓存策略、后台能力都从它出。缓存与存储的全景分工见 [缓存机制](./浏览器原理/缓存/缓存机制.md) 与 [IndexedDB深入理解](./浏览器原理/存储/IndexedDB深入理解.md)。

---

## 一、SW 是什么：页面之外的一个"常驻网络代理"

Service Worker 是一段跑在**独立线程**（不是页面主线程）里的 JS，注册成功后充当该作用域下所有页面的**网络代理**：页面发出的请求先经过 SW 的 `fetch` 事件，SW 可以直接回缓存、转发网络、或改写。

三个前提认知：

1. **只在 HTTPS（或 localhost）下生效**——它有拦截请求的权限，浏览器要求安全上下文；
2. **生命周期与页面无关**——页面全关了 SW 也能活（这也是它做后台推送、离线的根基）；
3. **只能代理自己作用域下的页面**——`/sw.js` 默认管到它所在目录及子目录（scope 问题见坑表）。

和已有存储的关系一句话：**Cache Storage 存请求/响应（给 SW 用），IndexedDB 存结构化数据（主线程/ SW 都能读写），localStorage 只存小的同步键值**。

---

## 二、生命周期：为什么 SW 第一次注册"不接管"

```text
sw.js 下载解析 → install（预缓存发生在这里）
              → installed（waiting：等待替换旧 SW）
              → activate（旧 SW 的所有页面都关掉后才触发；清旧缓存在这里）
              → activated（开始接管 fetch）
```

**关键设计：新 SW 默认要等旧 SW 控制的所有页面全部关闭，才从 waiting 转 activate。** 原因：防止"新 SW 的缓存清单"和"旧页面正在用的资源"不一致——旧页面加载时用旧缓存策略，如果新 SW 立刻接管并清了旧缓存，正在运行的页面会当场拿不到资源。

```js
// 注册（主线程，通常 app 入口执行一次）
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    // load 之后再注册：不与首屏关键资源抢带宽（注册本身不阻塞渲染，但下载 sw.js 是流量）
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch((err) => {
      console.error('SW 注册失败（先检查是否 HTTPS/localhost）：', err);
    });
  });
}
```

---

## 三、实操：一份带策略的最小 SW

```js
// sw.js —— 顶层作用域，路径决定默认 scope
const CACHE = 'app-v1';        // 版本化命名：换版本 = 换名字，旧缓存整体可清
const PRECACHE = ['/', '/index.html', '/app.js', '/app.css'];

self.addEventListener('install', (event) => {
  event.waitUntil(             // waitUntil：告诉浏览器"install 没结束"， Promise 不 resolve 就不进下一阶段
    caches.open(CACHE).then((c) => c.addAll(PRECACHE))  // addAll 任一失败整体失败——预缓存必须全成功
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      // 只删"不是当前版本"的缓存：旧版本 CACHE 名全部清掉
      Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))
    )
  );
});

self.addEventListener('fetch', (event) => {
  // 只拦 GET：POST 等请求语义上是"操作"，缓存没有意义
  if (event.request.method !== 'GET') return;

  event.respondWith(
    // HTML 走 network-first（要最新版）；静态资源走 cache-first（内容有 hash，永不变）
    event.request.mode === 'navigate'
      ? fetch(event.request)
          .then((res) => {
            const copy = res.clone();          // 响应体是流，只能读一次；存缓存必须先 clone
            // 写缓存必须挂 waitUntil：respondWith 的 Promise 在返回 res 时就算"完成"，
            // 不挂的话 SW 可能在写盘完成前被终止（移动端高发），写入静默丢失
            event.waitUntil(
              caches.open(CACHE).then((c) => c.put(event.request, copy))
            );
            return res;
          })
          // 离线兜底不能只 match 当前请求：/about 若从没在线访问过（运行时缓存没有、
          // 预缓存只有 / 和 /index.html），match 返回 undefined → respondWith(undefined) → 白屏
          .catch(() =>
            caches.match(event.request)
              .then((hit) => hit || caches.match('/index.html'))  // 兜底到应用壳
          )
      : caches.match(event.request).then(
          (hit) => hit || fetch(event.request).then((res) => {
            const copy = res.clone();
            // 同上：写盘挂 waitUntil，防止 SW 提前被杀
            event.waitUntil(
              caches.open(CACHE).then((c) => c.put(event.request, copy))
            );
            return res;
          })
        )
  );
});
```

**四种缓存策略速查**：

| 策略 | 逻辑 | 适用 |
| --- | --- | --- |
| cache-first | 先缓存，miss 才网络 | 带 hash 的静态资源、字体 |
| network-first | 先网络，失败回缓存 | HTML、API 拉数据 |
| stale-while-revalidate | 缓存立即返回 + 后台更新缓存 | 不要求最新的列表/配置 |
| network-only | 永远网络 | POST、实时性强的接口 |

---

## 四、更新流程：90% 的 SW 坑都出在"改了不生效"

浏览器对 `sw.js` 的更新判定：**页面导航时后台重新拉 sw.js 做 byte 级比较**（有变化才触发新 install）。由此引出整条坑链：

```text
改了 sw.js → 浏览器没发现？      → 检查 sw.js 自身是否被 HTTP 缓存住（Cache-Control 别设长；
                                    规范上限 24h，服务器配置短一点，如 max-age=0 由 SW 自身对比）
发现并 install 了 → 卡在 waiting？ → 默认行为（见第二节）；开发期可 self.skipWaiting() 快速跳过
activate 了 → 页面还是旧 SW 控制？ → 控制权默认不自动移交；开发期 self.clients.claim()，
                                    生产慎用（正在跑的页面被新逻辑接管 = 状态不一致）
```

生产更新的推荐姿势：**给用户一个"有新版本，点击刷新"的提示**——检测到 waiting SW → UI 提示 → 用户确认后 `skipWaiting()` + `location.reload()`。全自动 skipWaiting 在"资源清单已变"的场景会让旧页面拿到新缓存的错配资源。

---

## 五、PWA = SW + Web App Manifest（+ 持续加码的平台能力）

```json
{
  "name": "我的应用",
  "short_name": " MyApp",
  "start_url": "/",
  "display": "standalone",       // standalone = 装完像独立 App，没有浏览器框
  "background_color": "#ffffff",
  "theme_color": "#3367d6",
  "icons": [
    { "src": "/icon-192.png", "sizes": "192x192", "type": "image/png" },
    { "src": "/icon-512.png", "sizes": "512x512", "type": "image/png" }
  ]
}
```

```html
<link rel="manifest" href="/manifest.json" />
```

安装条件的时间线（避免引用过时口径）：**Chrome 108（Android）/112（桌面，2022~2023）先移除了"SW 带 fetch handler"的硬性安装要求**；**Chrome 124（2024-04）上线 universal install**——任意页面可"安装为应用"（manifest 完整才获得完整 App 体验，否则是快捷方式级）；**Lighthouse 12（2024-04）删除了整个 PWA 审计类别**（Chrome 126 的 DevTools 同步生效）——**别再用 Lighthouse 分数判断"是不是合格 PWA"**，安装性去 DevTools → Application → Manifest 面板验证。政策仍在演进，落地前以 Chromium 官方文档为准。

PWA 平台能力清单（按需取用）：离线缓存（本文）、Web Push 推送 + Badging、文件处理（File Handling）、协议注册、窗口化（display-mode: standalone 可检测）。

---

## 六、Workbox：不手写 SW 的正解

手写 SW 容易踩第三节与第四节的所有坑，Google 的 **Workbox** 把它们封装成声明式 API：构建期插件（`workbox-build` / vite-plugin-pwa 等）做**预缓存清单生成 + 版本指纹**，运行时库提供命名路由挂策略（`registerRoute` + `NetworkFirst` 等现成策略类）。**新项目建议直接用 Workbox 系工具链，手写 SW 只用于学习理解机制**。

---

## 七、坑表

| 坑 | 原因 | 解法 |
| --- | --- | --- |
| **注册失败** | 非 HTTPS/非 localhost；或 sw.js 路径 404/MIME 不对 | 安全上下文检查；sw.js 必须以 JS MIME 返回（别用模板引擎动态带 HTML 头） |
| **scope 只覆盖子目录** | `/static/sw.js` 默认 scope 是 `/static/` | SW 放根目录；实在放不了要响应 `Service-Worker-Allowed: /` 头 |
| **改了 sw.js 用户永远收不到更新** | sw.js 被长缓存 + 无更新提示链路 | sw.js 响应短缓存；版本化 CACHE 名；waiting → 提示刷新 → `skipWaiting()`（第四节） |
| **dev 环境把 HMR 缓存挂了** | SW 缓存住了 dev 产物，热更新文件命中旧缓存 | 开发环境不注册 SW（`import.meta.env.DEV` 判断），只在 build 生效 |
| **fetch handler 抛错页面白屏** | `respondWith` 内 Promise 拒绝没有兜底 | `.catch()` 最后回退 `caches.match('/index.html')` 或直接 `Response.error()` |
| **缓存无限增长** | 只增不清，命中配额后新写入直接失败 | activate 清旧版本；运行期用 `cache.keys()` 做 LRU 修剪 |
| **clone 缺失导致响应体读不出来** | Response 流只能消费一次 | 存缓存前 `res.clone()`（第三节代码已演示） |
| **卸载 SW 后行为诡异** | 旧 SW 还在控制已打开的页面 | DevTools → Application → Service Workers → Unregister + 清 Cache Storage，再刷新 |
| **跨域资源缓存失败** | opaque 响应（no-cORS）不能读内容 | 跨域静态资源请求加 `mode: 'cors'`；CDN 资源注意 CORS 头 |

---

## 八、面试口径

**问：Service Worker 和 Web Worker 的区别？**
> Web Worker 是页面主线程开的计算子线程，随页面生灭，不能碰网络生命周期；SW 独立于页面常驻、有代理网络请求的 fetch 事件和后台生命周期（push/sync），本质是"可编程的网络代理 + 后台运行时"。

**问：SW 为什么第一次注册不接管页面？**
> 防止新 SW 的缓存版本与旧页面正在使用的资源错配。浏览器让新 SW 停在 waiting，等旧 SW 控制的页面全部关闭才 activate；要立刻接管得显式 skipWaiting + clients.claim，生产上通常换成"提示用户刷新"。

**问：离线方案怎么设计？**
> 预缓存关键壳资源（install 阶段 addAll），运行时按资源类型挂策略：HTML network-first、带 hash 静态资源 cache-first、数据类 stale-while-revalidate；结构化数据落 IndexedDB。缓存必须有版本化清理，否则配额会爆。

---

## 九、相关链接

- [缓存机制](./浏览器原理/缓存/缓存机制.md) — HTTP 缓存（强缓/协商缓）与 Cache Storage 的分工
- [IndexedDB深入理解](./浏览器原理/存储/IndexedDB深入理解.md) — 离线数据层
- [WebSocket深入理解](./WebSocket深入理解.md) / [WebTransport API](./WebTransport-API下一代Web双向通信.md) — 实时通信与 SW 的互补关系
- MDN：https://developer.mozilla.org/docs/Web/API/Service_Worker_API ；web.dev（PWA 政策口径）：https://web.dev/learn/pwa
