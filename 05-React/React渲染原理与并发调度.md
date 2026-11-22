# React渲染原理与并发调度

本篇回答一次状态更新怎样变成界面，以及 React 为什么能够中断部分渲染工作。先理解状态快照、组件身份、更新队列和提交，再看 Fiber、Lane 与调度器。内部字段是实现解释，不是应用可依赖的公开 API。

## 一、从状态快照到提交

React 调用组件得到 UI 描述，再比较前后结果并提交必要的宿主变更。一次 render 使用一次状态快照：调用 setter 是请求后续更新，不会修改当前闭包里的变量。render 发生不代表 DOM 一定变化，也不代表这次结果一定提交。参考：[Render and Commit](https://react.dev/learn/render-and-commit)、[State as a Snapshot](https://react.dev/learn/state-as-a-snapshot)。

```mermaid
flowchart LR
  A[事件触发更新] --> B[更新入队并确定优先级]
  B --> C[render 计算候选树]
  C --> D{能够完成本次工作}
  D -->|等待或更高优先级到来| C
  D -->|可以提交| E[commit 修改宿主与处理布局效应]
  E --> F[浏览器绘制与后续被动效应]
```

图中的绘制与被动 Effect 是概念顺序，**不能推导 `useEffect` 永远在绘制后执行**。交互和布局 Effect 引发的更新可能改变时序。需要阻止绘制前的视觉闪动时，才考虑有明确测量理由的 `useLayoutEffect`。

虚拟 DOM 的价值是声明式组合、协调与跨宿主抽象，不是“JS 对象一定比 DOM 快”。React 本身要付出组件执行、分配和比较成本；直接 DOM 更新在特定场景可以更省。最终应测量用户路径，而非背诵绝对性能结论。

<a id="jsx-fragment"></a>

### JSX、Fragment 与返回值：组件可以渲染多个兄弟节点

JSX 是描述元素的语法扩展，构建工具将它变成 JavaScript 调用。经典转换使用 `React.createElement`，自动转换通常从 `react/jsx-runtime` 引入 `jsx/jsxs`。由转换配置决定是否需要 React 标识符在作用域内，不能只根据 React 主版本推断。新转换也不意味着应用不再依赖 React 运行时。

“组件必须返回一个 DOM 根元素”是错误前提。JavaScript 的 `return` 接收一个表达式，但该表达式可以是数组、Fragment、字符串、数字或表示空内容的值。两个没有组合的相邻 JSX 标签是语法问题，不是 React 无法处理多子节点，也不是协调算法必须多包一层 div。

```tsx
import { Fragment } from "react";

type Term = { id: string; name: string; description: string };

export function Glossary({ terms }: { terms: readonly Term[] }) {
  return (
    <dl>
      {terms.map((term) => (
        <Fragment key={term.id}>
          <dt>{term.name}</dt>
          <dd>{term.description}</dd>
        </Fragment>
      ))}
    </dl>
  );
}
```

这里 `dl` 的真实子节点仍是 `dt/dd`，Fragment 提供 React 层的分组身份，不生成 DOM 包裹。数组也能表达兄弟节点；在列表中用稳定 key 标识元素或一组元素，二者没有固定的“推荐星级”。确实需要布局、语义或原生事件边界时，使用合适的真实元素。

短语法 `<>...</>` 不能传 key/ref；完整 Fragment 可传 key，React 19.3 还支持 Fragment ref，相关能力见[现代交互](./React现代交互与前沿能力.md)。Fragment 没有真实盒子，不能把 `className/style` 当作 DOM 属性传给它。不要把“没有 DOM 节点”进一步推导为“任何嵌套调整都保留状态”：单层 Fragment/数组的特殊协调规则不能推广到任意树形变化。

参考：[JSX 书写规则](https://react.dev/learn/writing-markup-with-jsx)、[Fragment 的返回、key、ref 与状态边界](https://react.dev/reference/react/Fragment)。

## 二、组件身份决定状态属于谁

React 在父节点的子树位置中结合元素类型与 key 匹配组件。相同位置、相同类型和身份通常保留状态；类型改变或 key 改变会导致重建。key 只需在同级集合中唯一，不是全局 ID，也不会作为普通 prop 传给组件。参考：[保留与重置状态](https://react.dev/learn/preserving-and-resetting-state)。

```tsx
// 片段：切换文档时有意重置编辑器的本地草稿
<Editor key={document.id} document={document} />
```

列表索引 key 在插入、删除、排序后可能让状态跟着位置走，而非跟着实体走。随机 key 则每次 render 都换身份，导致输入、焦点与状态丢失。错误通常来自身份建模，不是 Diff 算法“不够聪明”。

协调算法使用可预测的启发式匹配，不保证全局最少 DOM 操作。讨论复杂度应限定具体树匹配策略，不能把一般树编辑距离与所有 React 更新直接等同。

## 三、Fiber：把执行进度放到数据结构里

同步递归调用栈难以暂停后恢复。Fiber 使 React 能把组件相关工作、状态和遍历进度放在节点上，由工作循环继续执行。

| 概念字段                       | 作用                               |
| ------------------------------ | ---------------------------------- |
| `child / sibling / return`     | 表达树的父子兄弟关系，便于迭代遍历 |
| `pendingProps / memoizedProps` | 待处理输入和已记忆输入             |
| `memoizedState / updateQueue`  | 状态与更新队列相关信息             |
| `alternate`                    | 当前版本与工作中版本的关联         |
| `flags / subtreeFlags`         | 待提交工作标记                     |
| `lanes / childLanes`           | 节点与子树待处理优先级集合         |

Fiber 仍是树结构的链式表示，不能简称为“整棵树变成一个单向链表”。一个 Fiber 也不必对应一个真实 DOM 节点。

`current` 表示已提交树，`workInProgress` 表示正在计算的候选版本。React 可以废弃未提交工作，用户仍看到旧的完整界面。提交不是“只切一个指针就把 DOM 变了”，实际仍需执行 DOM 修改、ref 和布局相关工作。

内部实现入口：[React reconciler 源码目录](https://github.com/facebook/react/tree/main/packages/react-reconciler/src)。阅读时固定 tag 或 commit，避免把某版字段解释当作永久契约。

## 四、Lane 与 Scheduler 分别解决什么

Lane 用来表达哪些更新待处理、哪些可以一起处理、哪些被挂起或重新唤醒；Scheduler 决定何时把执行机会交给工作循环。它们有关联，但不是同一套“简单的任务优先级数字”。

```text
概念伪代码，不是 React 源码：
选择本轮可工作的更新集合
while 还有工作单元:
    执行一个工作单元
    若允许让出且时间预算已到:
        保存进度，安排后续任务，返回浏览器
完成后提交可以提交的结果
```

这是**协作式调度**：React 只能在受控的工作边界让出，不能强制暂停一个正在执行的长循环。`startTransition(() => verySlowCalculation())` 里的同步计算依然立刻占用主线程；需要 Worker、算法优化或主动分块时，并发 API 不能替代它们。

React 不依赖 `requestIdleCallback` 才能完成调度，也不保证固定的时间片长度。宿主任务机制会随环境和版本变化；不要把某版 `MessageChannel` 路径或一个毫秒常量当成公开保证。

## 五、更新队列为什么要重放

设初始值为 0，先有低优先级更新“加 10”，后有紧急更新“加 1”。紧急渲染可暂时跳过低优先级工作；之后恢复时，需要基于队列关系重放，保留最终正确语义，而不是把旧结果覆盖回去。这是保留基础状态与被跳过更新的原因之一。

函数式 updater 表达“由前一个状态计算下一个状态”：

```tsx
import { useState } from "react";

export function Counter() {
  const [count, setCount] = useState(0);
  return (
    <button
      onClick={() => {
        setCount((n) => n + 1);
        setCount((n) => n + 1);
        setCount((n) => n + 1);
      }}
    >
      {count}
    </button>
  );
}
```

一次点击增加 3；如果三次都写 `setCount(count + 1)`，三次都读取同一个快照，不能当成三个依次增加操作。updater 必须纯净，因为 React 可能为验证或重新计算调用它。参考：[更新队列](https://react.dev/learn/queueing-a-series-of-state-updates)。

## 六、render、commit 与 Effect 的边界

| 阶段                  | 适合做什么                | 不应做什么                     |
| --------------------- | ------------------------- | ------------------------------ |
| render                | 从输入计算 JSX 与派生值   | 请求写入、订阅、改外部可变对象 |
| DOM 提交与布局 Effect | 必要 DOM 测量、绘制前同步 | 大计算、无必要的同步更新       |
| 被动 Effect           | 与外部系统建立或解除同步  | 为纯派生值再维护一份 state     |
| 用户事件              | 明确由交互触发的写操作    | 把请求误放进 render            |

可中断的是适合并发处理的 render 工作，不是所有渲染一律异步；宿主修改阶段也不是一瞬间零成本。大 DOM 提交、复杂布局和重 Effect 仍可能阻塞交互。开发 Strict Mode 的额外调用用于暴露不纯与清理缺陷，不应归咎于“生产一定执行两遍”。

## 七、Transition 与 deferred value：改善优先级，不减少总工作

| 需要                 | API                | 边界                         |
| -------------------- | ------------------ | ---------------------------- |
| 标记非紧急状态更新   | `startTransition`  | 回调立刻运行，不提供 pending |
| 组件内跟踪非紧急更新 | `useTransition`    | 不应控制文本输入值           |
| 延后消费一个值       | `useDeferredValue` | 无固定延迟，不自动防抖请求   |
| 表达等待代码或数据   | `Suspense`         | 不自动识别 Effect 内请求     |

一个完整的列表示例：

```tsx
import { memo, useDeferredValue, useState } from "react";

type Item = { id: string; name: string };

const Results = memo(function Results({
  items,
  query,
}: {
  items: readonly Item[];
  query: string;
}) {
  const normalized = query.trim().toLowerCase();
  return (
    <ul>
      {items
        .filter((item) => item.name.toLowerCase().includes(normalized))
        .map((item) => (
          <li key={item.id}>{item.name}</li>
        ))}
    </ul>
  );
});

export function Search({ items }: { items: readonly Item[] }) {
  const [query, setQuery] = useState("");
  const deferred = useDeferredValue(query);
  const stale = query !== deferred;
  return (
    <section>
      <label>
        搜索
        <input value={query} onChange={(e) => setQuery(e.target.value)} />
      </label>
      <div aria-busy={stale} style={{ opacity: stale ? 0.6 : 1 }}>
        <Results items={items} query={deferred} />
      </div>
    </section>
  );
}
```

这里 memo 让紧急 render 可以跳过输入未变的结果组件；需要保证 `items` 引用稳定，或由已验证的 Compiler 优化提供对应能力。后台那次同步 `filter` 仍不可被强制打断，大数据还需索引、虚拟化或 Worker。

异步 Transition 在 `await` 之后的 setter，按当前文档仍需再次放进 `startTransition`。多个请求完成顺序可能与发起顺序不同；取消、请求序号、框架数据层或 `useActionState` 的顺序语义需另行设计。参考：[useTransition](https://react.dev/reference/react/useTransition)、[useDeferredValue](https://react.dev/reference/react/useDeferredValue)。

## 八、外部 store 为什么需要快照协议

并发 render 可能在两个读取之间被暂停。如果外部可变 store 恰好改变，界面可能读到不一致版本。`useSyncExternalStore` 让 React 通过订阅和快照读取协调一致性；未变时应返回相同快照，变化时给出新的不可变快照，避免每次 `getSnapshot` 都创建新对象。

SSR 还需要一致的 `getServerSnapshot`，确保服务端输出与客户端初次水合读取匹配。该 API 不是自动把外部 store 更新变成非阻塞 Transition；React 必要时会回退为阻塞更新以保持一致。参考：[useSyncExternalStore](https://react.dev/reference/react/useSyncExternalStore)。

## 九、性能排障先划分成本

输入迟钝 → 看事件回调与长任务；render 慢 → 看组件计算和传播；commit 慢 → 看 DOM 数量与布局；等待长 → 看请求和资源瀑布。只统计组件函数打印次数无法区分被放弃的 render、真实提交与浏览器绘制。

**问题：为什么给一个 200ms 同步循环包上 startTransition 仍然卡？**

答案填写：

> （在此填写）
> 核对：回调立即执行；调度只影响被标记的 React 更新；任意同步 JS 没有被自动切片。

后续阅读：[Hooks 与闭包](./ReactHooks原理与实战避坑.md)、[现代 React API](./React现代API与ServerComponents.md)、[Compiler](./ReactCompiler自动记忆化.md)。
