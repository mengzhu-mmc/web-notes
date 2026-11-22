# React状态管理方案对比

状态管理首先是“谁拥有事实、谁允许修改、哪些读者需要更新”的设计问题，然后才是选库。本文维护状态归属、订阅机制与选型；React 调度细节见[渲染原理](./React渲染原理与并发调度.md)，Effect 请求竞态见[Hooks](./ReactHooks原理与实战避坑.md)。

## 一、先给状态分类，再决定放在哪里

以订单页面为例：当前筛选条件、弹窗是否展开、服务器订单列表、未保存表单，都在影响 UI，却不应全部塞进一个全局对象。

| 状态                   | 主要事实来源   | 生命周期与放置位置         | 常见错误                             |
| ---------------------- | -------------- | -------------------------- | ------------------------------------ |
| 弹窗开关、输入草稿     | 当前交互       | 最近的共同拥有者           | 全局保存导致离开页面还残留           |
| 筛选、排序、页码       | 可分享导航     | URL 与路由                 | URL 和 store 各维护一份、不知听谁的  |
| 订单、权限结果         | 服务端         | 查询缓存，按资源身份区分   | 请求结果复制到多个 store             |
| 选中项、跨组件编辑流程 | 客户端领域操作 | 页面级或应用级 store       | 只有 setter，没有允许的状态迁移      |
| 过滤列表、合计、有效性 | 已有状态       | 读取时派生，必要时缓存计算 | 同时保存源数据与派生数据，更新漏一处 |
| DOM 实例、计时器句柄   | 外部资源       | ref 与清理生命周期         | 放入可持久化的业务状态               |

