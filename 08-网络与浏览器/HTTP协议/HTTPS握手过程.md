# HTTPS 握手过程

> Updated: 2026-11-14，加厚原版：补混合加密总览、证书链校验、HSTS/preload、RTT 账本与 SNI/ECH；TLS 1.2/1.3 主体内容保留。协议无版本演进问题（TLS 1.3 = RFC 8446，2018）。
> 定位：TCP 层的握手见 [TCP基础详解](../网络协议/TCP基础详解.md)（RTT 账本在那有完整版）；HTTP/3 下 TLS 并入 QUIC 握手见 [HTTP2与HTTP3对比](../网络协议/HTTP2与HTTP3对比.md)；页面侧攻防见 [Web安全深入](../跨域与安全/Web安全深入.md)。

## 面试高频考点

- HTTPS 握手的完整流程？
- 为什么需要三个随机数来生成会话密钥？
- RSA 和 ECDHE 密钥交换的区别？什么是前向安全性？
- 浏览器怎么验证一张证书是真的？（证书链）
- HSTS 解决什么问题？

---

## 一、HTTPS = HTTP + TLS：混合加密的总览

理解握手前先明确"为什么要两套加密"：

| 加密方式 | 速度 | 密钥分发问题 | 用在哪 |
| --- | --- | --- | --- |
| 对称加密（AES-GCM/ChaCha20） | 快（千倍量级） | **密钥怎么安全发给对方？** | 握手完成后的全部应用数据 |
| 非对称加密（RSA/ECC） | 慢 | 无分发问题（公钥公开） | 只用来**协商对称密钥**（以及证书签名） |

HTTPS 的答案：**用非对称加密解决"对称密钥的分发"，之后所有数据走对称加密**。握手阶段干的就是这件事——在不可信信道上协商出只有双方知道的对称密钥。证书体系则回答"对面拿公钥的这台服务器，真的属于它声称的域名吗"。

---

## 二、基于 RSA 的 TLS 1.2 握手流程

### 1. Client Hello（客户端问候）

客户端发送支持的 TLS 版本、加密套件列表，以及一个随机数 `Client_Random`。

### 2. Server Hello（服务端问候）

服务端返回选择的 TLS 版本、确认使用的加密套件、证书（含公钥），以及一个随机数 `Server_Random`。

### 3. Client Key Exchange（客户端密钥交换）

客户端验证证书的合法性（CA 签名、有效期、域名匹配等），然后生成一个随机的 `Pre_Master_Secret`（预主密钥），使用服务端的公钥加密后发送给服务端。服务端用私钥解密得到 `Pre_Master_Secret`。

### 4. Session Key Generation（生成会话密钥）

双方都拥有了三个关键信息：`Client_Random`、`Server_Random` 和 `Pre_Master_Secret`。使用相同的伪随机函数（PRF）算法生成最终的 `Master_Secret`，进而衍生出对称加密的 `Session_Key`。

```
Master_Secret = PRF(Pre_Master_Secret, "master secret", Client_Random + Server_Random)
```

## 三、为什么需要三个随机数？

**防重放攻击：** `Client_Random` 和 `Server_Random` 每次握手都不同，保证每次生成的会话密钥都是独一无二的，防止攻击者截获旧的握手数据包进行重放。

**增加随机性：** 混合三个参数可以增加密钥的熵（随机性），提高破解难度。（单一随机源若质量差——如弱随机数生成器——三源混合能兜底。）

## 四、RSA vs ECDHE：前向安全

**RSA 的缺点：** 如果服务器的私钥泄露，攻击者可以解密之前捕获的所有历史流量（不具备前向安全性）——RSA 模式下预主密钥就是用公钥加密发给服务端的，私钥一丢、历史抓包全部可解。

**ECDHE 的区别：** 客户端不再直接发送预主密钥，而是双方交换 Diffie-Hellman 参数，各自在本地计算出 `Pre_Master_Secret`。密钥材料**从不离开各自机器**，即使私钥后续泄露，也无法反推之前的会话密钥（前向安全）。

