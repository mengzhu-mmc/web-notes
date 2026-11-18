# Vue 3.6 深度解析：Vapor Mode 与"虚拟 DOM 的葬礼"

> Updated: 2026-11-10，基于 Vue 3.6 RC（`v3.6.0-rc.14`）与官方/社区资料整理。**RC 阶段 API 仍可能微调**，GA 后需复核一遍坑表。
> 一句话总结：**Vapor 不是废除虚拟 DOM，而是给每个组件一个"退出虚拟 DOM"的开关**。"葬礼"是媒体标题——实际是虚拟 DOM 从"唯一路径"降级为"兼容路径"，葬礼开了场，落幕遥遥无期。

相关：[技术雷达 2026Q2](./技术雷达-2026Q2.md)、[技术雷达 2026Q3](./技术雷达-2026Q3.md)、[实用新特性总表 2026](./实用新特性总表-2026.md)；响应式底层背景见 [Vue3响应式原理与Proxy深度解析](../04-Vue/Vue3响应式原理与Proxy深度解析.md)（3.5 的 Proxy 实现仍是 3.6 的外壳）。

---

## 1. 时间线与现状（先对齐版本事实）

| 时间 | 节点 |
| --- | --- |
| 2026 上半年 | `3.6.0-alpha` 系列：Vapor 编译器合入 core，响应式内核换血 alien-signals |
| 2026 中 | `3.6.0-beta.1`：官方宣布 **Vapor Mode 与 VDOM 模式功能对等**（feature parity） |
| 2026-09 起 | RC 系列：`rc.8`（09-11）→ `rc.14`（10-30） |
| 现在（2026-11-10） | **仍在 RC**，npm `latest` 标签还在 3.5.45；GA 预计 2026 秋冬 |
| 明确事实 | 3.6 本体**无 breaking changes**；不开启 Vapor 的应用照常升级 |

注意两条独立的事，社区文章经常混为一谈：

1. **响应式内核重写（alien-signals）**：对 3.6 所有应用自动生效，不需要开 Vapor；
2. **Vapor Mode（编译模式）**：按组件手动 opt-in，不开就没有体积/更新路径的收益。

---

## 2. 原理：更新路径从"运行时找"变成"编译期写死"

### 2.1 传统模式：先建影子，再找差异

```js
// 传统 VDOM 模式的运行时流程（每个组件渲染一次就跑一遍 2~4）
// 1. 编译器把模板编译成 render() 函数
function render() {
  // 2. 每次重新渲染都分配一整棵新 vnode 树（含大量"和上次一样"的节点）
  return h('div', { class: 'box' }, [
    h('span', null, [count.value]) // 只有这一处是动态的
  ])
}
// 3. runtime 拿新旧两棵 vnode 树做 diff，找出"哪变了"
// 4. 按 diff 结果 patch 到真实 DOM
```

代价：**每次更新都要"重新描述整个世界，再逐节点比对新旧描述"**。vnode 分配、树遍历、比对，都是为了最后那一小块"真正变化的东西"。虚拟 DOM 的本质是一层运行时抽象——框架不知道你的模板结构，只能靠通用 diff 算法兜底。

### 2.2 Vapor 模式：创建一次，精确接线

模板是静态可分析的：编译器在**编译期**就知道整个模板的结构、哪些节点动态、每个动态点绑定了哪个表达式。所以 Vapor 的编译产物里没有 render 函数、没有 vnode，而是（引 OpenReplay 的表述）*"creates the nodes once and wires each reactive dependency to the specific DOM update it controls"*——节点只创建一次，每条响应式依赖直接焊死在它控制的那次 DOM 更新上：

```js
// Vapor 编译产物示意（简化）：块（Block）+ 节点引用 + 响应式 effect
// 编译期就给动态节点编了号（n$0、n$1…），更新时直接命中，不经过任何 diff
const n0 = t0()                      // t0 = 克隆编译期预烘干的静态模板片段
_createIf(...)                      // 结构指令（v-if/v-for）编译为专用的块构造器
_setText(n1, () => count.value)     // 文本插值：一个 effect 只管这一个文本节点
_setClass(n2, () => cls.value)      // class 绑定：只管这一个元素的 class
```