“全局”不是可复用的同义词。先把状态提升到真正需要共享的范围；只有跨越该范围的需求才扩大作用域。对于同一实体，保存 `selectedId` 并从实体表查对象，通常比再保存一份 `selectedItem` 更不容易陈旧。参考：[状态结构](https://react.dev/learn/choosing-the-state-structure)、[组件间共享状态](https://react.dev/learn/sharing-state-between-components)。

## 二、用状态机消除不可能组合

`loading/error/success` 三个布尔值允许同时为真。先定义互斥状态和事件，减少需要靠调用顺序维持的隐含约束：

```ts
type SaveState =
  | { status: "editing"; draft: string }
  | { status: "saving"; draft: string; requestId: number }
  | { status: "saved"; draft: string }
  | { status: "failed"; draft: string; message: string };

type SaveEvent =
  | { type: "change"; value: string }
  | { type: "submit"; requestId: number }
  | { type: "resolve"; requestId: number }
  | { type: "reject"; requestId: number; message: string };

export function reduceSave(state: SaveState, event: SaveEvent): SaveState {
  switch (event.type) {
    case "change":
      return state.status === "saving"
        ? state
        : { status: "editing", draft: event.value };
    case "submit":
      return state.status === "saving"
        ? state
        : {
            status: "saving",
            draft: state.draft,
            requestId: event.requestId,
          };
    case "resolve":
      return state.status === "saving" && state.requestId === event.requestId
        ? { status: "saved", draft: state.draft }
        : state;
    case "reject":
      return state.status === "saving" && state.requestId === event.requestId
        ? { status: "failed", draft: state.draft, message: event.message }
        : state;
  }
}
```

该教学模型选择“保存中不允许编辑”：界面应同步禁用编辑入口。请求由事件处理器或专门的数据层发起，reducer 只接收结果；`requestId` 用于拒绝旧结果，必须由调用方为一次新提交生成，重放同一操作时保留对应身份。需要保存中继续编辑时，应增加已提交快照与草稿版本，不能悄悄换业务含义。

reducer 必须纯净；ID、时间与随机数应在事件创建时确定并放入 action，不能在 reducer 内调用 `Date.now()` 让相同输入得到不同输出。Immer 的草稿写法改变不可变更新的书写方式，不允许副作用。参考：[Redux 风格指南](https://redux.js.org/style-guide/)。

## 三、Context、selector 与外部快照分别解决什么

### Context 传播的是 Provider 的 value

`useContext` 读取最近 Provider 的 value；前后值用 `Object.is` 比较。值变化会使读取它的消费者接收新值，**给消费者套 memo 不能阻止 Context 更新**。memo 主要优化 props 引起的重复工作，不能冻结组件使用的 Context。

拆开状态与 dispatch Context，能让只读取稳定 dispatch 的组件避免订阅 state；按领域拆 Context 能缩小传播范围。`useMemo` 稳定 Provider 的对象，仅能避免“内容没变却每次创建新对象”的传播；真实数据变动仍须通知读者。需要只订阅对象某个切片时，可选择支持 selector 的方案，也可用薄消费者读取 Context 后把小型 props 传给 memo 子组件。参考：[useContext 的更新规则](https://react.dev/reference/react/useContext)。

### selector 不是不执行，而是比较选中结果

假设 store 保存 `{ profile, todos }`，消费者只选 `profile.name`。更新 todos 后，store 仍可能通知订阅者并重新计算 selector；若结果相同，适配层可避免由这次 store 更新触发组件更新。父组件 render、组件自己的 state 或 Context 仍可能让它重新执行，不能说“只有选中字段改变才会渲染”。

引用稳定性属于契约的一部分：对未变化对象尽量保持引用，对变化路径创建新引用。每次 selector 都返回 `{ name: state.profile.name }` 会创建新对象；是否重渲染取决于库和 API 的比较方式，不能假设默认深比较。

### useSyncExternalStore 建立一致快照协议

外部 store 需要提供订阅、清理以及快照读取；没有变化时 `getSnapshot()` 返回相同结果。在使用该协议的适配中，如果 selector 的新对象直接成为 getSnapshot 的结果，就可能导致反复更新；应选择稳定结果，或使用库所支持的切片比较机制，并按具体版本核对。SSR 还需要请求隔离与匹配的初始快照，不能把所有用户共用的模块单例作为会话 store。

参考：[React 外部订阅](https://react.dev/reference/react/useSyncExternalStore)。

<a id="reducer-context"></a>

### reducer + Context 的最小实现与 Redux 边界

下面示例完整展示“状态拥有者 + 两个读取通道”，无需第三方库：

```tsx
import {
  createContext,
  useContext,
  useReducer,
  type Dispatch,
  type ReactNode,
} from "react";

type State = { count: number };
type Action = { type: "increment" } | { type: "reset" };
const StateContext = createContext<State | null>(null);
const DispatchContext = createContext<Dispatch<Action> | null>(null);

function reducer(state: State, action: Action): State {
  switch (action.type) {
    case "increment":
      return { count: state.count + 1 };
    case "reset":
      return state.count === 0 ? state : { count: 0 };
  }
}

export function CounterProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(reducer, { count: 0 });
  return (
    <StateContext.Provider value={state}>
      <DispatchContext.Provider value={dispatch}>
        {children}
      </DispatchContext.Provider>
    </StateContext.Provider>
  );
}

export function useCount() {
  const state = useContext(StateContext);
  if (state === null) throw new Error("useCount 需要 CounterProvider");
  return state.count;
}

export function IncrementButton() {
  const dispatch = useContext(DispatchContext);
  if (dispatch === null)
    throw new Error("IncrementButton 需要 CounterProvider");
  return <button onClick={() => dispatch({ type: "increment" })}>加一</button>;
}
```

拆分让 IncrementButton 不订阅 StateContext，但父组件更新仍可能使它 render。示例没有 selector、中间件、外部 getState 或持久化；它不是 Redux 全功能替代品。React reducer 的 action 可采用应用定义的类型，不是运行时只接受普通对象；Redux 的基础 dispatch 与中间件有另一套契约。

Redux store 在一次同步 dispatch 返回后可通过 getState 读取新状态；React dispatch 安排后续 render，当前闭包 state 不立即改变。因此用 `() => state` 捕获旧 render 来模拟 thunk 的 getState，会产生语义差异，异步之后尤其明显。需要此契约时使用真正的外部 store，不继续给 Context 拼一个看似相同的接口。

Redux 中间件通过 `store => next => action => result` 包装 dispatch，thunk 可处理函数 action；reducer 组合则把根状态分给各子 reducer。二者分别解决执行扩展和状态拆分，不能混同。Redux Toolkit 提供 configureStore/createSlice 等工具，React Redux 提供 Provider/useSelector 等 React 绑定，二者配合使用。

参考：[reducer 与 Context](https://react.dev/learn/scaling-up-with-reducer-and-context)、[Redux store](https://redux.js.org/api/store)、[Redux 中间件](https://redux.js.org/understanding/history-and-design/middleware)。

## 四、按更新模型比较方案

| 方案                       | 更新与依赖模型                        | 有价值的场景                   | 必须承担的约束                               |
| -------------------------- | ------------------------------------- | ------------------------------ | -------------------------------------------- |
| useState / useReducer      | React 内部状态与显式事件              | 局部交互、页面流程             | 明确拥有者与状态迁移                         |
| Context + reducer          | 树内注入、value 传播                  | 作用域配置与共享状态           | 拆传播范围，避免一个 Context 承载全部变化    |
| Redux Toolkit              | action → reducer → store → selector   | 需要显式事件、回放与统一工具链 | 纯 reducer、可序列化数据、切片边界           |
| Zustand                    | store 动作 + selector 订阅            | 希望较小 API、显式控制共享范围 | 不可变更新、稳定 selector、实例生命周期      |
| MobX                       | observable 读取追踪、computed、action | 领域对象关系和派生值较丰富     | 理解追踪发生在哪次同步读取，异步更新边界明确 |
| Jotai                      | atom 与派生依赖图                     | 多个状态单元之间的组合         | atom 身份稳定，store/Provider 生命周期明确   |
| TanStack Query / RTK Query | 资源 key、异步缓存、失效与重新获取    | 服务端数据                     | 身份隔离、陈旧策略、错误与写后收敛           |

不以没有版本、构建条件和采样时点的包体积、下载量或“适合公司规模”排名作结论。库可以组合，前提是它们分别拥有不同事实；例如页面交互用 Zustand、服务端资源用查询缓存，比把同一订单复制进两份状态更清楚。

RTK Query 的缓存失效是否立即重新请求还取决于活跃订阅等条件，不能把 `invalidatesTags` 简化成无条件 fetch。MobX 追踪的是受追踪函数执行中读取的 observable 属性；异步回调里才发生的读取不自动属于此前那次追踪。Jotai 的 atom 定义本身不是“全局状态值”，值由对应 store 保存；Provider 可用于隔离作用域。

参考：[Redux 官方用法](https://redux.js.org/style-guide/)、[MobX 依赖追踪](https://mobx.js.org/understanding-reactivity.html)、[Jotai atom 与 store](https://github.com/pmndrs/jotai/blob/main/docs/core/atom.mdx)。

## 五、服务端状态：缓存 key 是资源身份

`['orders', tenantId, { page, status }]` 描述的是某租户、某页、某筛选条件下的资源。影响查询结果的输入遗漏在 key 外，会让不同请求复用错误结果。权限变化、账号切换也必须参与隔离策略；不把凭据本身写入 key 或日志。

```text
查询输入 → 资源 key → 缓存条目 → 订阅 UI
写请求   → 服务端确认 → 更新已知结果 / 标记相关 key 陈旧
                                      → 必要时重新获取 → 最终收敛
```

乐观更新是在服务端结果未确认时显示预测值，必须定义失败回退、并发写覆盖与最终重新获取。两个乐观修改重叠时，第二次失败不能盲目恢复整份旧快照，把第一次成功也抹掉。按实体/版本关联 mutation，或者序列化同一实体的写入，并以最终服务端结果收敛。

Actions、`useOptimistic` 和 Transition 提供 React 交互语义，不自动成为长期查询缓存或网络幂等协议。不要认为采用新 API 后就不需要资源 key、失效规则和请求取消。参考：[TanStack Query 查询 key](https://tanstack.com/query/latest/docs/framework/react/guides/query-keys)、[现代 React API](./React现代API与ServerComponents.md)。

## 六、持久化、水合与退出登录是同一条生命周期

持久化不是把整个 store `JSON.stringify` 即可：先选择允许保存的字段，标记结构版本，再定义迁移、损坏数据回退和有效期。浏览器存储读出来仍需运行时校验；函数、DOM、Promise 和请求控制器不应进入业务持久化快照。

SSR 场景按请求创建 store，客户端用该请求安全序列化的初值水合。不要在首次 render 就读浏览器存储覆盖初值导致水合不一致。退出或换账号时，清理对应查询缓存、持久化数据和在途请求；使用会话代次或资源身份防止旧请求回来重建前一个账号的状态。原理见[SSR 与请求隔离](./ReactSSR实现原理.md)。

## 七、选型实验与排障

用同一条实际用户路径对比候选，而不是比较最短的 Counter 代码：输入筛选、切页、编辑、保存失败、切账号、返回页面。观察状态归属是否唯一、更新传播是否合理、失败能否恢复，以及调试时能否还原事件顺序。

| 症状             | 先找的证据                        | 优先检查                                |
| ---------------- | --------------------------------- | --------------------------------------- |
| 无关区域频繁更新 | Profiler 与订阅值                 | Provider value、selector 引用、父级更新 |
| UI 不更新        | 修改前后引用与订阅范围            | 原地修改对象、读了未订阅数据            |
| 页面串账号数据   | 请求 key、store 创建位置          | 模块单例、缓存隔离、退出清理            |
| 页面不断渲染     | getSnapshot/selector 连续读取结果 | 每次构造新对象、Effect 反写派生 state   |
| 保存结果倒退     | 请求/实体版本与完成顺序           | 旧响应覆盖、并发乐观回退                |

**问题：为什么 Context value 真实变化时，memo 不能替消费者跳过更新？**

答案填写：

> （在此填写）
> 核对：Context 是组件单独订阅的输入，memo 的 props 比较不能替代这份依赖。

**练习：为订单页画出状态归属，再设计一次“保存期间切换账号”的恢复流程。**

答案填写：

> （在此填写状态拥有者、资源 key、取消策略、旧结果拒绝条件与验证步骤）
