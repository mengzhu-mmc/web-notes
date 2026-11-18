# Next.js 16：App Router 渲染模型与缓存模型

> Updated: 2026-11-14，基于 Next 16（2025-10 发布）与 **16.4 官方发布文（2026-10-06）**核对整理：Cache Components 的推荐口径、`use cache` 相关导出的稳定化均以官方 blog 原文为准；后续版本落地前再复核。
> 定位：App Router 的**机制层**——渲染模型、Server Actions、缓存模型演化、Turbopack。框架选型对比见 [Next.js与Nuxt.js对比](./Next.js与Nuxt.js对比.md)；React 侧底座见 [React18-19新特性与Server_Components](./React18-19新特性与Server_Components.md)、[React19.2实践心智模型](./React19.2实践心智模型.md)。

---

## 一、版本坐标（2026-11）

| 版本 | 时间 | 要点 |
| --- | --- | --- |
| Next 16 | 2025-10 | **Turbopack 成为 dev 与 build 的默认打包器**；**Cache Components**（显式缓存模型，`use cache` 指令）接管旧隐式缓存与 PPR 实验；`proxy.ts` 取代 `middleware.ts`；基于 React 19.2 |
| 16.x 线 | 2026 | **16.4（2026-10-06）**：官方宣布 Cache Components 为"每个 Next.js 应用的最佳选择"，**create-next-app 默认开启，Next 17 将成为默认**；`cacheLife`/`cacheTag` 等**去掉 `unstable_` 前缀转为稳定导出**；新增 `ensureStatic` / `navigation()` / `prefetch()`；lazy compilation、Turbopack 产物瘦身、React 19.3（View Transitions 稳定等，见 [技术雷达 2026Q3](../92-前端周报/技术雷达-2026Q3.md)） |
| Node 要求 | — | 最低 Node 20.9+，当前开发/部署建议 24/26 LTS |

一句话定位 Next 16：**把"框架替你偷偷缓存"改成"你显式声明缓存"**（Cache Components），并把打包器世代交接给 Turbopack。

---

## 二、App Router 渲染模型：默认服务端，"use client" 是边界不是属性

### 2.1 两类组件与边界规则

- **Server Components（默认）**：只在服务端运行，可直接访问数据库/文件系统/密钥，产物不进 bundle——不用为数据获取写 API 层。
- **Client Components**：需要交互（state/事件/浏览器 API）的组件，文件顶部加 `'use client'`。

**最容易被误解的一点**：`'use client'` 不是"这个文件是客户端组件"，而是**"从这个文件开始，往下引用的所有模块都进入客户端边界"**——它是边界入口声明。一个 `'use client'` 组件 import 的工具函数、子组件全部被打进客户端 bundle，哪怕它们本可以在服务端跑。

### 2.2 组合套路：服务端拿数据，客户端管交互

```tsx
// app/users/page.tsx —— 服务端组件（默认）：直接拿数据
import { UserList } from './UserList';        // 客户端边界组件

export default async function Page() {
  const users = await db.user.findMany();     // 直接查库：不需要 API 中转
  return <UserList users={users} />;          // 传给客户端组件的是序列化后的 props
}
```

```tsx
// app/users/UserList.tsx —— 需要交互（选中/过滤），声明客户端边界
'use client';
export function UserList({ users }) {
  const [query, setQuery] = useState('');
  /* ...交互逻辑... */
}
```

**不可跨越的边界**：客户端组件不能 import 服务端模块（DB/密钥）；服务端组件不能使用 useState/事件/浏览器 API；props 跨边界必须可序列化（函数/类实例/Date 要走特定通道）。

---

## 三、Server Actions：从"写 API"到"直接调函数"

```ts
// app/actions.ts —— 'use server' 声明：导出的函数全部成为服务端端点
'use server';
import { db } from '@/lib/db';
import { revalidatePath } from 'next/cache';

export async function createPost(formData: FormData) {
  const title = String(formData.get('title'));
  await db.post.create({ data: { title } });
  revalidatePath('/posts');            // 告知路由缓存失效，客户端重新拉取
}
```

