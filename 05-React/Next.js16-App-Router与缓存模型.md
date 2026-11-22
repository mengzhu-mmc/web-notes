# Next.js16-App-Router与缓存模型

Next.js 把 React 的组件边界、服务器执行、路由、缓存和发布整合起来。理解时应分开“React 能力”和“框架策略”：RSC 不自动缓存，SSR 不自动变成静态页面，缓存失效也不必立即刷新所有浏览器。

版本核对：2026-11-22，参考 Next.js 16 系列及当前官方文档。开启 Cache Components 与使用旧缓存模型的项目具有不同规则，不把所有 16.x 配置混写成一个默认值。参考：[Next.js 16](https://nextjs.org/blog/next-16)、[当前缓存指南](https://nextjs.org/docs/app/getting-started/caching)。

## 一、App Router 的职责边界

路由段与布局构成组件树；Server Components 负责适合服务器的数据与结构，Client Components 提供交互。初次请求可同时生成 HTML 和 RSC 相关结果；客户端导航可获取并合并新的路由数据，而不必总是整页重新加载。

布局的保留会影响状态和数据观察时机，不能把 layout 当成“每次导航必定重新鉴权”的通用入口。权限应靠靠近数据访问和写入的服务器检查。模块边界详见 [RSC 主线](./React现代API与ServerComponents.md)。

## 二、先回答缓存什么、在哪里、多久

| 层次            | 内容                   | 生命周期问题                  |
| --------------- | ---------------------- | ----------------------------- |
| 请求内复用      | 同次渲染的数据计算     | 是否只在当前请求中去重        |
| 数据/函数缓存   | 查询或计算结果         | key、失效标签、持久化位置     |
| 页面/预渲染结果 | 可复用 HTML 与路由结果 | 是否含用户数据、构建版本      |
| 客户端路由缓存  | 导航可复用的数据       | 预取、刷新、历史返回行为      |
| HTTP/CDN        | 实际响应               | Cache-Control、Vary、边缘策略 |

这些层可以叠加；让某个数据标签失效，不等于已经清除所有浏览器缓存。React `cache`、Next `use cache` 和 HTTP Cache-Control 名称相似，作用域却不同。

## 三、Cache Components 的显式缓存

当前官方指南要求现有项目显式选择相关选项；以下适用于支持这些配置的 16 系列版本，不应倒抄到早期版本。

```ts
import type { NextConfig } from "next";

const config: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
};
export default config;
```

`use cache` 可以用于函数、组件或文件范围；参数与捕获值参与缓存键，受序列化与环境约束。`cacheLife` 规定时间策略，`cacheTag` 给失效分组，而不是创建另一份独立数据。

```ts
// 片段：readPublicProducts 由应用的数据访问模块提供
import { cacheLife, cacheTag } from "next/cache";
import { readPublicProducts } from "./data";

export async function getPublicProducts(category: string) {
  "use cache";
  cacheLife("hours");
  cacheTag(`products:${category}`);
  return readPublicProducts(category);
}
```

公共目录适合共享缓存；个性化数据需要先鉴权，再明确用户/租户维度和策略。不能把 Cookie 读取偷偷塞进共享缓存函数，也不能仅因参数里有 userId 就假定调用者有权限查看该用户。

当前指南建议为缓存声明配套明确 cacheLife。其 stale、revalidate、expire 分别涉及客户端复用、重新验证与过期语义，不能把 `"hours"` 简化成“所有层恰好缓存一小时”。参考：[cacheLife](https://nextjs.org/docs/app/api-reference/functions/cacheLife)。

## 四、静态壳与动态区域

可以提前完成的内容进入预渲染壳；依赖请求时数据的内容在适当 Suspense 边界流式提供。重点是把边界放在用户可以理解的区域，而不是只追求“整页静态”指标。

请求相关信息可在动态区域读取，再以适当参数传给允许缓存的函数，但必须检查缓存键和序列化范围。缓存模式不同，旧版路由导出如 dynamic/revalidate 的适用性也不同；迁移时按官方指南逐项处理。

## 五、写后失效：立即一致还是允许陈旧

| API                         | 典型用途                       | 关键语义                                    |
| --------------------------- | ------------------------------ | ------------------------------------------- |
| `revalidateTag(tag, "max")` | 允许短暂陈旧的内容更新         | 标记陈旧，后续请求触发 SWR                  |
| `updateTag(tag)`            | Server Action 中读到自己的写入 | 立即过期对应标签，适合 read-your-own-writes |
| `revalidatePath(path)`      | 特定路由相关更新               | 路径范围，与标签维度不同                    |
| 客户端 `router.refresh()`   | 重新请求路由结果               | 不意味着所有服务端缓存自动失效              |

单参数 `revalidateTag` 的旧用法已进入弃用迁移。来自 webhook/Route Handler 的场景不能直接照抄仅适用于 Server Action 的 updateTag；需要立即过期时按对应 API 支持的 profile 选择。失效调用本身通常不是立即重算所有页面，实际请求仍参与重新验证。参考：[revalidateTag](https://nextjs.org/docs/app/api-reference/functions/revalidateTag)、[updateTag](https://nextjs.org/docs/app/api-reference/functions/updateTag)。

## 六、Server Actions 与代理层的权限

Server Action 是可远程调用的写入入口，必须验证身份、参数和资源权限；框架的请求协议不替业务授权。更新成功后选择合适失效语义，并让 UI 的乐观状态与确认状态对齐。

Next.js 16 的 `proxy.ts` 不能只理解成任意版本 middleware 的文件改名：当前 Proxy 默认 Node.js runtime，文件内不支持配置 runtime 选项，已有 Edge 依赖需要核对迁移。它可做重定向与请求路由前置处理，但不是唯一授权防线。参考：[Proxy](https://nextjs.org/docs/app/api-reference/file-conventions/proxy)。

## 七、构建与部署也参与缓存正确性

Next.js 16 默认构建工具策略与过去版本不同，但具体 loader/plugin 能力需按 Turbopack 兼容矩阵确认，不宜说“Webpack 彻底不能用”。保留框架支持的回退路径，并验证生产构建和 SSR 行为。

多实例部署还要考虑标签失效协调、缓存存储和构建 ID；静态壳、客户端 chunk 与 RSC 响应不一致可能导致版本错配。源代码没变不表示部署配置与缓存内容没变。

## 八、排障与自测

| 症状                       | 检查方向                                 |
| -------------------------- | ---------------------------------------- |
| 写成功后列表仍旧           | 基础状态、数据缓存、标签、客户端路由缓存 |
| 用户看到别人的内容         | 缓存 key、共享策略、授权与序列化         |
| use cache 报运行时数据限制 | 是否在缓存范围直接读取请求信息           |
| 升级后 proxy 失败          | runtime、匹配规则与框架迁移              |
| 本地好，多实例线上偶现     | 分布式失效、版本和缓存后端               |

**问题：为什么 router.refresh 后仍可能看到旧数据？**

答案填写：

> （在此填写）
> 核对：刷新客户端路由会重新请求，但服务器可能仍返回命中的数据缓存；需要按数据一致性要求失效。
