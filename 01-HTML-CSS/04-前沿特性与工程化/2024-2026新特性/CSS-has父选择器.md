# :has() — 父选择器与"前瞻选择器"

> 复核于 2026-11-05 | Baseline 2023（Chrome 105 / Safari 15.4 / Firefox 121）
>
> 一句话：CSS 第一次获得"根据**后代/后续兄弟**的状态选中**祖先/前面兄弟**"的能力。十余年的"父选择器"呼声落地的产物，删除表单校验、卡片布局这类 JS 胶水代码的头号工具。

## 一、心智模型

`:has()` 是**关系型伪类**：匹配"内部满足条件的"元素。

```css
/* 读法：选中"含有 <img> 的"卡片 */
.card:has(img) { }

/* 读法：选中"含有 hover 状态的图片的"卡片 —— 父级联动子级状态 */
.card:has(img:hover) { }

/* 读法：选中"后面紧跟 label 的" input —— 向前看的选择器 */
input:has(+ label) { }
```

过去要这种效果只能：JS 加 class、或者倒转 DOM 结构硬凑。现在一行 CSS。

## 二、实战场景

### 1. 表单校验提示（无 JS）

```css
/* 输入框非法时：高亮它前面的 label，并显示容器级提示 */
.field:has(input:user-invalid) {
  --state-color: #ef4444;
}
.field:has(input:user-invalid) label {
  color: var(--state-color);
}
.form:has(input:user-invalid) .submit-tip {
  display: block;   /* 整个表单层面感知"有非法项" —— 过去必须 JS */
}
```

### 2. 卡片"有图无图"自适应布局

```css
/* 没图时文字占满；有图时左字右图 */
.card {
  display: grid;
  grid-template-columns: 1fr;
}
.card:has(img) {
  grid-template-columns: 1fr 200px;
}
```

### 3. 状态联动（过去 state class 的活）

```css
/* 任意一个弹窗打开时，锁住页面滚动 —— 等价于给 body 加 overflow-hidden */
body:has(dialog[open]) {
  overflow: hidden;
}

/* 页面里出现了广告拦截提示，整体降透明度 */
main:has(.adblock-warning) {
  filter: grayscale(1);
}
```

### 4. 全选/半选（checkbox 组）

```css
/* 组内所有子项都勾选时，"全选"框打勾 */
#all:has(~ .item input:checked:has(~ * input:not(:checked))) { }
/* 简化常用版：子项勾选数变化通过兄弟关系反映到头部 */
fieldset:has(input:not(:checked)) #all {
  background: #ddd;  /* 半选视觉态 */
}
```

## 三、坑表

| 坑 | 说明 | 应对 |
| --- | --- | --- |
| `:has()` 内不能嵌 `:has()` | 规范禁止，防止指数级匹配 | 拆成两层选择器或加辅助 class |
| `:has()` 内不能用伪元素 | `::before` 等在参数里非法 | 用真实子元素或伪类 |
| 大范围使用有重排成本 | 子树任何相关变化都会触发祖先重查 | 作用域控制在小组件内，别挂 body 级高频联动 |
| 列表长且选择器复杂 | 如 `li:has(li:has(...))` 链式嵌套 | 保持一层 :has + 简单参数 |

> [!NOTE]
> 性能上浏览器已做 Bloom Filter 优化，常规使用（组件级）不用担心；但"body:has(...) 页面级联动"这类写法会让每次 DOM 变更都做大范围匹配，能用容器组件包裹就不要挂到根。

## 四、面试速答

- **:has() 解决了什么根本问题？** CSS 选择器只能"向后看"（祖先选后代），:has 引入向前/向内看的能力，使大量 UI 联动状态从 JS 转移到 CSS
- **:has() 为什么迟到了二十年？** 实现代价高：子树变化要反向通知祖先重新匹配，引擎需要增量匹配优化，直到 Blink 的实现方案成熟才落地
- **:user-invalid 和 :invalid 区别？** :invalid 在页面加载即命中（空必填项直接红），:user-invalid 在用户交互过之后才生效——表单体验的关键差别

## 相关笔记

- [CSS新特性-2026全图](./CSS新特性-2026全图.md)
- [CSS-property注册自定义属性](./CSS-property注册自定义属性.md)、[CSS容器查询](./CSS容器查询.md)
- [CSS交互特性-hover与popover弹出框](./CSS交互特性-hover与popover弹出框.md) — :has 常与 popover 联动