```tsx
// 服务端组件里直接用作 <form action>：JS 未加载时也能提交（渐进增强）
import { createPost } from '../actions';
export default function NewPostPage() {
  return (
    <form action={createPost}>
      <input name="title" />
      <button type="submit">发布</button>
    </form>
  );
}
```

三个本质点：

1. **RPC 语义**：客户端组件里 `import { createPost } from '../actions'` 再调用，运行时实际发一个 POST 到自动生成的端点——框架替你做了"函数 → HTTP 端点"的绑定与序列化；
2. **必须是 async 函数**，返回值必须可序列化；
3. **写操作后要显式失效缓存**（`revalidatePath`/`revalidateTag`，16 里新增 `updateTag`/`refresh`）——Server Actions 不会自动"刷新界面"。

---

## 四、缓存模型演化史（App Router 最混乱的部分，一张表理清）

| 世代 | 缓存哲学 | 具体行为 |
| --- | --- | --- |
| Next 13/14 | **默认全缓存** | `fetch` 默认进 Data Cache；路由默认静态生成（Full Route Cache）；客户端跳转缓存 Router Cache |
| Next 15 | **拨乱反正：默认不缓存** | `fetch` 默认不再缓存（`cache: 'no-store'` 语义）；路由默认动态渲染（GET Route Handler 也不再缓存）；Router Cache 仍会缓存跳转数据（可用 `staleTimes` 调） |
| Next 16 | **显式缓存（Cache Components）** | 缓存整体变成 opt-in：`cacheComponents: true` 后用 `use cache` 指令声明缓存什么、`cacheLife` 控制时长、`cacheTag` 打标签做失效；**旧的 `dynamic`/`revalidate`/`fetchCache` 路由导出进入废弃迁移清单** |

```tsx
// Cache Components 用法（Next 16）：
// ① 配置：next.config.ts 里开两个 flag（16.4 官方口径）——
//    cacheComponents: true + partialPrefetching: true（Partial Prefetching 已并入模型）
//    16.4 起 create-next-app 默认开启；Next 17 计划成为默认

// ② 组件级声明：整个组件的渲染结果被缓存
export default async function ProductList() {
  'use cache';
  const products = await db.product.findMany();
  return <ul>{/* ... */}</ul>;
}

// ③ 函数级声明 + 精细策略
// 16.4 起为稳定导出（16.0~16.3 时代要写 unstable_cacheLife / unstable_cacheTag）
import { cacheLife, cacheTag } from 'next/cache';

async function getRecommendations(userId: string) {
  'use cache';
  cacheLife('hours');            // 语义化时长档位（seconds/minutes/hours/days 或自定义 profile）
  cacheTag(`recs-${userId}`);    // 打标签：写操作后 revalidateTag(`recs-${userId}`) 精准失效
  return db.recommendations.find(userId);
}
```

**心智模型变化**（这一段是理解 16 的关键）：从"缓存是框架的默认行为，你要学会**关掉它**"（13/14 用 `no-store`/`dynamic = 'force-dynamic'` 关），变成"**不缓存是默认，你要声明哪里缓存**"。数据混合了静态和实时时不再需要整页二选一——静态部分 `use cache` 预渲染、动态部分流式注入（PPR 的思想在 16 里并入 Cache Components，不再是独立开关）。

---

## 五、Turbopack：默认化与 lazy compilation

- **Next 16 起 Turbopack 是 dev 和 build 的默认**（webpack 时代结束；Next 15.3 起曾以 `next build --turbopack` 过渡）；
- Rust 实现的增量架构：dev 冷启动与热更新大幅下降；
- **16.4 lazy compilation**：dev 阶段只编译当前实际进入的入口（类似 webpack 时代 lazy compilation 插件的思路），启动"全站可跑"的成本被推迟到真正访问时；
- 迁移注意：**webpack loader/自定义 plugin 不直接通用**，生态主流 loader 已有 Turbopack 适配，自研构建逻辑需按 Turbopack API 改写（坑表有对应条目）。

---

## 六、proxy.ts：middleware 的改名与语义校正

