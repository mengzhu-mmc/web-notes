# WebTransport-API下一代Web双向通信

WebTransport 面向需要多个可靠流或不可靠数据报的 Web 应用。它提供传输能力，应用仍需决定消息边界、背压、过期、认证和恢复。简单双向消息的完整设计见[WebSocket](./WebSocket深入理解.md)，QUIC 层解释见[HTTP 版本演进](./HTTP协议/HTTP版本演进.md)。

## 一、先区分连接、流与数据报

HTTP/3 上的 WebTransport 使用 QUIC 连接能力。一个会话可有多个单向或双向流，以及保留消息边界的数据报。可靠流提供流内有序交付，不保证连接失败后永不丢数据；不同流之间不提供应用消息的全局顺序。

| 能力   | 语义                       | 适合的数据                  |
| ------ | -------------------------- | --------------------------- |
| 单向流 | 一方写，另一方读，流内有序 | 文件分段、单向结果          |
| 双向流 | 双方有独立读写端           | 请求与响应、独立会话        |
| 数据报 | 可能丢失、乱序，大小受限   | 可被更新状态替代的位置/遥测 |

数据报不重传不能被推导为“延迟一定极低”。它同样受网络、拥塞控制与本地队列影响；过时数据应按业务丢弃。多流避免某个流的丢失字节强制阻挡另一个流交付，但共享拥塞、连接级流控与应用资源仍可相互影响。

参考：[MDN WebTransport](https://developer.mozilla.org/en-US/docs/Web/API/WebTransport)、[QUIC 流与流控](https://www.rfc-editor.org/rfc/rfc9000)。

## 二、流上的 chunk 不是业务消息

一次 `writer.write()` 不承诺对应一次 `reader.read()`。文本可能在多字节字符中间拆分，业务记录也可能被拆开或合并。可以采用长度前缀或明确分隔符；解析器需保留未完成缓冲、处理解码末尾，并限制最大记录大小。

```text
发送：记录A | 记录B
接收chunk：A前半 | A后半+B前半 | B后半
解码器：保留未完成UTF-8字节
协议解析器：保留未完成业务记录
消费者：按完整记录校验并处理
```

文本增量解码可用 `TextDecoderStream` 或 `decode(chunk, { stream: true })` 并在结束时 flush；这只解决字符边界，不会替你恢复 JSON/协议记录。背压意味着下游速度影响上游继续写入，故写入应等待 `writer.write()` 等 Promise，不能用异步 `setInterval` 不断叠加未结束任务。

参考：[Streams API](https://developer.mozilla.org/en-US/docs/Web/API/Streams_API)、[TextDecoder](https://developer.mozilla.org/en-US/docs/Web/API/TextDecoder)、[请求流式解析](./请求生命周期与可靠性.md)。

## 三、连接生命周期与证书

```js
// 浏览器教学片段：onReady 负责流的关闭/取消和读写锁清理。
export async function runTransport(url, onReady) {
  const transport = new WebTransport(url);
  // 立即挂上失败处理，避免等待 ready 时 closed 的拒绝无人消费。
  const closed = transport.closed.then(
    () => ({ ok: true }),
    (error) => ({ ok: false, error }),
  );
  try {
    await transport.ready;
    await onReady(transport);
  } finally {
    transport.close();
    await closed;
  }
}
```

这是生命周期片段，不包含业务协议、超时或自动恢复。真实应用还需让外部取消能结束 `onReady` 内的读写，给连接与任务设置总预算，并观察会话关闭。流结束、会话结束和业务成功是不同结果。

生产接入优先使用受信任证书。`serverCertificateHashes` 是有使用条件与证书约束的机制，不是填一个空 Uint8Array 就绕过验证；使用前核对浏览器要求、证书有效期与哈希计算方式。不要把演示占位字节伪装成可以直接连通的配置。

参考：[WebTransport 构造器](https://developer.mozilla.org/en-US/docs/Web/API/WebTransport/WebTransport)。

## 四、数据报：新鲜度与发送预算一起设计

例如每次位置更新包含实体 ID、单调序号和位置，接收端只接受比已处理序号新的状态。丢失一次更新可由下一次替代；如果缺少序号，乱序到达可能把物体拉回旧位置。

发送端限制待发送数量，超过预算时合并成最新状态；检查最大数据报大小，避免依赖 IP 分片来传任意大消息。可靠命令与不可靠位置更新分开建模。不要用数据报直接承担支付、库存等必须确认的写入；若自行添加确认、重试和持久化，必须明确由谁保证业务幂等。

## 五、迁移、降级与观测

QUIC 的连接 ID 支持某些网络路径变化下的连接迁移，但是否能迁移由协议、实现、网络可达性和服务端策略共同决定。“切 Wi-Fi 永远无缝”不成立。无论底层是否迁移，都应保留断线恢复、快照补偿与重放检查。

浏览器 API 存在只是第一关；还需检查所用能力、服务端、代理/CDN、UDP 可达性与目标企业网络。按目标用户矩阵验证，不凭浏览器主版本列表承诺所有平台，也不凭发布日期推测“还要等一两年”。降级到 WebSocket 后可靠性和排序语义可能改变，业务层必须知道降级结果。

记录连接建立、流/数据报吞吐、排队量、丢弃量、消息新鲜度、重连与降级率。与 WebSocket 比较时保持相同消息语义、大小和网络条件，否则无法归因。

## 六、自测

**问题：为什么把一段 JSON 写入可靠流，接收端每次 read 后直接 JSON.parse 仍可能失败？**

答案填写：

> （在此填写）
> 核对：读写 chunk 边界不同；字符解码和业务消息切分是两层工作。

**练习：为位置广播设计一份协议，说明哪些数据可丢、如何处理乱序、队列满了怎么办、降级后怎样保持体验。**

答案填写：

> （在此填写序号范围、最大消息、过期和恢复策略）
