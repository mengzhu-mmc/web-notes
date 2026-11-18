# Node.js 24 与 26 LTS 新特性

> 复核于 2026-11-05 | 来源：[Node 24 发布公告](https://nodejs.org/en/blog/release/v24.0.0)、[Node 26 发布公告](https://nodejs.org/en/blog/release/v26.0.0)、NodeSource
>
> 衔接：Node 22 的特性（require(esm) 雏形、内置 fetch、node:test）见 [Node.js现代特性与新API](./Node.js现代特性与新API.md)，本文覆盖其后的两个 LTS 版本线。

## 版本时间线速查

| 版本 | 发布 | 进 LTS | 状态（2026-11） |
| --- | --- | --- | --- |
| Node 24（Krypton） | 2025-04 | 2025-10 | 当前维护主力 LTS |
| Node 25 | 2025-10 | — | 过渡 Current，已被 26 取代 |
| Node 26 | 2026-05 | 2026-10 | **最新 LTS** |

> [!NOTE]
> 选型口径：生产环境直接上 Node 24 或 26 LTS；只有需要 Temporal 默认启用才必须 26。Node 22 的维护期到 2027-04，存量项目不必恐慌升级。

---

## 一、Node 24 LTS（Krypton）核心特性

### 1. `node:sqlite` — 内置 SQLite，零依赖起服务

Node 终于自带数据库。`DatabaseSync` 是同步 API，适合脚本、CLI、小型服务的持久化：

```js
import { DatabaseSync } from "node:sqlite";

// 文件不存在会自动创建；":memory:" 则是纯内存库（测试场景常用）
const db = new DatabaseSync("app.db");

// 建表与写入：? 是参数占位符，值走 prepared statement，防 SQL 注入
db.exec("CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY, name TEXT)");
const insert = db.prepare("INSERT INTO users (name) VALUES (?)");
insert.run("mengzhu");

const row = db.prepare("SELECT * FROM users WHERE id = ?").get(1);
console.log(row); // { id: 1, name: "mengzhu" }
```

> [!NOTE]
> 什么时候用它，什么时候还用 better-sqlite3：`node:sqlite` 是同步阻塞 API 且性能略逊，单机脚本/配置存储/原型验证首选；高并发写密集场景仍选原生驱动或真正的数据库。它最大的价值是**删除了一整个 native 编译依赖**（跨平台 CI 不再为 better-sqlite3 编译挂掉）。

### 2. TypeScript 类型剥离转正 — 直接跑 `.ts`

```bash
# 无需 tsx / ts-node / 编译步骤，直接运行
node server.ts
```

原理是**类型剥离**（type stripping）：运行时只删掉类型标注，不做任何转换。这带来一个关键约束——**不能使用任何"需要生成新代码"的 TS 语法**：

| 能直接用 | 不能直接用（Node 26 起彻底移除转换支持） |
| --- | --- |
| 类型标注、interface、type | `enum` |
| 泛型、as 断言、satisfies | 命名空间 `namespace` |
| 参数类型、返回值类型 | 构造函数参数属性 `constructor(private x)` |

> [!NOTE]
> 这与 TypeScript 5.8 的 `--erasableSyntaxOnly` 是同一个方向：TS 官方提供了把"不可剥离语法"在编译期报错的开关，让同一份代码既能在 Node 直接跑，也能过 CI 检查。详见 [TypeScript5.4-5.9新特性补档](../03-TypeScript/TypeScript5.4-5.9新特性补档.md)。

### 3. 权限模型转正 — `--permission`

```bash
# 进程只能读 ./assets、不能碰网络：默认全禁，再逐项放行
node --permission --allow-fs-read=./assets server.js
```

核心 flag：`--allow-fs-read` / `--allow-fs-write` / `--allow-child-process` / `--allow-worker`。不指定的能力默认拒绝。跑第三方构建插件、处理不可信输入的进程建议默认带上，属于纵深防御（不是替代沙箱/容器）。

### 4. 其余值得知道的

- **npm 11 + V8 13.6**：新语法能力随 V8 到位
- **AsyncLocalStorage 开销优化**：WebStreams/Undici 内部链路默认用它，请求级上下文（traceId、租户ID）传递更便宜，对高 QPS 服务是实打实的收益
- **`process.execve`**（v24.4+）：进程原地替换， supervisor 类工具不再需要多包一层进程
- **`node --run <script>`**：直接用 package.json 的 scripts，省去 npm 的启动开销，CI 里冷启动明显更快

---

## 二、Node 26 LTS — Temporal 时代

### 1. Temporal 默认启用（头条特性）

```js
// 无需任何 flag 或 polyfill
const now = Temporal.Now.zonedDateTimeISO("Asia/Shanghai");
now.toString(); // 2026-11-05T14:30:00+08:00[Asia/Shanghai]

// 月末运算不再"溢出"：Date 的 setMonth(1) 会把 3月31日 变成 3月3日，
// Temporal 的日历运算遵循真实日历
const endOfMonth = Temporal.PlainDate.from("2026-01-31").add({ months: 1 });
endOfMonth.toString(); // 2026-02-28（自动收敛到月末）
```

> [!WARNING]
> Temporal 的标准版次是 **ES2027**（Stage 4 达成但没赶上 ES2026 定稿截止），引擎早已实现。写文章/面试答题时说"ES2027 标准、引擎可用"最准确。

### 2. `require(esm)` 完全默认

Node 22.12 起默认支持在 CJS 里 `require()` 一个 ESM 模块，Node 24/26 延续并完善。意义在于：**迁移期项目里 CJS 和 ESM 可以互相调用**，历史上"两套模块体系互不兼容"的最大迁移阻力消失。

### 3. 其余

- V8 14.6：随之上线的还有 ES2026 的 `Iterator.concat()` 等新 API
- `--experimental-transform-types` 被移除：enum、命名空间、参数属性**彻底不可用**，存量代码用 `--erasableSyntaxOnly` 提前排雷
- Undici / `NODE_MODULE_VERSION` 大版本更新：原生插件需要重新编译

---

## 三、面试速答

- **Node 24 最实用的三个特性？** 内置 SQLite（零依赖持久化）、TS 类型剥离转正（去构建步骤）、权限模型转正（安全加固）
- **type stripping 的限制是什么？为什么？** 只删类型不生成代码，所以 enum/namespace/参数属性这类"会产生运行时代码"的语法不支持——这也是 Node 26 移除 transform-types 后的唯一路径
- **Temporal 和 Date 的核心区别？** 不可变（操作返回新值）、时区显式化（PlainDateTime / ZonedDateTime 分离）、日历感知运算（月末不溢出）、时长用 Duration 类型而不是毫秒手算
- **require(esm) 的意义？** 模块体系互操作的标准化，让 CJS → ESM 迁移可以逐文件进行而不是一次性重写

## 相关笔记

- [Node.js现代特性与新API](./Node.js现代特性与新API.md) — Node 22 及更早的现代特性
- [Node.js事件循环详解](./Node.js事件循环详解.md)
- [Node应用部署与进程守护](./05-生产运维/Node应用部署与进程守护.md)