现代 HTTPS（TLS 1.2 后期及 TLS 1.3）更推荐使用 ECDHE 密钥交换算法；TLS 1.3 直接**移除了 RSA 密钥交换**，只留（EC）DHE 系——前向安全成为强制。

## 五、TLS 1.3 的改进（面试加分项）

TLS 1.3（RFC 8446，2018 年）相比 TLS 1.2 有以下重大改进：

### 1-RTT 握手（减少一个往返）

```
TLS 1.2 握手：需要 2-RTT（2 次往返）
  Client → Server: Client Hello
  Server → Client: Server Hello + 证书 + Server Hello Done
  Client → Server: 密钥交换 + Change Cipher + Finished
  Server → Client: Change Cipher + Finished
  （共 2 个往返才能开始传数据）

TLS 1.3 握手：只需 1-RTT（1 次往返）
  Client → Server: Client Hello（含密钥共享参数 key_share：赌定常用椭圆曲线，直接带上参数）
  Server → Client: Server Hello + 证书 + Finished（直接合并）
  → 第一次握手后即可发送应用数据
```

提速的关键：**密钥交换参数随 ClientHello 一起发**——原 TLS 1.2 的独立 Key Exchange 报文消失，一轮往返完成全部协商。若服务端不支持客户端预带的曲线，需要一轮 HelloRetryRequest（退化为 2-RTT），所以客户端常带多条 key_share。

### 0-RTT 会话恢复（重连时零延迟）

```
TLS 1.3 的 0-RTT 模式：
  首次连接后，服务器颁发 Session Ticket
  下次连接时，客户端在第一个包里就携带应用数据（0-RTT Data）

  优点：完全消除握手延迟
  缺点：0-RTT 数据不具备前向安全性，且可能受重放攻击
        → 一般只用于幂等请求（GET），不用于 POST
```

### 废弃不安全的密码套件

| 废弃的算法     | 原因                   |
| -------------- | ---------------------- |
| RSA 密钥交换   | 不具备前向安全性       |
| RC4、DES、3DES | 已被破解的对称加密算法 |
| MD5、SHA-1     | 哈希碰撞漏洞           |
| CBC 模式       | 易受 BEAST/POODLE 攻击 |

TLS 1.3 只支持少数密码套件，全部基于 ECDHE + AEAD（AES-GCM 或 ChaCha20-Poly1305）。

### 总结对比

| 特性         | TLS 1.2                | TLS 1.3                |
| ------------ | ---------------------- | ---------------------- |
| 握手往返次数 | 2-RTT                  | 1-RTT（0-RTT 可选）    |
| 前向安全性   | 可选（取决于密码套件） | 强制（ECDHE）          |
| 支持算法数量 | 多（含不安全算法）     | 少（只保留安全算法）   |
| 加密开始时机 | 握手结束后             | ServerHello 本身仍明文，从 EncryptedExtensions 起全部密文 |

---

## 六、证书链校验：浏览器怎么确认"这张证书是真的"

### 6.1 链式信任模型

浏览器不认识全世界每一张证书，它只内置一份**受信任的根 CA 公钥库**（OS/浏览器分发）。站点证书的验证是一条链：

```text
叶子证书（example.com）          ← 由中间 CA 签发
   ↑ 验证签名
中间 CA 证书                     ← 由根 CA 签发（服务器要把它一起下发）
   ↑ 验证签名
根 CA（自签名，浏览器内置信任）  ← 信任锚，验证到此为止
```

**逐级验证**：用上一级的公钥验下一级的签名；每一级都要检查有效期、域名匹配（SAN 扩展里的 DNS 名）、用途约束（Basic Constraints：中间 CA 必须带 `CA:TRUE`，否则不能签发下级）。

### 6.2 吊销与透明度