两个要点：

- **结构指令编译成"块"**：`v-if`/`v-for` 不再产生 vnode 占位再 diff，而是编译为 `createIf`/`createFor` 这类专用构造器，增删只动那一段 DOM；
- **更新粒度是"编译期确定的依赖→DOM 映射"**：响应式值变化时，通知链直达具体节点的具体属性 setter，vnode 分配和树比对整个消失。这也是 Vapor 与"手写优化"的区别——优化发生在编译产物里，源码看起来一模一样。

### 2.3 alien-signals：响应式内核换血（与 Vapor 独立）

Vue 3.6 把 `@vue/reactivity` 的实现重构为基于 **alien-signals** 算法（Volar 作者 johnsoncodehk 的高性能 signal 库）。3.5 的 Proxy 外壳不变（`ref`/`reactive`/`computed` 用法零变化），但内部的依赖收集与触发链路换成了信号图：开销更平、遍历更少。

**这一条对所有 3.6 应用自动生效**，与是否开启 Vapor 无关——官方口径的初步基准是内存约 **−14%**。原理背景（Proxy 为什么这样设计、3.5 做过哪些优化）见 [Vue3响应式原理与Proxy深度解析](../04-Vue/Vue3响应式原理与Proxy深度解析.md)。

---

## 3. 好在哪儿：四个收益 + 实测数字

| 收益 | 说明 | 数字（官方/社区实测口径） |
| --- | --- | --- |
| **体积** | 纯 Vapor 应用可以整棵摇掉 VDOM runtime（vnode/diff/patch 一整套） | Hello World（rc.9）：85.10 kB → 46.18 kB（gzip 32.18 → 17.52 kB），**约 −46%**（Peerigon 实测）；应用越大，相对收益越小 |
| **更新性能** | 跳过 vnode 分配与全树 diff，更新直达目标节点 | js-framework-benchmark 中 Vapor 版 Vue 名次超过 Solid/Svelte（两者紧随其后），非 Vapor Vue 落后一档，React 更靠后（Peerigon 引用） |
| **内存** | 不保留 vnode 阴影树，每组件的常驻内存下降 | alien-signals 集成基准：约 **−14%**；挂载 10 万组件约 100ms |
| **迁移成本** | 模板/指令/响应式/SFC 心智模型零变化，组件级 opt-out | 对比 Svelte：不换框架、不换语言、可逐组件迁移 |

**为什么"葬礼"是标题党**：VDOM 路径完整保留、仍是默认，Vapor 只是可退出。 React 圈有句同款标题党（"React Compiler 让手动 memo 进博物馆"）——趋势是真的，措辞是夸张的。准确的表述是：**框架把"优化你的渲染"这件事从运行时搬进了编译期**，虚拟 DOM 从"必需的运行时机制"变成了"兼容旧代码的兜底路径"。

---

## 4. 坑表（RC 阶段已知的坑，逐条带解法）

