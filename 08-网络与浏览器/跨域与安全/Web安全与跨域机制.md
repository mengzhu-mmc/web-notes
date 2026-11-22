# Web安全与跨域机制

本篇集中维护同源策略、CORS、Cookie、XSS、CSRF 和浏览器防护策略。安全控制必须对应具体边界：谁能发请求、谁能读取响应、谁被允许操作资源，是三个不同问题。

## 一、同源、同站与授权

同源通常比较协议、主机和端口；同站在 Cookie 等语境下围绕 scheme 与可注册域判断，还受公共后缀规则影响。两个子域可以同站但跨源，所以 SameSite Cookie 不等于只允许同源请求。

浏览器同源策略主要限制跨源脚本读取与访问，不禁止所有跨源发送。服务器授权则判断调用者是否可执行操作；非浏览器客户端不受浏览器 CORS 读取约束，CORS 不能代替身份与资源权限检查。参考：[同源策略](https://developer.mozilla.org/en-US/docs/Web/Security/Same-origin_policy)、[Fetch 标准](https://fetch.spec.whatwg.org/)。

## 二、CORS 从一次 JSON 请求看起

前端跨源 POST JSON 往往需要预检。浏览器先发 OPTIONS，说明 Origin、预期方法和非安全列出的字段；服务器允许后，浏览器再发实际请求。预检响应是浏览器的权限依据，不是业务请求已经成功。

```http
OPTIONS /profile HTTP/1.1
Origin: https://app.example.com
Access-Control-Request-Method: POST
Access-Control-Request-Headers: content-type
```

```http
HTTP/1.1 204 No Content
Access-Control-Allow-Origin: https://app.example.com
Access-Control-Allow-Methods: POST
Access-Control-Allow-Headers: Content-Type
Access-Control-Allow-Credentials: true
Vary: Origin
```

实际响应也需包含适用的允许来源及凭据字段。动态回显 Origin 前必须经过允许列表匹配；不能对任何传入 Origin 一概反射。凭据请求不能用 `Access-Control-Allow-Origin: *`；`Access-Control-Allow-Credentials` 的允许值是 `true`，不允许时省略，而不是写 `false` 当另一种开关。参考：[MDN CORS](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/CORS)。

### 哪些请求不预检

符合方法、字段和 Content-Type 等安全列出条件的请求可直接发送，例如满足条件的 GET 或表单 POST。自定义 Authorization 字段、JSON Content-Type 等通常会触发预检。不能只按“GET 不预检、POST 预检”分类。

预检通常不携带用户凭据，因此不能要求 OPTIONS 先带业务 Cookie 才允许继续。预检缓存是独立机制，`Access-Control-Max-Age` 还受浏览器上限影响；它不是普通资源的 Cache-Control 缓存。

### 请求成功，JS 却读不到

服务器可能已经处理了实际请求，只因响应 CORS 字段不符合要求而被浏览器屏蔽给 JS。`fetch` 的 `mode: "no-cors"` 不是修复，它限制请求并返回不可读的 opaque 响应。反向代理可以在受控服务端转发，开发代理则不会自动解决生产配置。

读取跨源自定义响应头还需 `Access-Control-Expose-Headers`；`Set-Cookie` 属于浏览器受限响应字段，不能靠 expose 开放给页面 JS。

## 三、Cookie、credentials 与 SameSite 要同时判断

`fetch` 的 credentials 模式决定请求如何处理凭据；跨源 Cookie 请求常需 `include`。但是否真发送 Cookie，还取决于 Domain、Path、Secure、SameSite、有效期、浏览器隐私策略和上下文。

HttpOnly 防止脚本直接读取相关 Cookie，不会阻止 XSS 以受害者身份发请求或读取页面数据。Secure 约束传输，SameSite 约束跨站携带情形，三者防护目标不同。第三方 Cookie 政策还可能让一份“CORS 配对正确”的配置依然无法维持登录。

具体属性见 [Cookie 属性](../认证与会话/Cookie属性详解.md)。不要把 Cookie、Session 和 JWT 当同一层的互斥替代：Cookie 是浏览器存储与传输机制，Session 是会话管理方式，JWT 是令牌格式。

## 四、XSS：防止数据进入可执行上下文

存储型、反射型描述数据如何抵达页面，DOM 型强调客户端危险处理路径；它们不是完全互斥的三种数学分类。防护重点是数据最终进入 HTML 文本、属性、URL、CSS 还是脚本上下文。

- 普通文本优先 `textContent` 或框架文本插值。
- HTML 富文本使用维护中的清洗库与明确允许策略，不能靠手写几个 replace 全面防护。
- URL 要限制协议和目标语义，HTML 转义不能阻止危险 URL。
- `dangerouslySetInnerHTML`、动态脚本和字符串执行是显式边界；React 默认转义普通文本不代表应用整体免疫 XSS。

HttpOnly 和 CSP 是纵深防御，不修复根本注入点。前端哈希密码也不替代 TLS 和服务器密码存储；可重放的哈希本身仍可能成为凭据。参考：[MDN XSS 防护](https://developer.mozilla.org/en-US/docs/Web/Security/Attacks/XSS)。

## 五、CSRF：浏览器自动携带身份的副作用

攻击者不必读到响应，只需诱导浏览器带着既有身份执行写操作。因此 CORS 读取限制不能独自防 CSRF。防护通常结合：安全方法不做写入、CSRF token、Origin/Referer 校验、SameSite 和必要的重新认证。

token 应绑定会话或采用经过设计的签名双重提交方案；仅比较任意可注入 Cookie 与请求参数的朴素 double-submit 不够稳妥。Origin/Referer 缺失时应有明确策略，而非一律放行。XSS 若能在目标源执行脚本，会显著削弱这些防线，所以两类问题要共同治理。参考：[MDN CSRF 防护](https://developer.mozilla.org/en-US/docs/Web/Security/Attacks/CSRF)。

## 六、响应策略分别控制什么

| 策略               | 防护目标                   | 边界                               |
| ------------------ | -------------------------- | ---------------------------------- |
| CSP                | 脚本/资源来源与执行约束    | 错误允许策略仍会失效               |
| Trusted Types      | 限定危险注入点接收的值类型 | 策略必须真正清洗或校验             |
| `frame-ancestors`  | 谁能嵌入当前页面           | 需要响应头，不能依赖 meta 等价实现 |
| X-Frame-Options    | 兼容性嵌入限制             | 不再推荐 ALLOW-FROM                |
| Permissions-Policy | 页面和嵌入内容的能力使用   | 支持程度与具体指令有关             |
| Referrer-Policy    | 导航/请求泄露多少来源信息  | 不是认证机制                       |
| HSTS               | 后续请求强制 HTTPS 等策略  | 不替代证书验证                     |

CSP nonce 应按响应生成不可预测值并与对应脚本一致，不能复制教程常量长期使用。先用 Report-Only 评估影响，再部署实际策略；报告端点也要管理噪声与敏感数据。

Trusted Types 只证明值经过指定策略，不证明策略一定安全。React 19.3 的兼容改进是正确传递可信类型对象，不是自动清洗器。点击劫持优先由 frame-ancestors/X-Frame-Options 管理，脚本“跳出 iframe”不能作为唯一方案。参考：[CSP](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/CSP)、[React 19.3](https://react.dev/blog/2026/09/09/react-19-3)。

## 七、把认证、数据和供应链放进同一边界图

客户端不能持有服务端秘密，构建注入的变量也不是秘密保险箱。Server Function、普通 API 和 WebSocket 消息都需服务器鉴权；SQL 参数化在服务器执行，不由前端字符串转义解决。

依赖安装、构建脚本和 CI Action 都可能执行代码。升级要核对来源、版本和变更；部署权限与不可信 PR 隔离，见 [流水线安全](../../09-工程化/GitHub-Actions前端流水线实战.md)。

## 八、排障与自测

| 现象                             | 先查                                                        |
| -------------------------------- | ----------------------------------------------------------- |
| OPTIONS 401，实际请求没发        | 网关是否错误要求预检携带登录凭据                            |
| 请求在服务端成功，前端 TypeError | 实际响应 CORS 字段、网络与 TLS；JS 错误本身无法区分所有原因 |
| CORS 都正确，Cookie 仍不带       | credentials、SameSite、Secure、域路径、浏览器策略           |
| 响应头 Network 可见但 JS 读不到  | expose 列表与禁用响应字段                                   |
| 设置 HttpOnly 后仍可被冒用       | XSS 是否在同源发起带 Cookie 请求                            |

**问题：为什么同站可以跨源，为什么 CORS 不能代替 CSRF 防护？**

答案填写：

> （在此填写）
