# ReactHooks原理与实战避坑

Hooks 将状态和副作用绑定到组件的渲染生命周期。理解它们需要三个模型：每次 render 的闭包快照、稳定的调用顺序、与外部系统同步的生命周期。

## 一、状态放在 React 管理的数据中，不在局部变量里

组件函数每次执行都会创建新的局部变量，但 Hook 状态由 React 关联到组件身份。普通状态 Hook 的调用顺序帮助 React 匹配前后状态槽位；自定义 Hook 复用的是逻辑，每次调用默认有独立状态，不会自动共享。

因此不能在条件或循环里调用 `useState/useEffect`。React 19 的 `use` 是有特殊规则的 API，可以在某些条件和循环中读取资源，仍必须在组件或 Hook 中调用，且不能随意包在 try/catch 中。不要将这一例外推广到全部 Hooks。参考：[Hooks 规则](https://react.dev/reference/rules/rules-of-hooks)、[use](https://react.dev/reference/react/use)。

## 二、闭包“过期”是快照语义的结果

事件和 Effect 捕获创建它们那次 render 的值。异步回调稍后执行时，读到旧值并不表示变量被 React 锁住，而是闭包仍属于旧快照。

| 真实需求                    | 常用方案                 | 不宜用法                  |
| --------------------------- | ------------------------ | ------------------------- |
| 根据前一个状态更新          | `setState(prev => next)` | 依赖旧闭包多次加一        |
| 值变化就重新同步            | 把值放入 Effect 依赖     | 故意漏依赖                |
| 保存不触发渲染的实例或序号  | `useRef`                 | 用 ref 代替应显示的 state |
| Effect 事件读取最新已提交值 | `useEffectEvent`         | 通用点击回调或依赖逃生门  |

函数式 updater 只解决“从前值计算后值”，不能让回调中所有 props 都自动变新。ref 更新不会触发 render，也不能保证任意外部 store 的一致性。

## 三、Effect 是同步过程，不是生命周期名称翻译

把 Effect 写成“连接某个外部系统”的 setup/cleanup 对：依赖改变时解除旧同步，再建立新同步；卸载时解除。Effect 依赖表达同步所依赖的响应式值，不能由“我想执行几次”决定。

例如连接聊天室依赖 `roomId`；主题只影响连接成功时的通知，可以通过 Effect Event 表达。但如果主题会改变连接协议或服务器地址，它就是同步依赖，不能藏起来。`useEffectEvent` 的完整边界见 [现代交互专题](./React现代交互与前沿能力.md)。

纯派生值在 render 计算，用户提交在事件处理，外部同步才进入 Effect。用 Effect 从 props 复制 state 往往带来一次旧状态提交和额外 render，并引入双份数据来源。参考：[你可能不需要 Effect](https://react.dev/learn/you-might-not-need-an-effect)、[响应式 Effect 生命周期](https://react.dev/learn/lifecycle-of-reactive-effects)。

## 四、请求竞态：取消与忽略结果分别负责什么

下面是浏览器 fetch 的小型 Hook。它明确处理旧请求、卸载和 HTTP 错误；生产项目还可使用缓存数据层处理去重、重试与 Suspense。

```tsx
import { useEffect, useState } from "react";

type LoadState =
  | { status: "loading" }
  | { status: "success"; text: string }
  | { status: "error"; message: string };

export function useText(url: string): LoadState {
  const [state, setState] = useState<LoadState>({ status: "loading" });

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    setState({ status: "loading" });

    async function load() {
      try {
        const response = await fetch(url, { signal: controller.signal });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const text = await response.text();
        if (active) setState({ status: "success", text });
      } catch (error) {
        if (!active || controller.signal.aborted) return;
        setState({
          status: "error",
          message: error instanceof Error ? error.message : "请求失败",
        });
      }
    }

    void load();
    return () => {
      active = false;
      controller.abort();
    };
  }, [url]);

  return state;
}
```

`abort` 尝试终止客户端操作、节省资源；`active` 防止已经进入后续逻辑的旧结果写回。取消客户端请求不代表服务端写操作被回滚。URL 改变后、Effect 执行前仍可能短暂得到上一次 state；需要严格按资源区分显示时，把资源 key 纳入状态或使用成熟数据层，而不是把这个最小 Hook 当成完备缓存方案。

验证时让 A 请求比 B 更晚完成，再快速切换 A → B，观察最终是否仍显示 B；再模拟卸载和非 2xx 响应。参考：[useEffect 的请求竞态示例](https://react.dev/reference/react/useEffect)、[Fetch](https://developer.mozilla.org/en-US/docs/Web/API/Fetch_API/Using_Fetch)。

## 五、为什么依赖对象会不断触发 Effect

React 按 `Object.is` 比较依赖；每次 render 创建的新对象、数组或函数引用通常不同。解决顺序：先判断 Effect 是否必要，再把只在 Effect 中用的创建逻辑移入 Effect，或依赖稳定的原始值。确有跨 render 复用价值时才用 memo。

`useMemo` 是性能优化，不是“必须永远保存此对象”的语义保证。连接实例和订阅生命周期应由 Effect 管理，不能只靠 memo 让连接不重建。也不要为了降低执行次数而 suppress exhaustive-deps。

## 六、自定义 Hook 的契约

一个好的 Hook 明确输入、输出、状态转换和资源所有权。例如请求 Hook 要说明谁取消、是否缓存、重试范围、并发写回规则与错误传播；DOM Hook 要说明目标节点变化后何时重新订阅。

不要把不相关的生命周期回调全部塞进“万能 Hook”；不要用 `useMount` 隐藏真实依赖。组件负责 UI 组合，Hook 负责可复用的响应式逻辑，两者不是互相替代。

<a id="custom-hook-contract"></a>

### 组件、Hook 与普通函数如何分工

| 形式                        | 谁管理身份与生命周期              | 适合承载什么                         |
| --------------------------- | --------------------------------- | ------------------------------------ |
| 组件 `<Counter />`          | React 以树中位置、类型和 key 管理 | 可组合的界面、局部状态和生命周期边界 |
| 自定义 Hook `useCounter()`  | 状态槽位属于调用它的组件          | 可复用的状态逻辑、订阅与清理协议     |
| 普通函数 `calculateTotal()` | 调用方管理                        | 不依赖 React 生命周期的计算和转换    |

自定义 Hook 不会因为 `use` 前缀获得独立 Fiber。命名约定让人、lint 和编译工具识别规则；React 运行时并非扫描函数名来分配状态。把内部调用 `useState` 的函数改名为 `getCounter` 不会可靠地产生某个运行时错误，却违反可静态检查的 Hook 契约。

```tsx
import { useState } from "react";

function useCounter(initial: number) {
  const [count, setCount] = useState(initial);
  return {
    count,
    increment: () => setCount((value) => value + 1),
    reset: () => setCount(initial),
  };
}

export function TwoCounters() {
  const left = useCounter(0);
  const right = useCounter(10);
  return (
    <>
      <button onClick={left.increment}>左：{left.count}</button>
      <button onClick={right.increment}>右：{right.count}</button>
    </>
  );
}
```

两次调用内部的 `useState` 占据不同状态位置，点击左侧不改变右侧。`initial` 改变不会自动重置已经创建的 state；这里的 `reset` 明确使用当前 render 的 `initial`。若 Hook 读取同一个 Context 或外部 store，调用者可以共享那个数据源；因此“同名 Hook 的结果永远独立”也不准确。

Hook 技术上可以返回 React 节点，返回 JSX 本身不等于执行了副作用。是否这样设计取决于接口是否清楚；大多数通用 Hook 返回数据和动作更便于组合。尤其不要在 Hook 每次调用时创建一个新组件函数再让外部作为组件类型渲染，这会改变身份并可能重置子树状态。复用模式和受控契约见[组件设计](./React组件设计模式.md)，共享状态见[状态管理](./React状态管理方案对比.md)。

参考：[自定义 Hook 复用逻辑](https://react.dev/learn/reusing-logic-with-custom-hooks)、[React 调用组件与 Hooks 的规则](https://react.dev/reference/rules/react-calls-components-and-hooks)。

## 七、复述与自测

**问题：把所有变量放进 ref，就能解决闭包问题吗？**

答案填写：

> （在此填写）
> 核对：ref 不触发渲染、绕开响应式依赖；可能隐藏同步关系；外部快照一致性也未解决。

**问题：Strict Mode 为什么能暴露订阅泄漏？**

答案填写：

> （在此填写）
> 核对：开发环境的额外 setup/cleanup 检查能发现清理不完整；修复资源所有权，不应只移除 Strict Mode。
