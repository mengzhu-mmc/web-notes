# HTTP版本演进

HTTP 定义方法、状态码、字段和资源表示等应用语义；HTTP/1.1、HTTP/2、HTTP/3 主要改变这些语义如何在连接上传输。理解版本差异，要把消息、流、连接、数据包和拥塞控制分开。

本篇合并原《HTTP2 与 HTTP3 对比》，作为版本演进的唯一正文。TCP 可靠传输见 [TCP 基础](../网络协议/TCP基础详解.md)，密码学与认证见 [TLS 握手](./HTTPS握手过程.md)。

## 一、先画协议栈，再谈性能

```text
常见 HTTPS/1.1、HTTP/2： HTTP → TLS → TCP → IP
HTTP/3：                HTTP → QUIC（集成 TLS 1.3）→ UDP → IP
```

HTTP/2 协议本身不等于必须 TLS，但主流浏览器的部署通常使用 TLS；HTTP/3 使用 QUIC，QUIC 提供可靠流、拥塞控制和加密，不能从“底层 UDP”推导 HTTP/3 不可靠。参考：[HTTP 语义 RFC 9110](https://www.rfc-editor.org/rfc/rfc9110.html)、[HTTP/3 RFC 9114](https://www.rfc-editor.org/rfc/rfc9114.html)、[QUIC RFC 9000](https://www.rfc-editor.org/rfc/rfc9000.html)。

## 二、HTTP/1.x：持久连接与响应顺序

HTTP/1.0 常见模式为一次请求使用一个连接，但历史实现也可协商 keep-alive。HTTP/1.1 默认持久连接；同一连接复用减少建连成本，但不代表该连接上的响应可任意交错。

管道化允许前一个响应未完成就发送后续请求，但响应仍按顺序返回；慢响应会挡住后续响应，这就是此处的应用层队头阻塞。浏览器通常通过多个连接并发，不能说整个网站只串行请求。

消息长度可由 Content-Length 或特定传输方式确定。HTTP/1.1 的 chunked 是消息体分块编码；它与 HTTP/2/3 的二进制帧、JavaScript 读取流得到的 chunk 不是同一种边界。一次业务消息可能跨多个传输块。

参考：[HTTP 演进](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/Evolution_of_HTTP)。

## 三、HTTP/2：在一个连接里交错多个流

二进制帧携带流标识，让不同请求/响应的数据在同一连接中交错，避免 HTTP/1.1 管道响应必须整体顺序返回的问题。每个流内部仍有协议顺序，不能理解为“字节随便乱序交给应用”。

HPACK 使用静态表、动态表及字面量编码减少重复头部开销；敏感或不宜索引的字段不必加入动态表。不能声称第一次请求总发完整字段、以后只发索引，也没有对所有流量固定成立的节省百分比。

HTTP/2 在一个 TCP 字节流上承载多个 HTTP 流。某段 TCP 字节丢失后，接收端不能向上交付其后的有序字节，即便那些字节属于别的 HTTP 流。这是传输层跨流队头阻塞；已完整到达并交付的内容不会被“倒退阻塞”。

Server Push 曾是特性之一，但现代浏览器支持与收益限制明显，不能继续作为默认性能建议。资源提示、103 Early Hints 和合理资源发现顺序通常更值得评估。参考：[HTTP/2 RFC 9113](https://www.rfc-editor.org/rfc/rfc9113.txt)、[HPACK RFC 7541](https://www.rfc-editor.org/rfc/rfc7541.html)。

## 四、HTTP/3：消除跨流有序交付依赖，不消除所有等待

QUIC 为不同流分别维护有序可靠交付，丢失某个流的数据不会因为“共享一条 TCP 有序字节流”而挡住其他流的交付。但仍有四种限制：

1. **流内有序**：同一个流的缺口仍需补齐。
2. **共享拥塞资源**：丢包和拥塞可能降低整个连接的发送速率。
3. **包包含多个流**：一个丢失包可能同时携带多条流的数据。
4. **应用依赖**：头部解码、关键控制流或业务依赖仍可能等待。

因此正确表述是“去除了 TCP 带来的跨流队头阻塞”，不是“HTTP/3 完全无阻塞”或“其他流绝不受影响”。参考：[QUIC 流与传输](https://www.rfc-editor.org/rfc/rfc9000.html)、[HTTP/3](https://www.rfc-editor.org/rfc/rfc9114.html)。

## 五、QPACK 为什么仍有 blocked stream

QPACK 的动态表按编码方向共享，**不是每个请求流单独一张表**。编码器流传递表更新，解码器流反馈状态；字段块可以引用表项。如果引用的插入信息尚未到达，相关流仍可能等待，协议用已接收计数和允许阻塞的流数量等机制约束这种风险。

HPACK 依赖 HTTP/2 的有序传输安排；QPACK 将动态表更新与请求流解耦，在压缩率与阻塞风险之间取舍。完全不使用未确认动态表项可以降低阻塞风险，但可能增加字段编码体积。参考：[QPACK RFC 9204](https://www.rfc-editor.org/rfc/rfc9204.html)。

## 六、RTT 账本与 0-RTT 条件

在忽略 DNS、代理、丢包、服务器处理和连接复用的简化模型中：TCP 建连约 1 RTT，TLS 1.3 完整握手再约 1 RTT；QUIC 将传输与 TLS 握手集成，首次连接通常约 1 RTT 后可发送常规应用数据。

0-RTT 需要先前连接提供的恢复信息、客户端与服务器支持且服务器接受早期数据；不是每次访问都能获得。它没有消除响应传播时间，还带来重放风险。是否允许某请求进入 early data，要看业务是否能承受重放，不能仅看 GET/POST 名称，更不能把“幂等”当作全部安全证明。

服务器可拒绝早期数据或要求重试，应用也应有防重放与幂等策略。参考：[TLS 1.3 RFC 8446](https://www.rfc-editor.org/rfc/rfc8446.html)、[TLS 1.3早期数据安全](https://www.rfc-editor.org/rfc/rfc8446.html#section-8)。

## 七、连接迁移与实际部署

QUIC 的 Connection ID 将连接标识与网络地址分离，为 NAT 重新绑定和路径迁移提供基础；新路径仍需验证，迁移也受端点策略约束。Wi-Fi 切蜂窝后可能改善连续性，不是无条件零损失切换。

部署还需要服务端或 CDN 支持、UDP 路径可达、TLS 与证书配置以及协议发现机制。浏览器可通过 Alt-Svc 等发现 HTTP/3 能力；UDP 被网络策略限制时应允许合理回退。`Alt-Svc` 说明服务声明能力，不证明这次请求已经用了 h3。

## 八、前端怎样拿到证据

在 DevTools Network 查看 Protocol，或者读取导航/资源时间条目的 `nextHopProtocol`：

```js
const navigation = performance.getEntriesByType("navigation")[0];
if (navigation instanceof PerformanceNavigationTiming) {
  console.log(navigation.nextHopProtocol);
}
```

它反映相应请求的下一跳协议，不保证浏览器到源站的整条代理链都使用相同协议。跨域资源计时还受 Timing-Allow-Origin 等策略限制。比较 h2/h3 时控制冷暖连接、网络丢包、资源集合和服务器位置，不能仅以协议名推断性能优劣。

## 九、复述与排障练习

| 症状                | 不宜直接下的结论 | 应查证                             |
| ------------------- | ---------------- | ---------------------------------- |
| 开启 h3 仍慢        | HTTP/3 无效      | TTFB、资源发现、CPU、是否真的走 h3 |
| 切网仍断线          | QUIC 不支持迁移  | 连接策略、路径验证、应用超时       |
| h2 多路复用仍有等待 | 多路复用是假     | TCP 缺口、流控、服务端排队         |
| 压缩字段阻塞        | QPACK 完全无效   | 动态表引用和编码器流到达顺序       |

**问题：HTTP/3 解决了哪一种队头阻塞，保留了哪些等待？**

答案填写：

> （在此填写）