Next 16 把 `middleware.ts` 改名 **`proxy.ts`**：这个名字更诚实——它做的事本质是请求代理层（重写/重定向/请求头改写/A-B 分流/边缘鉴权前置）。迁移是**改名 + 语义等价**：默认导出函数签名不变，运行时仍跑在请求进入路由之前。旧 `middleware.ts` 文件名在 16 会产生弃用告警。

---

## 七、坑表

| 坑 | 原因 | 解法 |
| --- | --- | --- |
| **`params`/`searchParams` 直接当对象用报错** | Next 15 起两者是 **Promise**（为支持流式渲染，页面不用等参数确定） | `const { id } = await params`（服务端组件/Server Action）；客户端组件用 `use(params)` 解包 |
| **`'use cache'` 报指令无法识别** | 没开 `cacheComponents: true` | 先配 next.config（16.4 口径还需 `partialPrefetching: true`）再用指令；16.4 起 create-next-app 默认开启 |
| **fetch 结果和 14 时代不一样了** | 15 起 fetch 默认不缓存 | 要缓存走 `use cache`（组件/函数级）；个别 fetch 要缓存可在 options 里显式声明 |
| **升级 16 后构建警告 middleware 弃用** | 改名 proxy.ts | 文件改名 `proxy.ts`，逻辑不动 |
| **服务端组件里用了 useState/onClick 报错** | 服务端组件没有实例、不能有交互 | 交互部分拆成 `'use client'` 子组件（组合套路见第二节） |
| **客户端组件 import 了 db 模块** | 边界跨了：服务端代码进了客户端 bundle（或直接构建报错） | 数据获取放服务端组件，用 props 传序列化结果 |
| **Server Action 里更新了数据界面没刷新** | Action 不自动失效缓存 | `revalidatePath`/`revalidateTag`（或 16 的 `updateTag`/`refresh`）显式失效 |
| **跳转回来的页面是旧数据** | Router Cache 缓存了客户端路由数据 | 16 显式缓存模型下按 `cacheTag` 精准失效；或调 `staleTimes` 控制客户端缓存时长 |
| **自研 webpack loader 在 Turbopack 下不生效** | Turbopack 不兼容 webpack loader/plugin API | 换官方适配版或按 Turbopack API 重写；无法替代的构建逻辑评估留在 webpack（`next build --webpack` 过渡通道）或迁移 |

---

## 八、面试口径

**问：App Router 和 Pages Router 的本质区别？**
> 渲染模型从"整页客户端组件 + 数据获取约定（getServerSideProps）"变成"默认 Server Components + 组件树内直接取数 + 边界显式声明"；缓存从隐式走向显式（Cache Components）；布局不再整页刷新，嵌套布局独立保留。

**问：Next 15 和 16 在缓存上的区别？**
> 15 是"默认不缓存"——把 13/14 的隐式缓存反转，`fetch`、路由默认动态；16 是"显式缓存"——引入 Cache Components，用 `use cache`/`cacheLife`/`cacheTag` 在组件和函数级声明缓存与失效，旧的 `dynamic`/`revalidate` 路由导出进入废弃迁移。哲学上从"框架替你决定"变成"开发者显式声明"。

**问：Server Actions 是什么？**
> `'use server'` 模块导出的 async 函数被框架自动绑定为 HTTP 端点，客户端可以直接 import 调用，本质是框架托管的 RPC；配 `<form action>` 可实现无 JS 渐进增强。写操作后需要显式 revalidate 才会反映到缓存。

**问：Turbopack 为什么快？**
> Rust 实现 + 细粒度增量计算（函数级缓存持久化），dev 热更新只重算变更函数；16.4 加 lazy compilation，把"没访问的入口"的编译推迟到需要时。

---

## 九、相关链接

- [React18-19新特性与Server_Components](./React18-19新特性与Server_Components.md) — RSC 语义的地基
- [React19.2实践心智模型](./React19.2实践心智模型.md) — 16 所基于的 React 19.2 实操
- [React_SSR实现原理](./React_SSR实现原理.md) — 流式 SSR 与 hydrate 底层
- [Next.js与Nuxt.js对比](./Next.js与Nuxt.js对比.md) — 选型视角
- 官方：https://nextjs.org/blog/next-16-4 （16.x 线）；https://nextjs.org/docs