| 坑 | 原因 | 解法 |
| --- | --- | --- |
| **Options API 组件不能编译为 Vapor** | Vapor 产物基于 `<script setup>` 的编译期分析 | 先转 `<script setup>`；Options API 为主的老库直接走 interop |
| **render 函数 / JSX 组件永远是 VDOM 组件** | 没有模板可供编译期分析 | 用 `vaporInteropPlugin` 桥接；这类组件多的区域不值得开 Vapor |
| **`getCurrentInstance()` 返回 null** | Vapor 组件没有公共实例代理 | 不要在 Vapor 组件里依赖实例；三方库若依赖它需等适配 |
| **`app.config.globalProperties` 注入的属性不存在** | 同上，无全局实例挂载点 | 改显式 `import` 或 `provide/inject` |
| **`@vue:xxx` 元素级生命周期钩子不可用** | 无 vnode 生命周期 | 模板 ref + `onMounted` |
| **`v-memo` 必须移除** | 编译期已精确接线，手动 memo 无意义 | 直接删——这就是 Vapor 的卖点 |
| **模板 ref 拿不到 `$el/$props/$attrs/$slots/$refs`** | 组件没有实例代理 | 父组件"伸手进子组件"的写法改为 props/emits |
| **`@click.delegate` + 祖先 `stopPropagation()` 静默失效** | 可委托事件由 document 级单一监听器统一分发，祖先拦截后处理器永远不触发（无报错） | 需要精确控制冒泡的监听器**不用** `.delegate`，内联绑定会直接挂到元素上（rc.2 起委托是按监听器 opt-in，`compilerOptions.eventDelegation` 已移除） |
| **`slots.default()` 是渲染不是检查** | 调用即执行插槽渲染（创建 DOM、注册 effect） | 判断插槽是否传了内容：把 fallback 写进模板 `<slot>Fallback</slot>`，别用 `!!slots.default` |
| **自定义指令签名变了** | Vapor 指令是普通函数，值为 getter（内部 `watchEffect` 读取）+ 可选清理函数 | 库的指令需要出 Vapor 版本；自研指令按新签名写 |
| **SSR / Nuxt hydration 仍在完善** | 官方原话 "under construction" | Nuxt 4.6 已支持 Vapor interop 模式（**根节点保持 VDOM**，按页面逐个启用）；SSR 生产谨慎 |

---

## 5. 怎么用：三种开启方式 + 两种宿主

```vue
<!-- 方式一：script 块上加 vapor 属性（最常用） -->
<script setup vapor lang="ts">
// 只支持 <script setup> SFC 或纯模板 SFC；Options API 不支持
import { ref, computed } from 'vue'
const count = ref(0)
const doubled = computed(() => count.value * 2)
</script>

<template>
<!-- 这份模板和 VDOM 模式下写法完全一样：Vapor 改的是编译产物，不是你的源码 -->
<button @click="count++">{{ count }} / {{ doubled }}</button>
</template>
```

```vue
<!-- 方式二：无 script 块的纯模板 SFC，在 template 上声明 -->
<template vapor>
  <div>{{ msg }}</div>
</template>
```

```js
// 宿主一：纯 Vapor 应用 —— VDOM runtime 完全不进包（体积收益最大）
import { createVaporApp } from 'vue'
import App from './App.vue' // 根组件及全部子组件均为 Vapor 编译
createVaporApp(App).mount('#app')

// 宿主二：VDOM 应用内嵌 Vapor 组件（渐进迁移的标准姿势）
import { createApp, vaporInteropPlugin } from 'vue'
createApp(App)
  .use(vaporInteropPlugin) // 注册 Vapor/VDOM 边界桥：props、事件、插槽跨边界工作
  .mount('#app')
// 反过来（Vapor 应用内嵌 VDOM 组件）也用同一个插件，
// 但这会把 VDOM runtime 拉回包里，体积收益大部分丢掉——按"区域"划分模式，别频繁嵌套
```

---

## 6. 迁移决策

- 🟢 **新项目 / 性能关键页**：直接 `createVaporApp`，或先迁性能瓶颈页面单页试点；
- 🟡 **依赖三方库的应用**：先核对 UI 库适配矩阵（Vuetify 等仍在适配中）、SSR 方案，再决定；不急——3.6 不开 Vapor 也白拿 alien-signals 的收益；
- 🔴 **Options API 为主 / render 函数为主的老代码**：先转 Composition API 才有意义，否则只是多了一层 interop；
- **Nuxt 用户**：升 Nuxt 4.6 + Vue 3.6 RC，interop 模式按页启用，根保持 VDOM，等 GA 再全量。

---

## 7. 未来趋势：整个行业在"少运行时、多编译器"

