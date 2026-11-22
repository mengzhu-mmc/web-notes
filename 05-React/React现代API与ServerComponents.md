# React现代API与ServerComponents

现代 React 的主线是把更新优先级、异步交互和服务端/客户端边界表达清楚。本文集中讲 Actions、资源读取、RSC 和 Server Functions；调度原理见 [渲染与并发](./React渲染原理与并发调度.md)，19.2/19.3 的交互能力见 [现代交互](./React现代交互与前沿能力.md)。

## 一、按解决的问题理解版本

React 18 引入现代根入口、自动批处理及并发能力；React 19 增强 Actions、表单、资源读取和 ref 使用。React 19.2/19.3 的能力地图统一维护在现代交互篇，避免各文档复制一份“最新版本表”。参考：[React 18](https://react.dev/blog/2022/03/29/react-v18)、[React 19](https://react.dev/blog/2024/12/05/react-19)。

并发不是多线程；Action 不是必须在服务器执行；Suspense 不是通用请求拦截器；RSC 也不等于 SSR。这四个区别是后续理解的前提。

## 二、Actions 把异步变更放入交互流程

React 中 Action 是参与异步更新流程的函数。表单可以通过 `action` 传函数，`useActionState` 连接前一次结果、当前提交和 pending 状态。它可以调用普通 HTTP 接口，也可以调用框架提供的 Server Function。

```tsx
"use client";
import { useActionState } from "react";

type Result = { ok: boolean; message: string };
const initial: Result = { ok: false, message: "" };

async function saveProfile(_previous: Result, form: FormData): Promise<Result> {
  const raw = form.get("displayName");
  if (typeof raw !== "string" || raw.trim().length < 2) {
    return { ok: false, message: "名称至少两个字符" };
  }
  try {
    const response = await fetch("/api/profile", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ displayName: raw.trim() }),
    });
    if (!response.ok) return { ok: false, message: "保存失败，请重试" };
    return { ok: true, message: "已保存" };
  } catch {
    return { ok: false, message: "网络异常，请稍后重试" };
  }
}

export function ProfileForm() {
  const [result, action, pending] = useActionState(saveProfile, initial);
  return <form action={action}>
    <label>名称<input name="displayName" required minLength={2} /></label>
    <button disabled={pending}>{pending ? "保存中" : "保存"}</button>
    <p role="status">{result.message}</p>
  </form>;
}
```

此例假设同源 `/api/profile` 已存在并处理认证、CSRF 与业务校验。客户端校验只改善反馈，不能代替服务器检查。预期错误返回结构化结果；不可恢复异常按边界策略处理。`useFormStatus` 必须位于它要观察的表单内部，不能在创建 `<form>` 的同一组件里假定能读到该表单状态。参考：[useActionState](https://react.dev/reference/react/useActionState)、[useFormStatus](https://react.dev/reference/react-dom/hooks/useFormStatus)。

## 三、乐观 UI 要有确认状态和失败路径

`useOptimistic` 维护基于确认状态的临时投影。服务端确认后更新基础状态，失败时投影消失并给用户可理解反馈。它不负责服务器幂等、持久化或自动重新取数。

```tsx
import { startTransition, useOptimistic, useState } from "react";

type Item = { id: string; title: string; pending?: boolean };
type Props = { initialItems: Item[]; create: (title: string) => Promise<Item> };

export function OptimisticList({ initialItems, create }: Props) {
  const [items, setItems] = useState(initialItems);
  const [error, setError] = useState("");
  const [visible, addOptimistic] = useOptimistic(
    items, (current, item: Item) => [...current, item],
  );

  async function action(form: FormData) {
    const value = form.get("title");
    if (typeof value !== "string" || !value.trim()) return;
    setError("");
    addOptimistic({ id: crypto.randomUUID(), title: value.trim(), pending: true });
    try {
      const saved = await create(value.trim());
      startTransition(() => setItems(current => [...current, saved]));
    } catch {
      setError("新增失败，请重试");
    }
  }

  return <form action={action}>
    <label>事项<input name="title" required /></label><button>新增</button>
    <ul>{visible.map(item => <li key={item.id}>
      {item.title}{item.pending ? "（提交中）" : ""}
    </li>)}</ul>
    {error && <p role="alert">{error}</p>}
  </form>;
}
```

`create` 是明确的宿主契约，由调用方提供。生产列表还需处理重复提交、服务器排序、临时 ID 对齐以及重试幂等；不能把该演示当成完整同步系统。多个写操作并发时，先确定“最后发起”“最后完成”还是服务器版本号决定最终状态。参考：[useOptimistic](https://react.dev/reference/react/useOptimistic)。

## 四、use 与 Suspense 读取资源

`use(promise)` 在 pending 时由最近的 Suspense 处理等待，在 rejected 时向错误边界传播。Promise 应来自稳定资源、父级或框架数据层；客户端 render 每次创建新的请求 Promise 会造成重复工作。

```tsx
import { Suspense, use } from "react";

type User = { id: string; name: string };
function UserCard({ resource }: { resource: Promise<User> }) {
  const user = use(resource);
  return <h2>{user.name}</h2>;
}
export function UserPanel({ resource }: { resource: Promise<User> }) {
  return <Suspense fallback={<p>加载用户中</p>}>
    <UserCard resource={resource} />
  </Suspense>;
}
```

宿主还需设置错误边界并创建稳定的 resource。Suspense 不会自动捕获 Effect 或事件处理器里所有 fetch；数据库、路由和缓存层要显式支持对应读取协议。并发等待与网络请求去重是不同问题。参考：[use](https://react.dev/reference/react/use)、[Suspense](https://react.dev/reference/react/Suspense)。

## 五、RSC 根据模块边界划分代码去向

Server Components 在服务器或构建阶段执行，输出可被 React 消费的组件数据表示；其服务端专属实现不必成为浏览器 JS。Client Components 承担状态、事件、Effect 等交互，但初始页面仍可以对它们做 SSR。

`"use client"` 划定模块依赖边界，不是把 JSX 中所有 children 自动改成客户端模块。服务端可以先创建内容，再作为可组合的 children 传给客户端外壳：

```tsx
// 服务端模块片段：两个导入由对应框架项目提供
import { ClientShell } from "./ClientShell";
import { ServerFeed } from "./ServerFeed";
export default function Page() {
  return <ClientShell><ServerFeed /></ClientShell>;
}
```

客户端外壳负责展开/折叠，ServerFeed 的源码不因此被客户端模块直接 import。判断边界看模块依赖与框架构建，不只看视觉父子层级。参考：[Server Components](https://react.dev/reference/rsc/server-components)、[use client](https://react.dev/reference/rsc/use-client)。

## 六、Server Function 是可远程调用的服务器入口

`"use server"` 标记 Server Function，不是 Server Component 的必要指令。编译器与框架把客户端引用变成远程调用，传入参数和返回值需符合序列化契约；序列化能力比“只允许 JSON”更具体，应查 React/框架支持类型。

每次调用都要验证身份、资源权限和输入。隐藏按钮不是授权，服务器代码位置不是授权，函数 ID 也不是授权。写操作还需幂等、限流、错误映射与缓存失效策略。所有发给客户端的 props、payload 和错误信息都应视为客户端可见。

RSC 面向应用的能力与底层框架集成协议稳定性需要分开看；框架和打包器应按官方兼容建议固定 React 版本并及时跟进安全补丁。参考：[Server Functions](https://react.dev/reference/rsc/server-functions)、[Server Components](https://react.dev/reference/rsc/server-components)。

## 七、SSR、RSC、静态生成的正交关系

| 概念          | 回答什么                               | 主要结果                 |
| ------------- | -------------------------------------- | ------------------------ |
| RSC           | 哪些组件在哪里执行，哪些代码进入客户端 | 组件 payload 与边界引用  |
| SSR           | 首次 HTML 在哪里生成                   | HTML                     |
| Streaming SSR | HTML 怎样逐步发送                      | 按边界流式输出           |
| 静态生成      | 哪些内容能在请求前完成                 | 可复用静态结果           |
| 部分预渲染    | 静态壳与请求时工作如何组合             | 预渲染结果加后续动态内容 |

RSC 不直接等于“RSC Payload + HTML”：它可与 SSR 组合，由另一阶段生成 HTML。路由、缓存、失效与部署策略通常由框架提供。请求路径见 [SSR 原理](./ReactSSR实现原理.md)，Next.js 落地见 [缓存模型](./Next.js16-App-Router与缓存模型.md)。

## 八、其他 React 19 能力放在哪里理解

ref 可作为函数组件 prop 使用，但需要明确类型与传递；兼容旧 React 的库不能无条件删除 forwardRef。资源 API 要区分下载与执行：`preload/preloadModule` 表达预加载，`preinit/preinitModule` 进一步表达初始化或执行意图。过度预加载会争抢关键资源带宽。

这些 API 不替代良好的组件契约与资源优先级测量。参考：[React 19](https://react.dev/blog/2024/12/05/react-19)、[React DOM API](https://react.dev/reference/react-dom)。

## 九、复述练习

**问题：为什么 Client Component 也可能在服务器执行？**

答案填写：

> （在此填写）
> 核对：模块边界决定客户端交互代码；初次请求仍可 SSR 生成其 HTML；客户端随后水合。

**问题：乐观更新成功后，为什么新条目可能又消失？**

答案填写：

> （在此填写）
> 核对：只更新临时投影，没有更新服务端确认的基础状态或缓存。
