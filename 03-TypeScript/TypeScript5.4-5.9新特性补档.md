# TypeScript 5.4 ~ 5.9 新特性补档

> 复核于 2026-11-05 | 来源：[TS 官方各版本发布公告](https://devblogs.microsoft.com/typescript/)
>
> 定位：本库 TS 版本线原有 5.0/5.2 基础与 TS 6/7 前瞻（[TypeScript6-RC新特性](./TypeScript6-RC新特性.md)），本文补齐中间断档的 5.4~5.9。这些小版本积累的正是日常编码体验的最大变化，面试也最爱从这里面挑。

## 版本速查

| 版本 | 发布 | 一句话记忆 |
| --- | --- | --- |
| 5.4 | 2024-03 | `NoInfer<T>` |
| 5.5 | 2024-06 | **推断类型谓词**（filter 不再丢窄化） |
| 5.6 | 2024-09 | 永真检查报错、`IteratorObject` 类型 |
| 5.7 | 2025-01 | `--rewriteRelativeImportExtensions`、编译缓存提速 |
| 5.8 | 2025-03 | `require(esm)`、`--erasableSyntaxOnly` |
| 5.9 | 2025-08 | `--module node20`、可展开悬浮提示 |

---

## TS 5.4：`NoInfer<T>` — 封住"多余推断"

泛型工具函数的经典坑：默认推断会从**函数体内**的参数反向推 T，导致调用方不传显式泛型时拿到过宽或错误的类型：

```ts
function createStreetLight<C extends string>(colors: C[], defaultColor?: C) {
  return { colors, defaultColor };
}

// 痛点：defaultColor 的位置也会参与推断，把 C 推成了宽联合
createStreetLight(["red", "yellow", "green"], "blue");
// 过去：C 被推断为 "red" | "yellow" | "green" | "blue"（错误却无报错）

// 5.4：NoInfer 包住内部才出现的参数位置，C 只能从 colors 推断
function createStreetLight2<C extends string>(
  colors: C[],
  defaultColor?: NoInfer<C>,   // 这里不参与推断，只校验
) {
  return { colors, defaultColor };
}
createStreetLight2(["red", "yellow", "green"], "blue");
// ✅ 现在正确报错："blue" 不在 colors 里
```

另一项：**闭包收窄保留**——变量完成最后一次赋值之后才创建的闭包，可以继续使用外层的窄化类型（过去一律回退到声明类型，逼人写中间变量）。

## TS 5.5：推断类型谓词（本档含金量最高）

```ts
// 过去：数组 filter 回调写成普通函数，TS 推不出谓词，
// 结果数组类型不会变窄，只能手写类型守卫
const users = ["alice", null, "bob", null] as (string | null)[];
const names1 = users.filter((u) => u !== null);
// 过去：names1 仍是 (string | null)[]

// 5.5：对形如 x !== null / typeof x === "string" 的返回值，
// 自动推断出 u is string 谓词
const names2 = users.filter((u) => u !== null);
// 现在：names2 是 string[] ✅
```

> [!NOTE]
> 触发条件是"函数体只做窄化判断并返回 boolean"。一旦回调里混入别的逻辑（比如 `u !== null && u.length > 0`），推断就失效，仍需显式 `u is string`。工具类型 `TypePredicate` 配合可复用谓词函数。

同版还有：**正则表达式语法检查**（`new RegExp("(")` 直接标红，还能识别部分不支持的组语法）、`--isolatedDeclarations` 预览（让每个文件可独立声明产出，为 6/7 的并行编译铺路）。

## TS 5.6：永真检查与迭代器类型

```ts
// 5.6 把"永远为真/假"的条件判为编译错误——大多是手误：
if (/regex/) {}        // ✅ 报错：正则对象永远为真（本意多半是 .test()）
if (x ?? y) {}         // ✅ 报错：?? 右侧非空时左侧必真
while (true) { ... }   // 不受影响：这是故意的死循环模式

// IteratorObject：给迭代器助手（ES2025 的 .map/.filter/.take）提供类型
// ES2025 运行时新 API 在 TS 侧的类型从此可用，且与数组类型区分开
"abc".split("").values()
  .map((c) => c.toUpperCase())   // 返回 IteratorObject 而不是数组
  .take(2)
  .toArray();                    // ["A", "B"]
```

`--noUncheckedSideEffectImports`：`import "./some.css"` 这类副作用导入默认不校验存在，开启后**导入路径必须真实可解析**——典型的 `import "./foo.css"` 拼错路径从运行时才暴露提前到编译期。

## TS 5.7 & 5.8：面向 Node 运行时的两连发

```jsonc
// 5.7 --rewriteRelativeImportExtensions：.ts 直接引用、产出 .js
// 写 import 时写 .ts 后缀，编译产物自动改写为 .js —— 配合 Node 类型剥离直跑
{
  "compilerOptions": {
    "rewriteRelativeImportExtensions": true,
    "erasableSyntaxOnly": true,      // 5.8：只允许"可剥离"语法
    "target": "es2024"
  }
}
```

- **5.8 `--module nodenext` 下支持 `require(esm)`**：CJS 文件里 `require()` 一个 ESM 模块不再报错（同步 import 的运行时能力 Node 22.12+ 已默认，TS 类型层终于跟上）
- **`--erasableSyntaxOnly`**：enum / namespace / 参数属性会**编译期报错**。这就是 [Node 24/26 类型剥离](../07-Node/Node.js-24与26-LTS新特性.md)的安全开关——同一份代码保证能在 `node server.ts` 直跑

```ts
// 5.8 分支返回收窄：每个分支的 return 各自收窄，联合类型不再整体校验
function f(x: string | number) {
  if (typeof x === "string") {
    return x.toUpperCase();   // 收窄为 string，不受另一分支影响
  }
  return x + 1;               // 收窄为 number
}
```

## TS 5.9：`--module node20` 与编辑器体验

- **`--module node20`**：Node 20 的模块语义定格（该版本线进入维护期后的兼容快照）
- **可展开悬浮提示**（编辑器）：hover 复杂类型时可以展开/折叠对象成员，排查巨型推断类型不再靠复制到 playground
- `import defer * as ns`（延迟加载命名空间，模块体在首次访问属性时才执行）继续完善，按需初始化重模块的官方姿势

---

## 面试速答

- **filter 回调为什么不收窄？** 5.5 之前 TS 只对具名/显式谓词收窄；5.5 起对"仅做窄化判断"的箭头函数自动推断 `x is T`。回调里多一句逻辑就失效——这是高频追问点
- **NoInfer 解决什么？** 泛型函数中"出现在回调/默认值位置的参数反向参与推断"，把 T 推宽导致静默错误；NoInfer 让该位置只校验不推断
- **erasableSyntaxOnly 为什么存在？** Node 类型剥离（strip types）只删类型不生成代码，enum/namespace/参数属性需要代码生成；这个开关在编译期把不可剥离语法全报错，保证 TS 源码 = Node 可直跑的子集

## 相关笔记

- [TypeScript6-RC新特性](./TypeScript6-RC新特性.md) — TS 6 → 7（Go 原生编译器）版本演进
- [TypeScript进阶特性](./TypeScript进阶特性.md) — infer / 条件类型基础（NoInfer 的前置知识）
- [TypeScript编译配置与工程实践](./TypeScript编译配置与工程实践.md) — tsconfig 全景