| 框架 | 路线 | 虚拟 DOM |
| --- | --- | --- |
| **Vue 3.6 Vapor** | 编译期锁定更新路径 + 信号响应式 | **保留为兼容路径**，组件级退出 |
| **Svelte 5 (runes)** | 编译期细粒度更新 + runes 显式响应式 | 早已抛弃 |
| **SolidJS** | 编译期细粒度（JSX 但无 vdom） | 从未有过 |
| **React Compiler** | 编译期自动 memo（减少重渲染浪费） | **保留**，方向是"让 vdom diff 变便宜"而非移除 |

四条路线同一句话：**把优化从运行时搬到编译期**。分歧只在"激进程度"：Svelte/Solid 是"编译期 or nothing"，React 是"运行时不动、编译器做减法"，Vue 居中——**保留运行时兜底 + 组件级退出**，这正是它能渐进迁移的原因。

判断：

1. **虚拟 DOM 不会消失，但地位持续下降**：新项目从"默认 VDOM"走向"默认可 Vapor"，vdom 成为旧代码的兼容模式；
2. **未来 6~12 个月的主战场是生态**：UI 库适配矩阵、指令/插槽相关的库、SSR 框架完善度，这些决定了 Vapor 的实际可用范围（Q3 雷达持续跟踪中）；
3. **信号化是响应式的终局形态**：alien-signals 这类零开销信号图正在成为标准答案（Solid、Svelte、Preact signals、Vue 已全部站队），面试里"响应式原理"的答案重心会从 Proxy 拦截转向依赖图调度；
4. **对 React 主力开发者的意义**：不必转框架，但这条"编译期化"路线值得盯——React Compiler 是同一趋势的 React 版答卷，两边概念可以互相映射着学。

---

## 8. 面试口径

**问：Vue 3.6 的 Vapor Mode 是什么？**
> 编译模式层面的升级：模板编译产物不再生成 render 函数和 vnode，而是编译期就锁定每个动态节点的更新位置，生成直接 DOM 操作 + 响应式 effect。更新跳过 vnode 分配与 diff，纯 Vapor 应用还能整棵摇掉 VDOM runtime。按 SFC 的 `<script setup vapor>` 逐组件 opt-in，与 VDOM 组件通过 interop 插件共存。

**追问：和 Svelte 有什么本质区别？**
> Svelte 是独立框架、全有或全无；Vapor 是 Vue 的编译模式升级，保留响应式/SFC 心智模型和既有生态，可组件级渐进迁移——迁移成本完全不是一个量级。

**追问：响应式有什么变化？**
> 3.6 把响应式内核重构为基于 alien-signals 算法的信号图，对所有 3.6 应用自动生效（内存约 −14%），与是否开 Vapor 无关；`ref/reactive/computed` 的 API 完全不变。

**坑题**：Vapor 组件里 `@click.delegate` 的事件为什么偶尔"静默不触发"？→ 可委托事件由 document 级单一监听器分发，祖先里 `stopPropagation()` 会吞掉后续分发；需要控制冒泡的场景改用直接绑定。

---

## 9. 参考

- [vuejs/core Releases](https://github.com/vuejs/core/releases) — RC 版本时间线（rc.14，2026-10-30）
- [Vue 3.6 Beta 官方公告（X/@vuejs）](https://x.com/vuejs/status/2003469481163784611) — 宣布 Vapor 与 VDOM 模式功能对等
- [What Is Vue Vapor Mode?（OpenReplay）](https://blog.openreplay.com/vue-vapor-mode) — 编译产物机制、interop、限制清单
- [Vue 3.6: Vapor Mode Makes It the Fastest Vue Yet（Peerigon）](https://www.peerigon.com/en/blog/vue-3-6-vapor-mode) — rc.9 体积实测、指令新签名、迁移框架
- [Vue 3.6 alpha: Vapor Mode arrives（vuejs.school）](https://vuejs.school/community/blog/vue-3-6-alpha-vapor-mode-arrives) — alpha 阶段记录
- [Nuxt 4.6 release notes](https://nuxt.com/blog/v4-6) — Vapor interop 模式
- [Vapor Mode Migration: A Decision Framework（Epicmax）](https://epicmax.co/blog/vue-vapor-mode-migration) — 迁移决策框架
