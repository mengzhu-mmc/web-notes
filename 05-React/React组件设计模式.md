# React组件设计模式

组件接口应让合法用法自然、错误用法难写，并把状态与资源的所有权说清楚。本文按接口契约讲组合、受控状态、复用形式与可访问性；Hook 内部机制放在[Hooks 主干](./ReactHooks原理与实战避坑.md)，身份保留放在[渲染主干](./React渲染原理与并发调度.md)。

## 一、先确定状态拥有者与变化通知

受控组件由调用者传入当前值，事件只报告“用户希望变成什么”；非受控组件内部保存值，调用者提供初值。`defaultValue` 通常只参与初始化，之后 prop 变化不代表强制重置。

以下组件选择原生按钮作为开关宿主，使用联合类型防止受控与非受控参数混用。示例适用于 React + TypeScript：

```tsx
import { useState } from "react";

type ToggleProps = { label: string; disabled?: boolean } & (
  | {
      pressed: boolean;
      onPressedChange: (value: boolean) => void;
      defaultPressed?: never;
    }
  | {
      pressed?: never;
      defaultPressed?: boolean;
      onPressedChange?: (value: boolean) => void;
    }
);

export function ToggleButton(props: ToggleProps) {
  const [internal, setInternal] = useState(props.defaultPressed ?? false);
  const controlled = props.pressed !== undefined;
  const pressed = props.pressed ?? internal;

  function toggle() {
    const next = !pressed;
    if (!controlled) setInternal(next);
    props.onPressedChange?.(next);
  }

  return (
    <button
      type="button"
      disabled={props.disabled}
      aria-pressed={pressed}
      onClick={toggle}
    >
      {props.label}
    </button>
  );
}
```

这个示例不支持组件存活期间切换控制模式；这是 API 契约，TypeScript 不能检查跨 render 的历史。受控调用者若不更新 `pressed`，界面保持原值符合设计。`onPressedChange` 在事件中执行，不能放进 state updater，因为 updater 应纯净且可能重算。

