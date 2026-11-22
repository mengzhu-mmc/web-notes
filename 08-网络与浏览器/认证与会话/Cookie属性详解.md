# Cookie属性详解

Cookie 是浏览器管理的一组键值及附加属性。理解它要分别回答：能否接受设置、哪些请求会携带、脚本能否读取、什么时候过期。身份方案与刷新状态机见[Token 主干](./Token机制详解.md)，同源/同站区别见[Web 安全](../跨域与安全/Web安全与跨域机制.md)。

## 一、一次 Cookie 的生命周期

```text
响应 Set-Cookie → 浏览器检查域、前缀、安全与隐私策略 → 存储
后续请求 → 匹配域/路径/安全传输/同站及凭据策略 → 生成 Cookie 头
过期或收到匹配的删除指令 → 移除
```

`Set-Cookie` 是响应字段，前端脚本不能通过普通 fetch 的响应头读取它；加入 `Access-Control-Expose-Headers` 也不能解除这个限制。`HttpOnly` Cookie 虽不向脚本暴露，仍可随 fetch/XHR 请求发送。参考：[MDN Set-Cookie](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Set-Cookie)、[Fetch 标准](https://fetch.spec.whatwg.org/)。

## 二、Domain 与 Path 是发送范围，不是权限边界

| 配置                 | 浏览器行为                        | 需要记住的边界                               |
| -------------------- | --------------------------------- | -------------------------------------------- |
| 省略 Domain          | host-only，仅匹配设置它的主机     | 通常是会话 Cookie 的更小作用域               |
| `Domain=example.com` | 匹配该域及符合规则的子域          | 前导点没有额外能力；扩大到子域会扩大信任范围 |
| 省略 Path            | 从设置响应的 URL 路径计算默认路径 | 并非总是 `/`                                 |
| `Path=/api`          | 匹配规定的路径范围                | 不是阻止同源脚本访问数据的安全隔离           |

一个域不能为无关域或公共后缀任意种 Cookie。是否能跨子域共享也不等于完整 SSO：会话验证、子域接管风险、注销一致性仍需设计。Cookie 不按端口隔离，不能把不同端口当作 Cookie 的安全分区。

删除时要匹配原 Cookie 的名称、Domain/host-only 与 Path 等存储身份；同名不同路径可以共存。只发送同名的 `Max-Age=0`，路径不对可能删不到实际使用的那一项。参考：[Cookie 使用指南](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/Cookies)、[Set-Cookie 属性](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Set-Cookie)。

## 三、过期时间与浏览器会话恢复

`Max-Age` 是秒数，`Expires` 是绝对日期；两者同时存在时优先使用 Max-Age。省略两者形成会话 Cookie，但浏览器的会话恢复可能恢复它，所以“关浏览器就一定退出登录”不成立。服务端仍需检查会话自身的有效期，不能只依赖浏览器删除。

示例中的值均为占位符：

```http
Set-Cookie: __Host-session=<SESSION_VALUE>; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=3600
```

主机会话可使用 `__Host-` 前缀：要求 Secure、Path=/ 且不能设置 Domain，限制 Cookie 被扩大作用域。前缀检查依赖浏览器支持，服务器仍需验证会话；不存在一行配置适合所有登录与嵌入场景。

## 四、HttpOnly、Secure 与 SameSite 各挡住什么

| 属性     | 主要作用                           | 挡不住什么                         |
| -------- | ---------------------------------- | ---------------------------------- |
| HttpOnly | 限制脚本直接读取 Cookie            | XSS 借浏览器发已认证请求、篡改页面 |
| Secure   | 限制安全传输，localhost 有特定例外 | 服务器泄露、错误授权、恶意脚本操作 |
| SameSite | 根据同站上下文限制发送             | 所有 CSRF、同站恶意子域、XSS       |

SameSite 判断的是站点，不是 origin；同站子域可以跨源。`Lax` 通常允许符合条件的顶层安全方法导航，不允许普通跨站子资源请求等同使用；GET 不应执行危险写操作。`Strict` 更严格但可能影响外链进入后的登录体验。`None` 需要 Secure，也只是允许跨站发送的必要条件，第三方 Cookie 限制等策略仍可能阻止。

不要将“未写 SameSite”与“显式 Lax”完全等同：浏览器默认政策可能包含新近设置 Cookie 的兼容例外。配置应明确，兼容性按目标浏览器验证。`Partitioned` 将 Cookie 按顶层站点分区，要求 Secure；它解决存储隔离问题，不让第三方 Cookie 自动获得跨所有站点的共享身份。

参考：[MDN 属性与前缀](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Set-Cookie)、[CSRF 防护](https://developer.mozilla.org/en-US/docs/Web/Security/Attacks/CSRF)。

## 五、跨源 fetch 要逐层排查

对于从页面向跨源 API 的 Cookie 请求，至少检查：

1. fetch 是否设置合适的 `credentials`，服务端是否按凭据模式返回精确 origin 和允许凭据字段。
2. Cookie 自己的 Domain、Path、Secure、SameSite 是否匹配。
3. 浏览器是否因第三方 Cookie、分区或用户策略阻止发送/设置。
4. 服务端是否接受该会话，Cookie 是否过期或已撤销。

CORS 决定脚本读取跨源响应的权限，不能代替 Cookie 发送规则；请求发出但脚本读不到响应，与请求没带 Cookie 是不同问题。使用 DevTools 的 Network、Cookies/Issues 记录拒绝原因，日志中只记录是否存在与失败类别，不复制 Cookie 值。

## 六、自测

**问题：为什么设置 HttpOnly 后，页面里的 XSS 仍可能执行转账请求？**

答案填写：

> （在此填写）
> 核对：HttpOnly 阻止直接读取；恶意脚本仍运行在受害页面内，浏览器可能自动附带会话，服务端仍需授权与业务防护。

**练习：Cookie 设置在 `/auth/login` 且省略 Path，再请求 `/api/orders`。写出预期发送结果及如何验证。**

答案填写：

> （在此填写默认路径推导、浏览器证据与修正方案）