- **CRL / OCSP**：证书私钥泄露后要能"作废"。OCSP 实时查询慢且隐私差，主流方案是 **OCSP Stapling**——服务器定期从 CA 取签好的吊销状态，握手时随证书一并"钉"给客户端（浏览器不用单独查询）；
- **Certificate Transparency（CT）**：所有公开签发的证书必须进入公开日志，浏览器拒收无 CT 证明的证书——防止 CA 偷偷给"example.com"乱签证书。

### 6.3 经典坑：中间证书缺失

服务器只发了叶子证书、没带中间 CA：**桌面浏览器通常能靠 AIA 补拉或缓存救回来，安卓老系统/部分客户端直接报"证书不可信"**。解法是服务器配置 fullchain（叶子 + 中间链），可用 `openssl s_client -connect host:443` 验证下发的链是否完整。

---

## 七、HSTS：把"降级攻击"堵死

### 7.1 它解决什么问题

用户在地址栏输入 `example.com`（默认 http://），第一个请求走明文——中间人可以**拦截这个请求并转发到自己的钓鱼服务器**（SSL 剥离 / SSL stripping），用户全程无感。靠服务端 301 跳 https 挡不住这"第一次明文请求"。

### 7.2 机制

```http
Strict-Transport-Security: max-age=31536000; includeSubDomains; preload
```

- 浏览器**记住**这个声明：`max-age` 秒内，对该域名的一切请求**强制走 https**，且**拒绝用户点击"继续访问"跳过证书警告**；
- `includeSubDomains`：覆盖所有子域；
- `preload`：申请加入 Chromium 维护的**内置 HSTS 预加载清单**——首次访问之前（清单随浏览器分发）就已强制 https，连第一个明文请求都不存在。

### 7.3 HSTS 的代价（坑）

HSTS 是**单向门**：一旦浏览器记下长 max-age，这个域名的 https 证书出问题时用户无法降级访问。所以：先确保整站 https + 所有子域证书齐全，再上 `includeSubDomains`；申请 preload 前用官方检查器验证；测试环境域名别配长 max-age。

---

## 八、RTT 账本：握手成本与前端的关系

一个 HTTPS 连接在"发出第一个 HTTP 请求"之前的固定开销：

```text
TCP 三次握手   1-RTT
TLS 1.2       2-RTT   → 共 3-RTT
TLS 1.3       1-RTT   → 共 2-RTT
TLS 1.3 + 会话复用（session ticket）: 1-RTT 恢复握手；配合 0-RTT 甚至首包带数据
QUIC（HTTP/3）: 传输握手与 TLS 1.3 合并，共 1-RTT；复用 0-RTT
```

落地点：`<link rel="preconnect">` 提前并行做 DNS + TCP + TLS（详见 [TCP基础详解](../网络协议/TCP基础详解.md) 第五节与 [资源加载优先级与预取策略](../性能优化/资源加载优先级与预取策略.md)）；CDN 就近边缘节点把 RTT 本身压小。

---

## 九、握手扩展面：ALPN、mTLS、国密与 SNI/ECH

- **ALPN（应用层协议协商）**：ClientHello 带上支持的应用协议列表（`h2`、`http/1.1`），ServerHello 选定一个——**HTTP/2 就是通过 ALPN 协商出来的**（h2c 明文协商通道已被废弃，升级到 h2 基本都走 TLS+ALPN）。排查"为什么没走 HTTP/2"时先看 ALPN 是否被中间设备剥离；
- **mTLS（双向 TLS）**：不只服务器出示证书，客户端也要出示证书供服务端验证——内部服务间调用、BFF/网关的零信任认证常用；浏览器侧少见（企业证书环境除外），多为服务间通信；
- **国密 TLS（TLCP，GB/T 38636）**：SM2（签名/密钥交换）+ SM3（哈希）+ SM4（对称加密）套件，国内金融/政务合规场景的硬要求；Nginx/Tengine 等有国密双证书适配方案——对外公网站点通常仍是标准 TLS，合规域内才涉及；
- **SNI（Server Name Indication）**：ClientHello 里明文携带要访问的域名（同一 IP 托多证书的刚需）。代价：中间设备能看到你访问**哪个域名**（虽然看不到内容）；
- **ECH（Encrypted Client Hello）**：把 SNI 加密进 ClientHello，外层只暴露一个"掩护域名"。由 CDN/服务商支持（需 DNS 侧发布 ECH 配置），浏览器侧 Chromium 系已支持——**部署状态在演进，落地前查当前支持面**。

