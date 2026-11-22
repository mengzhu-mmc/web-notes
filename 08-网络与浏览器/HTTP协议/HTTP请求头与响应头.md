# HTTP请求头与响应头

HTTP 字段表达内容协商、身份、缓存、传输和安全策略。字段名大小写不敏感，但值的语法各不相同；HTTP/2/3 的伪头字段也不能当普通自定义头使用。本文是用途索引，协议细节链接到唯一主干正文。

## 一、浏览器脚本并非能任意设置字段

浏览器管理 Host、Cookie、Content-Length、Origin 等受限字段或语义；在 Node 能写某个头，不代表页面 fetch 也能写。User-Agent、Referer 等还受实现与策略限制。服务端日志中的来源字段不能单独作为任意客户端的身份凭证。参考：[Fetch 标准](https://fetch.spec.whatwg.org/)、[HTTP 字段](https://www.rfc-editor.org/rfc/rfc9110.html#name-http-fields)。

## 二、请求字段按用途记忆

| 类别         | 字段                                       | 实际作用与边界                               |
| ------------ | ------------------------------------------ | -------------------------------------------- |
| 内容协商     | Accept、Accept-Language、Accept-Encoding   | 表达可接受表示；压缩通常由浏览器与服务器协商 |
| 请求体       | Content-Type                               | 描述实体格式；无请求体不必机械添加           |
| 身份         | Authorization、Cookie                      | 承载凭据，仍需服务器验证与资源授权           |
| 来源         | Origin、Referer                            | 描述来源上下文，受浏览器策略影响             |
| 条件请求     | If-None-Match、If-Modified-Since、If-Match | 缓存验证或条件写入                           |
| 范围         | Range                                      | 选择表示的字节范围，不等于文件上传分片协议   |
| 缓存请求约束 | Cache-Control                              | 影响缓存复用，不自动清理所有缓存层           |

使用 FormData 上传时通常不要手写 `multipart/form-data`，由浏览器生成与 body 匹配的 boundary。JSON 请求应明确正确 Content-Type；跨源 JSON 或 Authorization 通常触发预检。`X-Requested-With` 不是所有现代 fetch 自动携带的“AJAX 标志”。

## 三、响应字段按消费方区分

| 类别         | 字段                                                   | 谁使用                                             |
| ------------ | ------------------------------------------------------ | -------------------------------------------------- |
| 表示         | Content-Type、Content-Encoding                         | 浏览器解码与应用解释                               |
| 下载         | Content-Disposition                                    | 浏览器或下载逻辑选择展示方式与文件名               |
| 长度与范围   | Content-Length、Content-Range、Accept-Ranges           | 消息处理、下载进度与续传                           |
| 缓存         | Cache-Control、ETag、Last-Modified、Age、Vary          | 浏览器与共享缓存                                   |
| 重定向与重试 | Location、Retry-After                                  | 客户端跳转或退避策略                               |
| 会话         | Set-Cookie                                             | 浏览器 Cookie 管理，页面 JS 无法直接读取此响应字段 |
| 跨源读取     | Access-Control-Allow-\*、Access-Control-Expose-Headers | 浏览器 CORS 检查                                   |
| 安全         | CSP、HSTS、Referrer-Policy、Permissions-Policy         | 浏览器对应安全策略                                 |
| 可观测性     | Server-Timing、业务 trace 字段                         | 性能分析与链路关联                                 |

响应体可能没有 Content-Length，也可能以压缩形式传输。JS 解压后读取的字节数不一定等于响应头长度，不能总用两者相除生成可信进度。

## 四、四组容易混淆的字段

**Content-Type 与 Content-Encoding**：前者说明表示是什么，后者说明传输前应用了哪种内容编码。例如 JSON 可使用 gzip 压缩；浏览器解压后应用仍解析 JSON。

**Cache-Control 与 Expires**：前者表达更丰富策略；存在适用的 max-age 等指令时优先按协议处理。准确语义见 [HTTP 缓存](../浏览器原理/缓存/HTTP缓存机制.md)。

**Allow 与 Access-Control-Allow-Methods**：Allow 表达资源支持的方法；后者服务于浏览器 CORS 预检，两者不是替代品。

**Transfer-Encoding 与流式读取**：HTTP/1.1 chunked 是传输编码；HTTP/2/3 通过各自帧承载消息，不沿用 chunked。fetch 的 ReadableStream chunk 也不等同于服务器业务消息，解析需要保留跨块残片。

## 五、跨域时哪些头能读

响应到达不等于 JS 可以访问所有头。CORS 允许列表与 expose 策略决定脚本可读范围，Set-Cookie 等禁用响应字段仍受限。凭据 CORS 请求要求明确允许源，不能用通配符混过去。

动态返回某个 Origin 的允许结果时，缓存维度要考虑 Origin，否则 CDN 可能把给一个来源的响应复用给另一个来源。完整请求过程见 [Web 安全与跨域](../跨域与安全/Web安全与跨域机制.md)。

## 六、复述练习

**问题：文件下载响应有 Content-Disposition，为什么 fetch 读不到？**

答案填写：

> （在此填写）
> 核对：跨源时可能缺少 expose；Network 面板可见与页面脚本可读是不同权限层。