`button` 自带焦点与键盘激活行为，`aria-pressed` 表达开关状态，`type="button"` 避免在表单中意外提交。类型系统约束输入形状，语义元素保障交互基础，两者各有职责。参考：[受控与非受控组件](https://react.dev/learn/sharing-state-between-components)、[按钮交互模式](https://www.w3.org/WAI/ARIA/apg/patterns/button/)。

## 二、用组合表达变化，避免布尔参数组合爆炸

当 Card 出现 `showHeader/showFooter/isCompact/isError/isLoading/isSelectable`，先判断哪些是互斥状态、哪些是可替换内容。互斥状态用联合类型；内容用命名插槽；只有需要组件拥有语义的变化才进入专用 prop。

```tsx
import type { ReactNode } from "react";

type CardProps = {
  title: ReactNode;
  children: ReactNode;
  actions?: ReactNode;
};

export function Card({ title, children, actions }: CardProps) {
  return (
    <section>
      <header>{title}</header>
      <div>{children}</div>
      {actions != null && <footer>{actions}</footer>}
    </section>
  );
}
```

组合让调用者提供内容，不意味着任意位置都应开放任意 DOM。组件库仍需定义标题层级、焦点顺序、禁用语义和样式边界。不要用无约束的 `...props` 把内部控制字段全部透传到 DOM，也不要为了“灵活”让业务调用者重复实现每个无障碍细节。

## 三、Hook、Render Props 与 HOC 是不同的复用接口

| 形式                 | 使用者拿到什么                 | 适合情形                     | 代价与注意点                                      |
| -------------------- | ------------------------------ | ---------------------------- | ------------------------------------------------- |
| 自定义 Hook          | 状态、动作、订阅能力           | 调用者自行组合 UI            | 每次调用不自动共享状态；不能在任意回调里调用      |
| Render Props         | 由组件在适当位置调用的渲染函数 | 宿主掌握时机，调用者决定内容 | 回调不是组件边界，不在普通 render 回调内调用 Hook |
| HOC                  | 一个经过包装的组件类型         | 适配第三方/类组件或统一包装  | props/ref/静态成员契约、来源可追踪性              |
| 普通 children / 插槽 | React 节点                     | 简单内容组合                 | 对宿主内部数据没有天然访问能力                    |

不要把 HOC 和 Render Props 统一标为错误旧写法。虚拟列表的单元格渲染、第三方组件适配等仍有合适用例。若 render prop 中需要 Hook，将它提成独立组件，再返回 `<Cell />`，不要直接在回调里调用 `useState`。

HOC 必须在稳定位置创建。若在父组件 render 内执行 `withFeature(Child)`，每次可能得到新组件类型，子树状态随之重置。注入字段要避免覆盖调用者同名 prop；包装不会自动保留被包装组件的静态方法。

React 19 函数组件可把 ref 作为 prop 接收并向下传递；兼容 React 18 时通常仍使用 `forwardRef`。旧教程“ref 一律指向最外层 HOC”并不完整，实际行为由组件类型、版本和透传实现决定。需要命令式接口时只暴露必要能力，例如 `focus`，避免暴露整个内部状态。参考：[React 的调用规则](https://react.dev/reference/rules/react-calls-components-and-hooks)、[forwardRef 版本说明](https://react.dev/reference/react/forwardRef)。

## 四、复合组件共享协议，也承担完整交互

Tabs、Menu、Accordion 由多个协作子组件组成，可以通过 Context 共享当前值、动作和 ID。Context 使中间布局组件不必透传全部数据；它并非唯一实现方式，也不会自动实现键盘导航。

```tsx
// 使用形态示意，Tabs 由成熟组件库或项目实现提供
<Tabs value={activeTab} onValueChange={setActiveTab}>
  <Tabs.List aria-label="订单视图">
    <Tabs.Trigger value="all">全部</Tabs.Trigger>
    <Tabs.Trigger value="mine">我的</Tabs.Trigger>
  </Tabs.List>
  <Tabs.Content value="all">
    <AllOrders />
  </Tabs.Content>
  <Tabs.Content value="mine">
    <MyOrders />
  </Tabs.Content>
</Tabs>
```

此片段不是可直接拷贝的 Tabs 实现。真正交付 Tabs 至少需要：

- `tablist/tab/tabpanel` 的角色、名称及关联 ID。
- 选中状态与焦点分别管理；方向键、Home/End、Tab 的移动规则。
- 自动激活或手动激活的选择，慢内容不应导致焦点移动时频繁等待。
- 隐藏面板的卸载/保留策略、状态保存、惰性加载和焦点恢复。
- 嵌套组件作用域隔离；缺少 Provider 时给出可定位的使用错误。

把 `role="tab"` 贴在普通按钮上，不等于已经实现 Tabs。没有必要手写时使用已验证的无障碍基础组件；需要自行实现时按行为清单验证。参考：[WAI-ARIA Tabs 模式](https://www.w3.org/WAI/ARIA/apg/patterns/tabs/)。

## 五、异步边界：谁负责等待、失败与恢复

组件 props 至少要区分首次加载、带旧数据的刷新、空结果和错误。错误不是统一用 `null` 表示：用户应能区分“没有数据”和“尚未拿到数据”。

Suspense 显示受支持资源的等待状态；普通 Effect 中 fetch 不会自动触发它。Error Boundary 捕获相应子树渲染错误，也不会自动捕获每个事件处理器或任意 Promise 拒绝。请求层应处理 HTTP/解析/业务错误，再把状态交给 UI。不要为讲设计模式重新复制一套遗漏取消和竞态的数据请求组件；复用[Hooks 请求章节](./ReactHooks原理与实战避坑.md)并明确生产数据层。

重试按钮的契约是重新发起哪项操作、保留什么草稿、是否可重复执行。切换实体时可用 key 重建编辑器，但普通后台刷新不应随意改变 key，把用户未保存内容全部清空。服务端组件向客户端传递的接口还受序列化与信任边界约束，见[现代 API 与 RSC](./React现代API与ServerComponents.md)。

## 六、从调用点验证接口质量

不要只看组件实现内部是否优雅。至少写出默认用法、受控用法、错误/空态、禁用状态和嵌套用法，检查调用者是否需要了解内部细节才能正确使用。性能优化应针对实际传播与测量，不能仅因 callback 是新函数就判定存在问题。

**问题：为什么把回调放进 state updater 会破坏组件接口的可预测性？**

答案填写：

> （在此填写）
> 核对：updater 用于纯计算，可能重复调用；通知与网络请求属于事件或明确的外部同步过程。

**练习：为保存表单列出四种状态，以及每种状态可触发的动作。再决定字段由表单还是父页面拥有。**

答案填写：

> （在此填写状态、动作、拥有者、失败恢复和键盘交互要求）
