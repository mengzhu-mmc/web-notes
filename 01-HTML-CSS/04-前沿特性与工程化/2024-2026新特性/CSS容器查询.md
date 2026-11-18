# Container Queries — 容器查询

> 复核于 2026-11-05 | Baseline 2023（Chrome 105 / Safari 16 / Firefox 110）
>
> 一句话：组件按"**自己所在容器**"的尺寸响应，而不是按视口。组件真正可移植的最后一块拼图——同一个卡片放进侧栏是窄布局，放进主区自动变宽布局，改的只有容器宽度。

## 一、媒体查询的病根

媒体查询问的是**视口**。但组件是嵌在布局里的：

```css
/* 视口 1200px，但组件只被分到 240px 的侧栏 —— 媒体查询认为"大屏"，
   给出了宽布局，组件爆炸 */
@media (min-width: 1024px) {
  .card { grid-template-columns: 1fr 1fr; }
}
```

容器查询把响应式的判定单位从页面换成组件的直接容器，组件从此**自带布局逻辑**，放进任何布局都正确。

## 二、核心语法（两步走）

```css
/* 第 1 步：声明容器。inline-size 最常用——只跟踪宽度方向的尺寸变化 */
.card-wrap {
  container-type: inline-size;
  /* 可选命名，解决"多层嵌套时匹配哪个容器" */
  container-name: card-area;
}

/* 第 2 步：查询容器。@container 内的规则只在容器满足条件时生效 */
@container (min-width: 480px) {
  .card {
    grid-template-columns: 96px 1fr;
  }
}

/* 命名查询：跳过最近的容器，精确指定目标 */
@container card-area (min-width: 480px) {
  .card { font-size: 1.05rem; }
}
```

### 容器查询单位（cqw / cqi / cqh / cqb）

```css
/* cqi = 容器内联尺寸的 1%（对应宽度），类似 vw 但是相对容器 */
@container (min-width: 480px) {
  .card h3 {
    font-size: clamp(1rem, 4cqi, 1.5rem);  /* 标题随容器宽度缩放，不随视口 */
  }
}
```

> [!NOTE]
> 单位对照：`cqw`/`cqh` 永远相对最近**尺寸容器**的宽/高；`cqi`/`cqb` 相对内联/块方向（跟随书写模式）。中文/横排场景 cqi ≈ cqw。未声明容器时回退到小视口单位，不会直接报错——这种静默回退是排查"字号怎么不对"的常见来源。

## 三、style 查询（2025-2026 落地中）

容器查询不止查尺寸，还能查**样式**：

```css
/* 查询容器的自定义属性值 —— 主题作用域的官方解法 */
.card-wrap {
  container-type: inline-size;
  --tone: light;
}
.card-wrap[data-theme="dark"] {
  --tone: dark;
}

@container style(--tone: dark) {
  .card { background: #1e293b; color: #e2e8f0; }
}
```

> [!NOTE]
> style 查询目前（2026-11）Chrome 支持最完整，Firefox/Safari 在推进中。生产使用前查 [webstatus.dev](https://webstatus.dev) 确认最新 Baseline 状态；尺寸查询（本文主体）无此顾虑。

## 四、坑表

| 坑 | 说明 | 正确姿势 |
| --- | --- | --- |
| 忘写 `container-type` | 没有容器声明，@container 永远不匹配（静默失效） | 容器元素必加 `container-type: inline-size` |
| 用 `size` 导致内容塌陷 | `container-type: size` 要求元素有**确定高度**，auto 高度的块会被压成 0 | 默认用 `inline-size`，确需双向查询时给容器定高 |
| 容器自己是查询对象 | @container 规则影响**容器内部**元素，写容器自己的样式不生效 | 规则写在子元素选择器上 |
| 嵌套容器匹配歧义 | 内层命中最近的容器 | 用 `container-name` 显式指定 |
| cqi 单位"没生效" | 附近没有容器时回退为 vw | 确认容器声明链路完整 |

## 五、与媒体查询的分工

| 判定依据 | 用谁 | 典型例子 |
| --- | --- | --- |
| 视口整体布局（导航、栅格切分） | 媒体查询 | 1200px 以下侧栏收起 |
| 组件随所在区域变化 | **容器查询** | 卡片在侧栏/主区两种形态 |
| 深浅色、用户偏好 | 媒体查询 | prefers-color-scheme |

原则：**布局骨架看视口，组件形态看容器**。两者是叠加关系，不是替代关系。

## 六、面试速答

- **容器查询和媒体查询的区别？** 判定单位不同：媒体查询看视口，容器查询看组件所在容器；容器查询让组件拥有自包含的响应式逻辑，是设计系统/微前端场景的布局基础
- **container-type 有哪几种？** `inline-size`（跟踪宽度，最常用）、`size`（宽高都跟踪，但要求确定高度）、`normal`（不建立查询容器但可被 style 查询？——不，normal 不建立任何容器）。答前两种加"必须显式声明"即可
- **cqi 是什么？** 容器内联尺寸的 1%，相当于"容器版 vw"，用于字号/间距随容器缩放

## 相关笔记

- [CSS新特性-2026全图](./CSS新特性-2026全图.md)
- [CSS-has父选择器](./CSS-has父选择器.md) — :has 做关系联动，容器查询做尺寸联动，常组合使用
- [CSS-property注册自定义属性](./CSS-property注册自定义属性.md) — style 查询依赖自定义属性
- [CSS现代布局技术-2026](./CSS现代布局技术-2026.md)
