# Monorepo实战指南

Monorepo 将多个包放进同一仓库，使跨包变更可在一个提交中表达；它不自动消除边界，也不要求所有包同版本发布。判断是否采用，应看共享代码、协作与权限需求，而不是团队人数的固定阈值。

## 一、先有包图，再有任务图

包图由 dependencies、devDependencies、peerDependencies 与 workspace 关系描述；任务图在此基础上表示“先构建依赖，再执行当前任务”。目录临近不代表依赖正确，源码直接跨包相对 import 还可能绕过公开契约。

```text
apps/web → packages/ui → packages/tokens
        → packages/data

任务示例：tokens#build → ui#build → web#build
```

`dependsOn: ["^build"]` 表达依赖包先 build，`["build"]` 表达同一包的 build。是否需要依赖构建取决于消费源码还是消费 dist；两种模式不能混着配置。

## 二、最小 workspace 与依赖协议

```yaml
# pnpm-workspace.yaml
packages:
  - apps/*
  - packages/*
```

```json
{
  "name": "web",
  "private": true,
  "dependencies": {
    "@notes/ui": "workspace:*"
  }
}
```

`workspace:` 要求解析到满足约束的工作区包，不是“永远跟随某个远端最新版本”。发布时 pnpm 可将该协议转换为消费者能理解的版本范围；`workspace:*`、`workspace:^` 和 `workspace:~` 的转换语义不同。参考：[pnpm workspace](https://pnpm.io/workspaces)。

不要默认开启全量 hoist 解决缺依赖：先补正确声明，只有明确工具兼容问题再定向处理。链接和 peer 机制见 [依赖治理](./包管理与依赖治理.md)。

## 三、源码消费与构建产物消费

| 方式                           | 好处                 | 需要付出的代价                       |
| ------------------------------ | -------------------- | ------------------------------------ |
| workspace 直接消费 TS/TSX 源码 | 开发反馈直接         | 所有消费者必须会编译，并共享兼容假设 |
| 消费 dist 与声明文件           | 包边界更接近真实发布 | 上游需要先构建、watch 与输出管理     |

公开 npm 包的 exports 不应偶然指向消费者无法加载的源码。React 组件库需声明 peer 并 external 对应运行时；类型入口、ESM/CJS 条件与最低运行版本要一并验证。不要让 import 走源码、require 走旧 dist 而没有明确设计。

## 四、Turborepo 缓存是输入到输出的映射

下面是使用 dist 消费模式的教学配置。依赖包必须确实提供 build，test/lint 等命令由各包定义。

```json
{
  "$schema": "https://turbo.build/schema.json",
  "globalDependencies": ["tsconfig.base.json", "eslint.config.mjs"],
  "tasks": {
    "build": {
      "dependsOn": ["^build"],
      "outputs": ["dist/**"]
    },
    "typecheck": {
      "dependsOn": ["^build"],
      "outputs": []
    },
    "lint": { "outputs": [] },
    "test": {
      "dependsOn": ["^build"],
      "outputs": ["coverage/**"]
    },
    "dev": { "cache": false, "persistent": true }
  }
}
```

此例保留默认文件输入，避免手写 `inputs: ["src/**"]` 时漏掉配置、资源和生成输入。确需自定义时考虑 `$TURBO_DEFAULT$` 以及所有额外输入。公开构建参数进入 env 输入；秘密不得写入缓存产物。outputs 只列可重建输出，不能把整个工作区当缓存包。

缺失输入可能导致**错误命中旧缓存**，而非单纯“没有利用缓存”。缺失 outputs 则可能重放成功日志但缺少需要的制品。远程缓存还涉及谁可读写、如何防不可信任务污染结果。参考：[Turborepo 缓存](https://turborepo.com/docs/crafting-your-repository/caching)、[配置](https://turborepo.com/docs/reference/configuration)。

## 五、选择包时看清省略号方向

Turborepo 的过滤中，`web...` 表示 web 及其依赖，`...web` 表示 web 及依赖它的包；`^` 可从相应集合排除自身。最终执行任务还受 dependsOn 扩展，因此“选择哪些包”与“最终运行哪些任务”不同。

使用 `--dry=json` 或任务图先检查集合，再运行。CPU、内存和外部服务资源决定合理并行度；给执行器设置 `--concurrency`，不要按宿主机器显示的核心数无上限放大。参考：[Turborepo run](https://turborepo.com/docs/reference/run)。

## 六、共享配置要保留环境差异

根 tsconfig 只放真正通用的选项；浏览器应用、Node 服务和库声明产出分别扩展。`paths` 不是自动发布的解析能力，Project References 则需明确输出和构建顺序。

共享 ESLint Flat Config 可以作为包导出组合，但 ESLint 10 的查找起点和每个包的 files/globals/类型项目范围仍需验证。修改共享配置时对受影响包全量运行，不能仅检查配置文件本身。

## 七、版本与发布

Changesets 记录哪些包发生何种语义变更，再由 version 更新版本和变更记录，publish 发布已验证产物。fixed/linked 是发布策略选择，不应为了“所有版本看起来整齐”强制统一。

发包前在干净消费者中安装实际 tarball，验证 exports、types、peer 与运行结果；workspace 链接成功不能证明 npm 包完整。共享依赖升级后，affected 要检查反向依赖消费者。

## 八、复述与实验

**实验：修改一个只被 build 读取的配置文件，确认缓存失效；再修改基础包接口，观察消费者 typecheck 是否运行。**

结果记录：

> （在此填写）
> **问题：为什么 monorepo 原子提交不等于原子发布？**

答案填写：

> （在此填写）
> 核对：多个包、应用、CDN 和用户页面的上线时刻不同，需要兼容窗口和发布编排。