---

## 十、坑表

| 坑 | 原因 | 解法 |
| --- | --- | --- |
| **安卓老设备报证书不可信，桌面正常** | 服务器没下发中间证书（链不完整） | 服务端配置 fullchain；`openssl s_client` 验证 |
| **HSTS 配了回不去** | 单向门：max-age 期内无法降级 http | 先全站 https（含子域）再上 HSTS；max-age 从短到长灰度 |
| **0-RTT 数据被重放** | 0-RTT 无前向安全、无防重放保证 | 服务端拒绝 0-RTT 承载非幂等请求（POST/PUT） |
| **页面资源部分 http 报 Mixed Content** | https 页面引用 http 资源被浏览器拦截（被动资源警告/主动资源直接拦） | 全资源 https；`upgrade-insecure-requests` CSP 兜底（见 Web 安全篇 CSP） |
| **私钥泄露只换证书没吊销旧的** | 旧证书在有效期内仍被信任 | 泄露即走 CA 吊销（OCSP 生效）；换密钥对而非仅重签 |
| **OCSP 查询拖慢握手/隐私泄露** | 浏览器实时查询 CA | 启用 OCSP Stapling（服务端代查并随握手下发） |
| **证书到期忘了续** | 手工续期流程不可靠 | ACME 自动续期（Let's Encrypt 类）+ 到期监控告警 |
| **同一 IP 多站点握手选错证书** | SNI 依赖明文域名路由 | 确认 SNI 配置；启用 ECH 时注意 CDN 侧配套 |

---

## 十一、面试口径

**问：HTTPS 握手流程？**
> TLS 1.2（RSA 模式）：ClientHello（随机数+套件）→ ServerHello（随机数+证书）→ 客户端验证书后生成预主密钥、公钥加密发送 → 双方用三随机数派生会话密钥 → 之后全部对称加密。现代部署几乎都是 ECDHE：双方交换 DH 参数各自本地算出密钥材料，具备前向安全。

**问：为什么三个随机数？**
> 两个随机数保证每次会话密钥唯一（防重放），三者混合提高熵（弱随机源兜底）。

**问：证书链怎么验证？**
> 浏览器只信任内置根 CA；站点证书逐级向上验签名（每级同时查有效期/SAN 域名/CA 约束），到根为止。吊销走 OCSP（配 Stapling 免实时查询），公开证书强制进 CT 日志。常见事故是服务器漏发中间证书——桌面能救、移动端挂。

**问：HSTS 是什么？**
> 响应头声明期内强制 https 且禁止跳过证书警告，堵住"首个明文请求被剥离劫持"的口子；`preload` 进浏览器内置清单后连首次访问都强制 https。代价是单向门，需先保证全站及子域证书完备。

**问：TLS 1.3 快在哪？**
> 密钥交换参数随 ClientHello 直发（1-RTT 完成），会话恢复 0-RTT；砍掉全部不安全套件、前向安全强制化；QUIC 进一步把 TLS 握手并入传输层握手（1-RTT 建连）。

---

## 十二、相关链接

- [TCP基础详解](../网络协议/TCP基础详解.md) — TLS 之下的传输层握手与 RTT 账本
- [HTTP2与HTTP3对比](../网络协议/HTTP2与HTTP3对比.md) — QUIC 如何收编 TLS
- [Web安全深入](../跨域与安全/Web安全深入.md) — 中间人、混合内容与 CSP
- [CDN原理与应用](./CDN原理与应用.md) — 边缘节点与证书分发
- MDN：https://developer.mozilla.org/docs/Web/HTTP/Headers/Strict-Transport-Security
