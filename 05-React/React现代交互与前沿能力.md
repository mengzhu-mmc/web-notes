# React现代交互与前沿能力

本篇承接 React 19.2 与 19.3 的稳定能力，按问题组织，替代原文逐日期追加的巡检段落。核心是隐藏界面的生命周期、Effect 事件、视觉过渡和浏览器专属渲染；Actions 与 RSC 见 [现代 React 主线](./React现代API与ServerComponents.md)。

版本核对：2026-11-22。官方已发布 React 19.3；View Transitions 与 Fragment Refs 不再按早期 Canary 状态描述。功能稳定不代表所有浏览器、框架和类型定义都已支持相同能力，落地时仍检查运行时和依赖矩阵。参考：[React 19.2](https://react.dev/blog/2025/10/01/react-19-2)、[React 19.3](https://react.dev/blog/2026/09/09/react-19-3)。

## 一、版本地图只维护一份

| 能力                                   | 稳定版本坐标 | 核心问题                             |
| -------------------------------------- | ------------ | ------------------------------------ |
| Activity                               | React 19.2   | 隐藏并保留状态，同时清理 Effect      |
| useEffectEvent                         | React 19.2   | Effect 中事件逻辑读取最新已提交值    |
| Performance Tracks                     | React 19.2   | 在性能轨迹里观察调度与组件工作       |
| prerender/resume 相关扩展、cacheSignal | React 19.2   | 服务端预渲染与缓存生命周期           |
| ViewTransition、addTransitionType      | React 19.3   | 与 React 更新协调的视觉过渡          |
| Fragment Refs                          | React 19.3   | 不额外包 DOM 也能操作一组节点        |
| react-dom 的 browser()                 | React 19.3   | 特定子树在服务端挂起、浏览器继续渲染 |
| Trusted Types 支持改进                 | React 19.3   | 让可信类型对象到达浏览器注入点       |

不要把 React 版本、Compiler 版本、Next.js 版本和浏览器版本合成一个“React 最新全支持”的结论。

## 二、Activity：状态、可见性与 Effect 分开管理

`mode="hidden"` 隐藏子树并清理其 Effect，保留可恢复的状态；隐藏期间仍可能以较低优先级响应新 props，重新显示时重建 Effect。它适合需要来回切换的面板，不是无限页面缓存。参考：[Activity](https://react.dev/reference/react/Activity)。

```tsx
import { Activity, useEffect, useState } from "react";

function CounterPanel() {
  const [count, setCount] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => setCount(n => n + 1), 1000);
    return () => window.clearInterval(timer);
  }, []);
  return <p>可见期间累计：{count}</p>;
}

export function ActivityDemo() {
  const [visible, setVisible] = useState(true);
  return <>
    <button onClick={() => setVisible(v => !v)}>切换面板</button>
    <Activity mode={visible ? "visible" : "hidden"}>
      <CounterPanel />
    </Activity>
  </>;
}
```

观察：隐藏后定时器被清理，重新显示后从保留的 count 继续。对比 CSS 隐藏，它额外管理 Effect；对比卸载，它保留状态。代价是保留子树的内存，Effect 不完整清理、DOM 外部资源和第三方实例仍需业务负责。需要淘汰策略的多标签页不能只靠 Activity 一直累积。

## 三、useEffectEvent：哪些变化应该重建同步

例如一个定时上报过程，`intervalMs` 变化需要重建定时器，而每次上报只需读取当前 `label`。可将后者表达为 Effect 事件：

```tsx
import { useEffect, useEffectEvent } from "react";

export function usePeriodicReport(label: string, intervalMs: number,
  report: (label: string) => void) {
  const onTick = useEffectEvent(() => report(label));

  useEffect(() => {
    const id = window.setInterval(() => onTick(), intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs]);
}
```

它读取调用时最新已提交值，但只能用于本组件 Effect 相关事件，不是传给子组件或 DOM 点击处理器的通用稳定回调。**其函数身份不保证稳定；当前官方文档明确说明会变化。** 不把 Effect Event 放进依赖数组，也不能借它隐藏本应重新同步的依赖。若 `label` 决定订阅地址，它应进入 Effect 依赖，而非藏在 onTick 里。参考：[useEffectEvent](https://react.dev/reference/react/useEffectEvent)。

## 四、ViewTransition：调度与动画是两层

`startTransition` 表达更新优先级；`ViewTransition` 把符合条件的更新交给浏览器视图过渡机制，在旧新视觉状态间协调动画。前者没有自动开启所有动画，后者也不会减少慢计算。

```tsx
import { startTransition, useState, ViewTransition } from "react";

export function DetailsToggle() {
  const [open, setOpen] = useState(false);
  return <>
    <button onClick={() => startTransition(() => setOpen(v => !v))}>
      查看详情
    </button>
    {open && <ViewTransition><p>这里是详情内容。</p></ViewTransition>}
  </>;
}
```

进入、退出、更新与共享元素过渡对应不同树变化。`addTransitionType` 可为一次更新附上“前进/后退”等原因，供动画分类；它不是 Lane 优先级控制 API。Suspense 展示内容与 deferred 更新也可参与过渡。

设计上先确保无动画时功能完整，遵守减少动态效果偏好，避免让本来能立即显示的缓存内容每次等待动画。与第三方 DOM 操作、路由状态及浏览器支持一起验证。参考：[React 19.3 过渡说明](https://react.dev/blog/2026/09/09/react-19-3)、[ViewTransition](https://react.dev/reference/react/ViewTransition)。

## 五、Fragment Refs：没有包裹节点，也有操作范围

显式 `<Fragment ref={...}>` 提供 FragmentInstance，可以对其节点集合进行有限的事件、焦点、测量和观察操作。它不是一个新 DOM 元素，不能假定拥有普通 HTMLElement 的所有属性；短语法 `<>` 也不能承载 ref。

使用前先问：是否真的需要操作一组节点，还是应该让组件暴露更小的命令式能力？事件、测量和焦点方法覆盖的直接/嵌套后代范围并不完全相同，应查具体方法定义。不要为了省一个 div 就牺牲语义容器与无障碍结构。参考：[Fragment](https://react.dev/reference/react/Fragment)。

## 六、browser()：选择性放弃子树的服务端内容

React 19.3 的 `use(browser())` 在服务端触发挂起，客户端继续渲染；最近 Suspense 的 fallback 可进入初始 HTML。适合确实依赖浏览器本地信息的子树，不应默认包住整站。

```tsx
"use client";
import { Suspense, use } from "react";
import { browser } from "react-dom";

function LocalTimeZone() {
  use(browser());
  return <p>{new Intl.DateTimeFormat().resolvedOptions().timeZone}</p>;
}

export function TimeZonePanel() {
  return <Suspense fallback={<p>正在读取时区</p>}>
    <LocalTimeZone />
  </Suspense>;
}
```

代价是这部分真实内容不在服务端 HTML 中，需等待客户端执行。若服务端已有可靠初始数据，优先保持服务端与客户端首次渲染一致，而不是用 browser() 掩盖所有水合错误。参考：[React 19.3 browser 说明](https://react.dev/blog/2026/09/09/react-19-3)。

## 七、服务端能力与安全边界

React 19.2 的预渲染/恢复能力允许把可提前完成的工作与依赖请求数据的后续工作分开，具体静态壳、缓存和请求隔离由框架编排。`cacheSignal` 反映服务器缓存相关工作的生命周期，不能等同于浏览器 fetch 超时器。详细链路统一在 [SSR](./ReactSSR实现原理.md)。

React 19.3 的 Trusted Types 支持让相关对象不被提前强制转成字符串，浏览器才能执行策略检查；它不会自动把危险 HTML 清洗安全。策略创建、清洗库、CSP 和浏览器支持仍需单独配置。Server Component 可渲染从 client 模块导入的 Context Provider，也不意味着它能直接使用客户端 Context 状态。参考：[React 19.3](https://react.dev/blog/2026/09/09/react-19-3)。

## 八、迁移与验证

先锁定 React/React DOM/类型定义及框架兼容版本，确认安全补丁，再选择代表场景试用。依次观察状态保留、Effect 清理、SSR HTML、水合、无障碍焦点、浏览器降级和性能轨迹。稳定 API 也需要正确的应用约束。

**问题：Activity 隐藏、CSS 隐藏、组件卸载有什么不同？**

答案填写：

> （在此填写）
> **问题：为什么 useEffectEvent 不能代替所有 useCallback？**

答案填写：

> （在此填写）
