# Vite深入理解

从模块图理解 Vite，才能把“启动快、热更新快”转成可定位的问题。本篇合并原《Vite 原理与配置实战》，集中维护原理、配置与插件；选型见 [Vite 与 Webpack 对比](./Vite与Webpack选型.md)。

版本核对：2026-11-22。Vite 8 使用 Rolldown 统一打包链路，相关编译能力由 Oxc 提供；旧版本常见的“开发 esbuild、生产 Rollup”应标记为历史架构，不再作为所有 Vite 版本的定义。参考：[Vite 8 发布说明](https://vite.dev/blog/announcing-vite8)、[Vite 设计原因](https://vite.dev/guide/why)。

## 一、四件经常混淆的事

| 工作 | 输入与输出                   | 典型问题                   |
| ---- | ---------------------------- | -------------------------- |
| 解析 | import 标识符 → 实际模块     | 别名、exports 条件、扩展名 |
| 转换 | TS/JSX/样式源码 → 可消费代码 | 语法降级、source map       |
| 打包 | 模块图 → chunk 与资源图      | 拆包、公共依赖、循环依赖   |
| 压缩 | 保持语义地缩小产物           | 死代码、副作用、目标语法   |

TS 语法转换不等于项目类型检查；语法降级不等于自动补所有 Web API。开发环境能运行，不能证明生产的拆包、资源路径和兼容目标正确。

## 二、开发服务器为什么能按需工作

浏览器请求入口模块，Vite 解析其 import，转换必要源码并返回可在浏览器加载的模块；后续请求沿着实际使用的模块图展开。它把部分工作推迟到请求时，而不是彻底消除了构建工作。

```mermaid
flowchart LR
  A[浏览器请求入口] --> B[解析模块标识]
  B --> C[插件转换 TS/JSX/CSS]
  C --> D[返回 ESM 与更新引用]
  D --> E[浏览器继续请求依赖]
  E --> B
```

代价也由此产生：深层 import 瀑布、大量小模块请求、插件冷转换和依赖发现会拖慢首次页面加载。因此测量要分别记录进程就绪、首个页面可用、首次访问第二条路由和热启动；“启动与仓库大小无关”“永远小于一秒”都缺少必要条件。参考：[Vite 设计原因](https://vite.dev/guide/why)。

## 三、依赖预构建解决什么

预构建通常围绕依赖兼容和请求数量：把 CommonJS/UMD 依赖转成可消费模块，合并内部包含大量模块的依赖，避免浏览器发起过多请求。依赖缓存会考虑 lockfile 和相关配置等输入；不要只凭目录存在就认为缓存有效。

链接到 workspace 的包可能作为源码处理。修改包入口、链接布局或预构建配置后，出现“包更新但页面还是旧行为”时，应先查实际解析路径与缓存，再考虑强制重新优化。`optimizeDeps.include/exclude` 是干预依赖优化，不是生产拆包配置。参考：[依赖预构建](https://vite.dev/guide/dep-pre-bundling)。

## 四、HMR 是传播到接受边界

文件变化后，服务端使相关模块失效，并沿模块图寻找接受更新的边界；浏览器通过更新通道得知变化，再加载新模块。边界不能接受时可能整页刷新。React Fast Refresh 负责框架组件层的状态保留与重置规则，不能保证任何修改都保留状态。

Webpack 同样有模块图、增量构建和 HMR，不能说它每次修改都重新编译全仓。两者差异应从工作量、失效传播、缓存、插件链和浏览器请求组织解释，而不是“一个聪明、一个全部重做”。参考：[Vite HMR API](https://vite.dev/guide/api-hmr)、[Webpack 内部流程](https://webpack.js.org/concepts/under-the-hood/)。

## 五、生产构建：从源模块到可部署资源

生产链路要确定入口和依赖图，执行转换与 Tree Shaking，分配 chunk，输出 CSS/静态资源与引用关系，压缩并生成可选 source map。开发阶段没有暴露的路径和动态加载问题会在这里出现。

Tree Shaking 依赖静态可分析性与副作用判断；`sideEffects: false` 是包作者的语义承诺，不能为了减包随手设置。CSS、polyfill、注册行为等被误判为可删除时，会出现“构建通过、功能消失”。动态 import 创建异步边界，但不保证更快：切得过碎也会增加加载与执行成本。参考：[Webpack Tree Shaking](https://webpack.js.org/guides/tree-shaking/)。

## 六、最小配置与配置边界

```ts
import { fileURLToPath, URL } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  server: {
    port: 3000,
    strictPort: true,
    proxy: { "/api": "http://localhost:8080" },
  },
  build: {
    outDir: "dist",
    sourcemap: "hidden",
  },
});
```

这是有后端本地服务的示例；端口和路径按应用调整。开发代理只影响 dev server，不会自动部署到线上，也没有改变生产服务的 CORS 策略。`hidden` 不输出 source map 引用，但 map 文件仍在输出目录，发布时必须决定是否上传到受控监控并从公开资源中排除。

`import.meta.env` 中暴露给客户端的内容应视为公开数据；前缀筛选不是加密。`mode`、`NODE_ENV` 与运行时环境不是同一个概念，构建时替换的值不会在发布到另一台机器后自动改变。参考：[环境变量与模式](https://vite.dev/guide/env-and-mode)、[生产构建](https://vite.dev/guide/build)。

## 七、插件：最小虚拟模块

```ts
import type { Plugin } from "vite";

export function greetingModule(): Plugin {
  const publicId = "virtual:greeting";
  const resolvedId = "\0" + publicId;

  return {
    name: "greeting-module",
    resolveId(id) {
      if (id === publicId) return resolvedId;
    },
    load(id) {
      if (id === resolvedId) {
        return 'export const message = "你好，模块图";';
      }
    },
  };
}
```

把插件加入 `plugins` 后，应用可从 `virtual:greeting` 导入。TypeScript 还需要对应的模块声明；工具能解析不等于类型系统知道导出。内部 `\0` 前缀用来区分虚拟模块与文件模块。需要转换源码时返回正确 source map；示例没有改写文件源码，因此没有虚构 map。

插件的 dev/build、client/server 环境适用性需要明确。读取本地文件、访问网络或生成资源时要进入缓存输入模型，不能让一次成功构建依赖未声明的机器状态。参考：[Vite 插件 API](https://vite.dev/guide/api-plugin)。

## 八、排障按证据走

| 症状             | 首要证据                   | 常见方向                     |
| ---------------- | -------------------------- | ---------------------------- |
| 冷启动慢         | 进程就绪与首屏加载分别计时 | 插件、依赖扫描、模块请求瀑布 |
| HMR 变整页刷新   | 更新传播和接受边界         | 不兼容导出、边界失效         |
| dev 好、build 坏 | 生产预览与资源请求         | base、拆包、条件导出、副作用 |
| 包升级不生效     | 真实解析文件与 lockfile    | 链接依赖、缓存、重复实例     |
| 部署后 chunk 404 | 入口和 chunk 的版本        | 旧资源被删、发布顺序错误     |

**问题：Vite 8 换了底层工具后，哪些原理仍然成立？**

答案填写：

> （在此填写）
> 核对：模块图、按需工作、缓存失效、HMR 边界、开发与生产的不同目标；应改变的是具体工具与配置版本口径。
