# HTTP缓存机制

HTTP 缓存是一套“是否允许存、怎样匹配、是否新鲜、如何验证”的协议。常见的强缓存与协商缓存只是其中两个路径；浏览器、共享 CDN、Service Worker 和框架缓存还各有自己的作用域。

## 一、完整决策顺序

```mermaid
flowchart TD
  A[收到资源请求] --> B{有匹配且可复用的缓存项}
  B -->|否| E[向服务器请求]
  B -->|是| C{新鲜且允许直接使用}
  C -->|是| D[复用响应]
  C -->|否| F{存在可用验证器}
  F -->|是| G[发送条件请求]
  F -->|否| E
  G -->|304| H[更新元数据并复用存储的内容]
  G -->|新响应| I[按新策略处理响应]
```

缓存条目的匹配不只依赖 URL：请求方法、Vary 指定的请求字段和实现策略都会影响。新鲜度还要考虑 Date、Age 和驻留时间，而不是简单从“本地第一次下载时间”加 max-age。参考：[RFC 9111](https://www.rfc-editor.org/rfc/rfc9111.html)、[MDN HTTP 缓存](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/Caching)。

## 二、Cache-Control 各指令约束什么

| 指令                       | 语义                                 | 易错点                                       |
| -------------------------- | ------------------------------------ | -------------------------------------------- |
| `max-age=N`                | 响应的新鲜度期限                     | 不是保证一定存储 N 秒                        |
| `s-maxage=N`               | 共享缓存的新鲜度策略                 | 不是浏览器专用期限                           |
| `no-cache`                 | 复用前必须成功验证                   | 可以存储，不等于禁用缓存                     |
| `no-store`                 | 不应存储本次请求/响应                | 不自动清除所有既有副本，也不控制应用自建缓存 |
| `private`                  | 共享缓存不应存储                     | 浏览器仍可缓存，不是内容加密                 |
| `public`                   | 允许按协议由共享缓存处理             | 个性化响应不能随意设 public                  |
| `must-revalidate`          | 过期后不能随意用陈旧响应             | 不是每次新鲜命中也都验证                     |
| `immutable`                | 新鲜期内资源不会变化的声明           | 适合内容寻址资源，不适合覆盖同名内容         |
| `stale-while-revalidate=N` | 允许特定窗口内使用陈旧响应并后台验证 | 仍需确认缓存实现支持与业务可接受延迟         |

未设置 Cache-Control 不等于“不缓存”；某些响应可进行启发式缓存。动态 API 也不必全部禁用缓存：公开目录、配置等可以设计可控缓存，敏感个性化数据需明确隔离策略。

## 三、验证器：ETag 与时间不是连续两关

ETag 是服务器选择的实体标签，不要求一定为内容 hash；强弱标签具有不同的等价语义。Last-Modified 以时间描述修改，精度和生成策略会影响可靠性。

当 GET/HEAD 同时包含 `If-None-Match` 与 `If-Modified-Since`，接收者应优先按前者处理并忽略后者，**不是 ETag 不匹配后再用时间把它判回 304**。例如内容已变但修改时间只有秒精度，错误的二次兜底会复用旧内容。参考：[HTTP 条件请求 RFC 9110](https://www.rfc-editor.org/rfc/rfc9110.html#name-preconditions)。

304 不携带资源正文，缓存可合并相关元数据并复用先前正文。不能断言 304 永远不带 ETag 或 Last-Modified；哪些字段需要发送取决于协议与对应 200 响应信息。

```http
GET /app.js HTTP/1.1
If-None-Match: "build-a"
```

```http
HTTP/1.1 304 Not Modified
ETag: "build-a"
Cache-Control: public, max-age=3600
```

条件写入是另一种用途：`If-Match` 可用于避免覆盖别人已更新的资源，不满足时通常返回 412；不要把所有条件请求都理解为下载缓存。

## 四、Vary 决定响应变体

服务器根据 Accept-Encoding 返回压缩与未压缩版本时，用 `Vary: Accept-Encoding` 表示它们不能混为同一变体。动态返回允许的 CORS Origin 时，也应考虑 `Vary: Origin` 与 CDN 实际 cache key 策略。

Vary 不是用户授权隔离的万能补丁。若返回用户数据，先判断是否允许共享存储，再设计身份和租户边界；高基数 Cookie/Authorization 直接进入缓存维度可能导致命中率和隔离问题。

共享缓存还受认证响应规则和 CDN 配置影响，不能只看源站一个响应头推断边缘一定存储。参考：[RFC 9111](https://www.rfc-editor.org/rfc/rfc9111.html)、[Cloudflare 默认缓存行为](https://developers.cloudflare.com/cache/concepts/default-cache-behavior/)。

## 五、多层缓存各自归谁管

| 层次                     | 决策主体               | 如何定位                       |
| ------------------------ | ---------------------- | ------------------------------ |
| 浏览器 HTTP 缓存         | 浏览器与 HTTP 响应策略 | Network 缓存来源、请求字段     |
| Service Worker Cache API | 应用脚本与更新生命周期 | Application 面板、SW 版本      |
| CDN 共享缓存             | HTTP 策略加平台规则    | Age、命中状态、cache key       |
| 框架数据/路由缓存        | 框架配置与失效 API     | 数据 key、标签、路由和构建版本 |
| bfcache                  | 浏览器页面恢复机制     | pageshow.persisted 等恢复证据  |

HTTP `no-store` 不等于所有这些层都不保留数据；Cache API 的显式读写需要应用自己管理。bfcache 保存的是页面恢复状态，不能用一次 304 来解释它。

## 六、资源缓存与发布顺序一起设计

推荐的教学基线：内容 hash 的 JS/CSS 使用长新鲜期与 immutable；HTML 使用适合业务的短期或每次验证策略；个性化 API 明确 private/no-store 等要求。具体期限取决于更新时效和服务能力。

必须同时满足：先上传新资源，再切 HTML；保留旧 chunk 供已打开页面懒加载；不要覆盖同 hash 地址的内容；回滚能恢复旧入口并找到旧资源。清 CDN 不会清掉所有用户浏览器里的新鲜缓存，所以失效协议比“发布后清一下”可靠。

构建器模板不同：Webpack 的 `[contenthash]` 与 Vite/Rolldown/Rollup 的输出模板不能随意互抄。优先使用工具正确的默认内容哈希输出，再按具体版本配置。详见 [构建产物与发布](../../../09-工程化/构建产物分析与发布策略.md)。

## 七、排障：为什么用户看到旧页面

1. 确认实际 HTML、JS、接口各自属于哪个 release。
2. 看请求是否真的发出，命中的是浏览器、SW 还是 CDN。
3. 查 Cache-Control、Age、ETag、条件请求和 Vary。
4. 检查源站内容与 CDN key，确认是否错误缓存个性化响应。
5. 检查 SW 更新、框架路由缓存与旧页面懒加载。

DevTools 的禁用缓存设置会改变实验条件，不能在开着它时证明正常用户缓存策略正确。

## 八、自测

**问题：no-cache、no-store、max-age=0 有什么不同？**

答案填写：

> （在此填写）
> **问题：ETag 不同但 Last-Modified 相同，应否用后者返回 304？**

答案填写：

> （在此填写）
> 核对：存在 If-None-Match 时忽略 If-Modified-Since，不按两个验证器“任意命中即可”处理。
