# ReactCompiler自动记忆化

React Compiler 将部分记忆化推导前移到构建阶段，减少人工维护 `memo/useMemo/useCallback` 的工作。它仍依赖 React 运行时与组件规则，不是另一种响应式框架，也不会把任意 JavaScript 自动变成更快算法。

版本核对：2026-11-22。Compiler 已有稳定版本，其版本独立于 React；React 19 有运行时支持，React 17/18 需按 target 配置兼容运行时。参考：[Compiler 介绍](https://react.dev/learn/react-compiler/introduction)、[安装说明](https://react.dev/learn/react-compiler/installation)。

## 一、从数据依赖推导可复用计算

编译器分析组件与 Hook 的数据流、可变性和副作用边界，为可安全复用的值或 JSX 生成缓存逻辑。输入未变时重用结果，输入变化时重新计算。下面只是帮助理解的等价思想，不是稳定生成代码格式：

```text
原始：每次计算 visible = filter(items, query)
编译：如果相关依赖与缓存一致，复用 visible
      否则重新计算并记录依赖与结果
```

缓存通常属于某次组件实例的渲染工作，不是跨所有用户、页面或服务器请求的全局缓存。它不会减少请求次数，不会把 O(n²) 自动变成 O(n)，也不替代虚拟列表和合理状态归属。

## 二、纯度与不可变性为什么是前提

若对象引用不变但内部偷偷变化，缓存无法仅依据可追踪输入判断何时失效；若 render 写外部状态，跳过一次计算就可能改变程序行为。这是规则要求组件纯净、输入不可变和 Hook 顺序稳定的原因。

| 写法                    | 影响                   | 修正方向               |
| ----------------------- | ---------------------- | ---------------------- |
| render 中修改传入数组   | 引用与内容变化脱节     | 不变更新或局部副本     |
| render 里订阅、请求写入 | 被重跑或跳过时语义变化 | 事件或 Effect 管理     |
| 条件调用状态 Hook       | 状态匹配不稳定         | 拆组件或保持顺序       |
| 第三方 API 隐藏可变读取 | memoization 假设不成立 | 使用库推荐的订阅式 API |

`incompatible-library` 关注具体 API 与记忆化模型的不兼容，不意味着某个库的全部功能都不能使用。例如依赖隐藏可变读值的接口可能需换成符合 React 订阅模型的 Hook。参考：[Hooks lint](https://react.dev/reference/eslint-plugin-react-hooks)、[不兼容库规则](https://react.dev/reference/eslint-plugin-react-hooks/lints/incompatible-library)。

## 三、先接 lint，再接编译器

推荐过程：记录代表交互基线 → 开启支持 Compiler 的 Hooks lint → 修复高风险规则 → 小范围编译 → 比较行为与性能 → 扩大覆盖。并非所有诊断都要求一次清零；编译器可以跳过无法安全优化的函数，继续优化其他部分。

已有手写 memo 不必成批删除。先确认编译器覆盖、第三方边界和性能结果，再删冗余部分。`useMemo` 仍必须是纯计算且返回值，不能用来执行副作用；语义上必须保留的资源应通过 state/ref/Effect 表达，而不是依赖优化缓存永远存在。

## 四、构建接入要看插件版本

Babel 链路中 Compiler 应先于其他转换运行，保留分析所需源码信息。当前 `@vitejs/plugin-react` 6 的接法与旧版不同：内联 Babel 选项已移除，可使用 `@rolldown/plugin-babel` 和官方 preset。

```ts
import { defineConfig } from "vite";
import react, { reactCompilerPreset } from "@vitejs/plugin-react";
import babel from "@rolldown/plugin-babel";

export default defineConfig({
  plugins: [react(), babel({ presets: [reactCompilerPreset()] })],
});
```

前提是安装兼容的 `babel-plugin-react-compiler`、上述插件和 Vite 版本。旧版 `react({ babel: { plugins: [...] } })` 写法只用于仍支持它的插件版本。框架项目优先采用框架的正式集成，不要再叠加一次手工编译。参考：[Compiler 安装](https://react.dev/learn/react-compiler/installation)。

## 五、五个配置维度分别决定什么

| 选项              | 决策                            | 常见误解                 |
| ----------------- | ------------------------------- | ------------------------ |
| `compilationMode` | 默认选择哪些函数编译            | 等同运行时灰度           |
| `gating`          | 已生成的优化/原始版本运行时选择 | 每次点击都重新切换       |
| `target`          | 使用哪个 React 大版本运行时     | 填任意完整版本号         |
| `logger`          | 观察编译、跳过和诊断            | 编译成功等于性能提升     |
| `panicThreshold`  | 遇到编译问题如何失败或跳过      | 构建成功等于没有规则问题 |

默认 `infer` 根据组件/Hook 特征推断；`annotation` 适合用函数级 `"use memo"` 试点；`syntax` 面向相应 Flow 语法；`all` 扩大到顶层函数，不能当作“效果更好”的默认选项。`"use no memo"` 可临时排除函数，需记录问题和移除条件。参考：[compilationMode](https://react.dev/reference/react-compiler/compilationMode)。

`gating` 会增加双版本代码，官方模型在模块求值时选择一次。开关模块必须对每个被注入 import 的文件都可解析；推荐稳定包名或经过验证的 alias，避免相对路径随文件位置改变含义。它不是函数调用过程中的动态切换按钮。参考：[gating](https://react.dev/reference/react-compiler/gating)。

`target` 使用 `"17"`、`"18"`、`"19"` 这样的版本目标；低版本 React 需要相应兼容 runtime 作为运行依赖。库发布时应验证最低 peer React 的安装与运行，不能只在最新应用里编译成功。参考：[target](https://react.dev/reference/react-compiler/target)、[编译库](https://react.dev/reference/react-compiler/compiling-libraries)。

`logger` 用于诊断覆盖与跳过原因；日志结构可能变化。`panicThreshold` 的默认宽松策略允许无法编译的组件跳过优化，质量规则仍需由 lint 与验证承担。不要把调试用的全错误中断无条件搬到所有生产构建。参考：[logger](https://react.dev/reference/react-compiler/logger)、[panicThreshold](https://react.dev/reference/react-compiler/panicThreshold)。

## 六、怎样证明优化有收益

先确认 Compiler 确实生效：查看 DevTools 的记忆化标记或产物中的缓存逻辑。然后用相同数据、相同交互、同类构建和设备对比 render、commit、主线程长任务与交互延迟；不要把开发 Strict Mode 的日志次数当作性能基准。

验证必须覆盖行为：状态重置、Effect 清理、第三方表单、外部 store、动态列表和 SSR 水合。如果启用后有问题，用函数级 opt-out 缩小范围，记录可复现场景；不是一次性全仓关闭，也不是假设 Compiler 一定无错。

## 七、复述练习

**问题：Compiler 与服务端 cache、useMemo 有什么不同？**

答案填写：

> （在此填写）
> 核对：Compiler 是构建期自动推导；useMemo 是显式局部优化；服务端 cache 属于数据/请求生命周期，作用域与隔离要求不同。

**问题：为什么开启 Compiler 后页面仍卡？**

答案填写：

> （在此填写）
> 核对：瓶颈可能是网络、大同步算法、DOM 提交、布局、未被优化的库 API 或真正变化的输入。
