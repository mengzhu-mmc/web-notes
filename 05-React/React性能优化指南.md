# React性能优化指南

优化从一个可复现的用户现象开始：输入延迟、列表滚动卡顿、路由等待或内存不断增长。先确定成本发生在哪一层，再选择优化；组件函数少执行几次不是最终目标。

本文合并原速记、标准答案和深挖索引，保留一套问题、机制与练习。调度机制见 [渲染与并发](./React渲染原理与并发调度.md)，自动记忆化见 [Compiler](./ReactCompiler自动记忆化.md)。

## 一、建立可比较的基线

记录相同设备、构建模式、数据规模、缓存状态和操作步骤。React DevTools Profiler 观察组件 render 与 commit，浏览器 Performance 观察 JS、样式、布局、绘制与长任务，线上指标观察真实分布。

```text
交互等待 = 排队延迟 + 事件处理 + 更新计算 + 提交/布局 + 呈现等待
```

这只是定位模型，阶段可能重叠，不能把不同工具的数字机械相加。开发 Strict Mode、调试工具和生产构建的开销不同；不要把 console 日志次数当成生产性能结论。参考：[Profiler](https://react.dev/reference/react/Profiler)、[React Performance Tracks](https://react.dev/reference/dev-tools/react-performance-tracks)。

## 二、状态归属比机械 memo 更优先

把输入框草稿、悬停等局部状态留在实际需要它的最小范围，避免放进整页或全局 Provider。真正需要多处共享的状态才提升；派生值尽量由一个事实来源计算，避免 Effect 复制状态造成额外更新链。

组合也能减少无关工作：一个负责弹窗开关的外壳接收稳定 children，与外壳每次执行都创建整棵复杂内容不同。但 props 来源、Context 和子组件自己的状态仍会触发更新，不能只看 JSX 写在哪里。

Context 使用者会在相应 value 改变时更新，外层 memo 无法阻止它消费新 Context。可按更新频率拆分 Context、分离数据与动作、使用选择性订阅的外部 store；不要仅给一个大对象加 useMemo 后假定全部解决。

## 三、memo、useMemo、useCallback 缓存不同东西

| API           | 复用对象               | 生效条件             | 成本               |
| ------------- | ---------------------- | -------------------- | ------------------ |
| `memo`        | 组件渲染结果的复用机会 | props 等相关输入未变 | 比较、内存与复杂度 |
| `useMemo`     | 纯计算结果             | 依赖未变             | 依赖比较与保存结果 |
| `useCallback` | 函数引用               | 依赖未变             | 保存闭包和比较     |

React 默认按 Object.is 比较 memo 的各个 prop；对象每次新建会破坏相等性，但新建对象本身不是普遍性能错误。只有它参与昂贵 memo 边界、依赖或订阅时，稳定引用才可能有实际收益。

```tsx
import { memo, useCallback, useState } from "react";

type Item = { id: string; title: string; selected: boolean };
const Row = memo(function Row({ item, toggle }: {
  item: Item; toggle: (id: string) => void;
}) {
  return <button aria-pressed={item.selected} onClick={() => toggle(item.id)}>
    {item.title}
  </button>;
});

export function SelectionList({ initialItems }: { initialItems: Item[] }) {
  const [items, setItems] = useState(initialItems);
  const toggle = useCallback((id: string) => {
    setItems(current => current.map(item => item.id === id
      ? { ...item, selected: !item.selected } : item));
  }, []);
  return <>{items.map(item => <Row key={item.id} item={item} toggle={toggle} />)}</>;
}
```

此例保留未修改 item 的引用，给 Row 同一个 toggle，因此没有变化的行有机会复用。若每次 map 都复制所有 item，或把 `() => toggle(id)` 在父级作为新 prop 传下去，复用条件会改变。Compiler 已覆盖时，手工 memo 是否仍有价值需测量。

自定义比较器必须比较影响输出与行为的所有 props，包括函数；忽略一个捕获旧状态的回调可能保留错误闭包。深比较也可能比重新渲染更贵。参考：[memo](https://react.dev/reference/react/memo)、[useMemo](https://react.dev/reference/react/useMemo)、[useCallback](https://react.dev/reference/react/useCallback)。

## 四、优先级优化不等于计算优化

输入状态同步更新，昂贵结果通过 Transition 或 deferred value 延后消费。它改善的是重要更新优先完成的机会；同步大循环仍会卡住，DOM 提交和布局也仍可能昂贵。

完整输入示例与边界见 [渲染调度](./React渲染原理与并发调度.md)。需要减少请求用防抖/缓存，需要减少计算用算法或索引，需要移出主线程用 Worker，需要减少 DOM 用虚拟化；这些不应被统一替换成 startTransition。

## 五、大列表：减少数据工作与宿主工作

分页减少一次获取与处理的数据，虚拟列表只渲染可见窗口及适当 overscan。两者可组合，但要保留稳定实体 key、滚动锚点、键盘可达性与加载状态。

动态高度比固定高度复杂：测量结果变化会改变偏移，图片加载和字体变化可能使滚动位置跳动；需要缓存测量、补偿锚点并避免读写交错。若列表内存在聚焦输入，移出窗口时卸载会影响编辑体验，需明确保留策略。

`content-visibility` 可以减少屏外渲染工作，但节点仍在 DOM 中，内存与部分业务计算并未消失。虚拟化与 CSS 跳过渲染的边界见 [大量 DOM 优化](../08-网络与浏览器/性能优化/大量DOM节点优化方案.md)。

## 六、拆包要对齐用户路径

`lazy(() => import(...))` 创建代码加载边界，Suspense 负责等待 UI。把真正低频且大的功能延后，可降低初始成本；把关键首屏拆成很多串行依赖，则可能增加瀑布。

```tsx
import { lazy, Suspense, useState } from "react";

// 片段：项目需要提供默认导出的 ./ChartPanel 模块
const ChartPanel = lazy(() => import("./ChartPanel"));
export function OptionalChart() {
  const [open, setOpen] = useState(false);
  return <>
    <button onClick={() => setOpen(true)}>显示图表</button>
    {open && <Suspense fallback={<p>图表加载中</p>}><ChartPanel /></Suspense>}
  </>;
}
```

生产中还需错误边界和失败恢复；预取应由真实使用概率决定，不能把所有懒加载模块又提前全下载。旧页面加载已删除 chunk 的问题属于发布策略，不能只在组件内无限 reload。

## 七、Effect、内存与第三方实例

订阅、定时器、观察器和图表实例需要明确清理与节点变化处理。多次进入退出页面后内存增长，先区分可回收峰值、缓存保留与实际泄漏；看保留路径和多轮回收后趋势。

把状态搬进 ref 不自动提升性能，也可能隐藏 UI 更新。render 中读写外部可变对象会影响并发与 Compiler 假设。Activity 隐藏会清理 Effect，但保留状态仍有内存代价，见 [现代交互](./React现代交互与前沿能力.md)。

## 八、SSR与Compiler各优化哪段成本

SSR 让内容可在客户端代码执行前出现，但还需水合；RSC 可减少某些组件代码下发，但网络 payload、服务器数据访问和边界设计仍有成本。Compiler 自动推导记忆化，但不代替算法、资源加载和 DOM 规模控制。

不应把不同框架概括成“React 全靠手动优化、Vue 天生只更新正确节点”。两者都有编译、运行时追踪、组件边界和工程约束，选择和优化必须在同一场景测量。

## 九、排障决策表

| 证据                          | 优先行动                          | 复测指标                  |
| ----------------------------- | --------------------------------- | ------------------------- |
| 相同 props 的昂贵 render 重复 | 状态下沉、稳定输入、memo/Compiler | render 时间、真实交互延迟 |
| 单函数长计算                  | 改算法、索引、Worker              | 长任务与输入等待          |
| commit/布局明显偏大           | 减 DOM、虚拟化、批量布局读写      | commit、布局与滚动表现    |
| 网络瀑布主导                  | 并行取数、预取、缓存、拆包边界    | 关键内容出现时间          |
| Effect 连锁更新               | 删除冗余状态、修同步依赖          | 额外 commit 与行为正确性  |
| 反复导航内存不回落            | 清理资源、分析保留路径            | 稳态内存、实例数量        |

## 十、集中复习与实践记录

先口述结论，再解释机制、适用条件和代价：

1. memo 为什么挡不住组件自己的 state 或 Context 更新？
2. useCallback 与函数“有没有创建”为什么不是同一个问题？
3. key 改变为什么会丢状态，为什么随机 key 不是性能优化？
4. Transition 为什么不能中断任意同步 JavaScript？
5. 为什么虚拟化能减 DOM，分页能减数据，两者仍可同时需要？
6. Compiler 生效后，哪些瓶颈仍然存在？
7. 如何把 Profiler 的结果与 INP、关键交互和业务体验关联？

答案与案例填写：

> （在此填写）
> 实验记录至少包含原始步骤、数据规模、测量证据、修改、相同条件下复测和失败边界，避免只写“加了 memo，性能提升”。
