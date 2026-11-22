# WebSocket深入理解

WebSocket 给应用提供长期双向消息通道，但不会自动提供消息持久化、断线续传或业务上的“恰好一次”。本篇从握手与帧讲到流量控制、恢复与安全；HTTP 连接复用见[版本演进](./HTTP协议/HTTP版本演进.md)，不可靠数据报见[WebTransport](./WebTransport-API下一代Web双向通信.md)。

## 一、请求、连接、消息是三个层次

HTTP 的请求/响应语义不等于每次请求重建 TCP 连接。HTTP/1.1 可持久连接，HTTP/2/3 可多路复用；SSE 可以在一个 HTTP 响应中持续向客户端发送事件。不能用“HTTP 半双工、每次断开”推导 WebSocket 必然更快。

WebSocket 在连接建立后允许双方发送消息，消息按协议分帧。传统 RFC 6455 运行在 TCP 上；后续还定义了在 HTTP/2、HTTP/3 流上引导 WebSocket 的方式，因此“所有 WebSocket 永远必须返回 101、永远只在 TCP 上”也不准确。浏览器与代理实际采用哪种路径，需要协商和部署证据。

参考：[RFC 6455](https://www.rfc-editor.org/rfc/rfc6455)、[HTTP/2 WebSocket](https://www.rfc-editor.org/rfc/rfc8441)、[HTTP/3 WebSocket](https://www.rfc-editor.org/rfc/rfc9220)。

## 二、握手与帧：传输成功不等于业务确认

### HTTP/1.1 的 Upgrade 路径

```http
GET /events HTTP/1.1
Host: example.com
Upgrade: websocket
Connection: Upgrade
Sec-WebSocket-Version: 13
Sec-WebSocket-Key: <CLIENT_NONCE_BASE64>
Origin: https://app.example.com
```

服务端验证请求后返回 101、Upgrade/Connection 与对应的 `Sec-WebSocket-Accept`。这里的 Key/Accept 用于协议握手确认，不是用户身份认证。HTTP/2/3 的扩展 CONNECT 使用流级隧道，不照抄 HTTP/1.1 的连接级 Upgrade 字段。

### 消息可以跨多个帧

帧携带 FIN、opcode、mask、长度等信息。最小头部为 2 字节，扩展长度和客户端掩码会增加开销；客户端到服务端的传统 WebSocket 帧需要 4 字节掩码，所以不能笼统说“所有帧头只有 2～10 字节”。掩码不提供保密性，传输加密由 WSS/TLS 等保护。

TCP 交付的是字节，WebSocket 协议恢复消息边界，浏览器 `message` 事件提供消息数据。应用还需验证消息类型、结构、大小与权限；`send()` 返回、`bufferedAmount` 下降，都不证明服务器已经把业务结果持久化。

参考：[RFC 6455 帧格式](https://www.rfc-editor.org/rfc/rfc6455#section-5.2)、[MDN WebSocket](https://developer.mozilla.org/en-US/docs/Web/API/WebSocket)。

## 三、心跳与流量控制：连接存在不代表对端可用

服务端可使用协议 Ping/Pong 检测活性；浏览器 WebSocket API 不向脚本提供任意发送协议 Ping 帧的接口。应用层心跳通常是自定义消息，需要约定超时、时间戳与服务端响应；不要把每隔固定时间发送字符串 `ping` 当作所有服务支持的标准。

传统浏览器 WebSocket API 没有完整的接收背压机制。消息来得比处理快时，内存和主线程可能持续积压；需要服务端限速、应用级窗口/确认、批处理或按业务合并旧消息。发送方向可观察 `bufferedAmount`，但它只是本地排队字节数，不是网络实际吞吐或业务待确认数。

```ts
// 浏览器 TypeScript 教学片段：遥测允许丢弃最新一次采样，不适用于订单。
export function trySendTelemetry(socket: WebSocket, data: unknown): boolean {
  if (socket.readyState !== WebSocket.OPEN) return false;
  const payload = JSON.stringify(data);
  if (payload === undefined) return false;
  const bytes = new TextEncoder().encode(payload).byteLength;
  const limit = 256 * 1024; // 示例应用预算，需按测量调整
  if (bytes > limit || socket.bufferedAmount + bytes > limit) return false;
  try {
    socket.send(payload);
    return true; // 仅表示已提交给本地发送机制
  } catch {
    return false;
  }
}
```

返回 false 时由调用方按业务处理：遥测可丢弃/合并，聊天要保留待发状态，财务指令必须有确认与去重协议。输入 `data` 还应先经过业务结构校验；循环对象等不可序列化输入会在 JSON.stringify 时抛错，示例不把编码错误混成网络失败。

参考：[WebSocket 无背压警告](https://developer.mozilla.org/en-US/docs/Web/API/WebSocket)、[bufferedAmount](https://developer.mozilla.org/en-US/docs/Web/API/WebSocket/bufferedAmount)。

## 四、断线重连恢复的是通道，不是状态

```mermaid
flowchart LR
  A[连接中] --> B[在线并完成认证]
  B --> C[意外断开]
  C --> D[退避并加入随机抖动]
  D --> A
  B --> E[发送最后确认的游标]
  E --> F{服务器仍有历史}
  F -->|有| G[补发并去重]
  F -->|无| H[获取完整快照后重新订阅]
```

应用需要区分用户主动关闭、身份失效、临时网络错误和协议错误；不是所有 close 都应自动重试。重连采用有上限的指数退避和抖动，避免服务恢复时大量客户端同时冲击；连接稳定一段时间后再重置失败计数。

恢复协议至少说明：消息 ID/序号的作用域、何时确认、服务器保留多久、游标过期如何处理。某条消息已发送但确认丢失时，客户端不知道对端是否执行；重发要按业务 ID 去重。“至少一次”可能有重复，“至多一次”可能丢失，“恰好一次业务效果”需要持久化去重或事务等业务机制，不能从 TCP 有序可靠直接推导。

实时列表适合“快照 + 后续增量 + 版本校验”；聊天常需消息 ID、持久化确认和补拉；位置遥测可只保留最新状态。不同语义不要强行共用同一种重发队列。连接迁移也不能替代这些应用层恢复机制。

## 五、安全边界：Origin、身份与每条消息的权限

浏览器 WebSocket 不走与普通 fetch 完全相同的 CORS 响应读取流程。若握手自动附带会话 Cookie，服务端应校验 Origin 的允许列表，防止跨站 WebSocket 劫持；Origin 本身又不是非浏览器客户端的身份凭据，还需验证登录与资源权限。

原生浏览器构造器不能像 fetch 一样任意设置 Authorization 头。可采用合适的 Cookie 会话、短期一次性连接票据或连接后的受限认证协议；票据不得写入普通日志，URL 查询参数有泄露风险。未认证连接限制可执行操作、消息量与存活时长。

每次订阅频道、加入房间和发送消息仍须授权，不能只在连接建立时验证一次“已登录”。还要限定消息大小、JSON 解析成本、连接数、发送速率以及压缩带来的 CPU/内存成本。

参考：[RFC 6455 身份与 Origin](https://www.rfc-editor.org/rfc/rfc6455#section-10)、[Cookie 与会话](./认证与会话/Token机制详解.md)。

## 六、性能排障不要先归因于 Nagle

Nagle 的基本思想是限制小包在已有未确认数据时继续零散发送，触发条件与未确认数据、MSS 等有关；它不是固定等待 200ms 的计时器。与延迟 ACK 交互可能产生等待，但时长取决于实现与网络。

Node 的公开 `socket.setNoDelay(true)` 可禁用 Nagle；具体 WebSocket 库可能已经设置，不要直接依赖 `ws._socket` 私有字段。即使禁用，拥塞窗口、流控、代理排队、事件循环和应用批处理仍会影响延迟，`send()` 也不保证立即发一个网络包。

排障记录客户端入队时间、队列字节、服务器接收/处理/确认、close code、重连次数与代理空闲超时；跨机器时间差需要时钟假设。先区分连接层、服务处理和 UI 消费瓶颈，再调整参数。参考：[Node setNoDelay](https://nodejs.org/api/net.html#socketsetnodelaynodelay)。

## 七、与 SSE、轮询及 WebTransport 的选择

| 需求                 | 候选              | 关键限制                                              |
| -------------------- | ----------------- | ----------------------------------------------------- |
| 低频刷新             | 普通轮询          | 延迟与请求频率权衡，可复用连接                        |
| 服务端单向文本事件   | SSE / EventSource | 原生 API 的请求配置有限；自动重连不等于服务端自动补发 |
| 通用双向消息         | WebSocket         | 自行设计背压、心跳、恢复、认证                        |
| 多独立流与可丢弃数据 | WebTransport      | 端到端协议支持、流/数据报契约、降级路径               |

不要仅按“实时性极高/较高”排名。测量消息大小、频率、弱网、代理兼容与服务端成本；视频媒体还涉及编码、拥塞适配和播放缓冲，不是选了传输协议就实现了完整媒体系统。

**问题：WebSocket 重连后显示连接成功，为什么聊天仍然可能少一条或多一条消息？**

答案填写：

> （在此填写）
> 核对：通道恢复没有补偿断线窗口；确认可能丢失；需要游标、补发、去重和持久化契约。
