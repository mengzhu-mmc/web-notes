# @property — 类型化 CSS 自定义属性

> 复核于 2026-11-05 | Baseline 2024（Chrome 85 / Safari 16.4 / Firefox 128）
>
> 一句话：`--var` 从"只能整体替换的字符串"升级为"有类型、有初始值、可插值的真变量"。它是 CSS 里大多数"以前只能用 JS 做"的动画问题的钥匙。

## 一、为什么需要它？

原生 CSS 变量的两个硬伤：

1. **没有类型**：浏览器把 `--x: 10` 当字符串 `"10"`，`calc()` 时才勉强解析
2. **不能过渡/动画**：`transition` 遇到自定义属性是直接跳变（离散插值）——因为不知道 `"10"` 到 `"20"` 之间是什么

`@property` 把变量注册成有类型声明（syntax）的"一等公民"，浏览器才知道怎么在两个值之间插值。

## 二、核心语法

```css
@property --progress {
  syntax: "<number>";     /* 必填！类型声明，决定如何插值 */
  initial-value: 0;       /* syntax 非 "*" 时必填：未设置时的兜底值 */
  inherits: false;        /* 是否向子元素继承 */
}
```

`syntax` 合法类型：`<length>`、`<number>`、`<percentage>`、`<color>`、`<image>`、`<angle>`、`<integer>`、`<length-percentage>`、`<transform>`，以及任意组合如 `<length> | <percentage>`。`syntax: "*"` 表示万能类型（但此时**不可插值**，等于没注册）。

```css
/* 经典场景：数字滚动（加载百分比）——过去要 JS requestAnimationFrame，
   现在 CSS 自己会数数 */
@property --num {
  syntax: "<integer>";
  initial-value: 0;
  inherits: false;
}

.counter {
  transition: --num 2s;   /* 过渡目标是变量本身，不是用它的属性 */
  counter-reset: num var(--num);
}
.counter::after {
  content: counter(num);  /* 整数变量驱动 counter，显示实时数字 */
}
.counter:hover {
  --num: 100;
}
```

## 三、实战场景清单

| 场景 | 做法 | 过去的替代方案 |
| --- | --- | --- |
| 数字/进度滚动 | 注册 `<integer>`，用 counter 显示 | JS rAF 逐帧更新 |
| 渐变角度/颜色动画 | 注册 `<angle>` / `<color>`，对变量过渡 | @keyframes 全量重写渐变 |
| 主题切换平滑过渡 | 注册 `<color>`，:root 上过渡变量 | 每个属性单独写 transition |
| 拖拽回弹 | JS 只改 `--x`，CSS 负责带阻尼的过渡 | JS 手写弹簧物理 |

```css
/* 主题色平滑切换：一行声明让所有用 var(--brand) 的地方一起过渡 */
@property --brand {
  syntax: "<color>";
  initial-value: #0ea5e9;
  inherits: true;          /* 主题变量必须继承 */
}
:root {
  transition: --brand 0.4s;
}
:root[data-theme="dark"] {
  --brand: #6366f1;
}
```

## 四、坑表

| 坑 | 说明 | 正确姿势 |
| --- | --- | --- |
| `syntax` 忘写尖括号 | `syntax: "number"` 非法，整条注册失效 | 写 `"<number>"` |
| `initial-value` 缺失 | syntax 非 `*` 时必填，缺了注册无效 | 永远带上 |
| 过渡写错目标 | 对 `width` 写 transition 但变的是 `--progress`，不会动 | `transition: --progress .3s` |
| 用了 `syntax: "*"` 还想插值 | 万能类型 = 字符串 = 离散跳变 | 用具体类型 |
| 老浏览器无降级 | 变量仍可用（未注册状态），只是没动画 | 渐进增强，动画是锦上添花 |

> [!NOTE]
> 检测支持：`@supports (background: paint(x))` 不可靠，直接查 `CSS.registerProperty in window`（JS 侧同名 API，两者注册的变量等价）。不支持时变量照常工作，只是无插值——所以 @property 天然是渐进增强。

## 五、面试速答

- **@property 和普通 CSS 变量的区别？** 注册后有类型、初始值、继承语义三要素；未注册变量是任意字符串，不能参与插值和 @keyframes 的中间帧计算
- **为什么注册后就能动画了？** 类型声明让浏览器有了插值算法（如 `<color>` 按色空间插值），动画本质是逐帧插值
- **`inherits: false` 有什么用？** 隔离作用域——比如多个卡片各自维护自己的 `--progress`，互不污染

## 相关笔记

- [CSS新特性-2026全图](./CSS新特性-2026全图.md) — 本目录特性总图
- [CSS-has父选择器](./CSS-has父选择器.md)、[CSS容器查询](./CSS容器查询.md) — 同批补档
- [实用新特性总表-2026](../../../92-前端周报/实用新特性总表-2026.md) — 全库新特性总账
