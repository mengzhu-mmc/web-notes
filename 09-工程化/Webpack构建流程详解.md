# Webpack构建流程详解

Webpack 将入口可达的模块组织成模块图，再按运行与加载需求形成 chunk 图并输出资源。所谓“八步流程”是教学概括，不是八个严格独立、只各执行一次的内部函数。

## 一、Compiler与Compilation

Compiler 管理一次构建配置及其运行生命周期；Compilation 表示某一轮编译中的模块、依赖、chunk 和资源。在 watch 模式中可发生多轮 Compilation，缓存和文件变化影响需要重做的工作。Plugin 通过生命周期钩子参与各阶段，不是只在“最后优化”才执行。

```text
配置与插件初始化
  → 从入口解析模块
  → loader转换与parser收集依赖
  → 构建模块图
  → 优化与构造chunk图
  → 代码生成、压缩和资源输出
```

参考：[Webpack 内部流程](https://webpack.js.org/concepts/under-the-hood/)、[Compiler hooks](https://webpack.js.org/api/compiler-hooks/)。

## 二、Loader与Plugin的职责

Loader 对模块内容进行转换，可能返回代码、source map 和额外元数据；Plugin 可以影响解析、构建、优化和输出等生命周期。普通 loader 执行顺序与 pitch 阶段不同，写自定义转换前先理解调用约定。

例如 TS/JSX 转换只处理语法，不天然完成完整项目类型检查；CSS loader 将样式处理成可被后续链消费的模块，样式注入或提取又由不同工具负责。源码 map 要正确传递，否则线上定位可能指向错误行。详见 [Loader与Plugin](./Webpack自定义Loader与Plugin开发.md)。

## 三、模块图与chunk图为何不同

模块图表达谁依赖谁；chunk 图表达哪些模块在何时、通过哪些文件被加载。多个入口可以共享 chunk，动态 import 可以形成异步加载边界，优化也可能合并或拆分它们。

```js
const loadSettings = () => import(
  /* webpackChunkName: "settings" */ "./pages/settings"
);
```

这是懒加载函数片段，不会在定义时立即下载；调用时机、预加载提示和实际拆包配置共同决定行为。魔法注释给出工具提示，不是所有打包器的通用语法保证。

## 四、TreeShaking是可达性与副作用分析

ESM 静态导入导出有利于确定使用关系；工具标记使用情况，再结合副作用与压缩执行删除。CommonJS 的动态性限制分析，但某些静态形态仍可被工具优化，因此不宜说“任何 CommonJS 都绝对无法优化”。

`usedExports` 关注导出使用，`sideEffects` 说明模块求值是否可安全跳过，两者不同。没有 `sideEffects: false` 也可能消除部分未用导出；错误声明则可能删除必要样式或注册行为。

```json
{
  "sideEffects": ["**/*.css", "./src/polyfill.js"]
}
```

这个字段必须符合包的实际内容，不是为了通过检查而复制的默认答案。参考：[Tree Shaking](https://webpack.js.org/guides/tree-shaking/)。

## 五、缓存与增量构建

修改叶子模块不必重做所有模块转换，变化会通过依赖、chunk 和生成结果传播；配置、loader版本和构建输入改变也可能使缓存失效。

```js
module.exports = {
  mode: "production",
  cache: {
    type: "filesystem",
    buildDependencies: { config: [__filename] },
  },
};
```

该例用于 CommonJS 配置文件。若配置又读取外部文件、环境或生成信息，需要按工具机制声明相应输入。持久化缓存的核心是正确失效，不是目录一直保留就一定更快。参考：[缓存配置](https://webpack.js.org/configuration/cache/)。

## 六、HMR保留的是可接受更新的状态

文件变化 → 增量编译 → runtime 得到更新 → 模块处理更新或向接受边界传播 → 必要时整页刷新。React Fast Refresh 等框架层机制决定组件状态如何处理，Webpack HMR 本身不承诺所有组件状态永远保留。

因此与 Vite 对比时，应比较实际失效工作、模块组织与插件成本，而不是把 Webpack 描述为每次全仓重编。详见 [构建选型](./Vite与Webpack选型.md)。

## 七、定位慢构建

分别测冷构建、暖构建、单文件更新和配置变更；看模块数量、loader耗时、压缩、I/O及缓存命中。线程池会有通信和启动成本，小任务开更多 worker 可能更慢；并发与内存必须根据执行环境约束设置。

**问题：模块没变，为什么产物hash仍可能变化？**

答案填写：

> （在此填写）
> 核对：runtime映射、chunk分配、依赖、配置、ID策略或其他有效输入变化。进一步阅读 [Webpack5核心特性](./Webpack5核心特性.md)。
