# ESLint Flat Config 与规范流水线

> Updated: 2026-11-14，基于 ESLint 10（2026-02-06 发布；**v9 已于 2026-08-06 EOL，不再有含安全修复在内的任何更新**）与 2026-11 lint 工具格局整理；版本数字标注了时点，插件 API 以官方文档为准。
> 定位：本篇讲**工具实操层**（flat config 怎么写、2026 的工具选型、流水线怎么接）；**原则层**（质量体系怎么分层、规则怎么治理）见 [代码质量与规范化体系](./代码质量与规范化体系.md)，CI 流水线整体设计见 [GitHub Actions 前端流水线实战](./GitHub-Actions前端流水线实战.md)。

---

## 一、2026-11 lint 工具格局

| 工具 | 定位 | 优势 | 代价 |
| --- | --- | --- | --- |
| **ESLint（10）** | 生态标准，flat config 为默认 | 插件生态最全（react-hooks、vue、import 等），类型感知规则（type-aware）成熟 | Rust 系工具的百分之一速度量级；v9 已 EOL，升级只剩 10 一条路 |
| **Oxlint**（Oxc 项目，Rust） | 极速规则检查器 | 号称比 ESLint 快 50~100×；规则名与 ESLint 同名同参，多数插件规则可平移；独立迁移包 **`@oxlint/migrate`**（`npx @oxlint/migrate`）可从 ESLint flat config 迁出 `.oxlintrc.json` | 插件/自定义规则生态仍在追赶 |
| **Biome** | lint + format 一体（对标 ESLint+Prettier） | 单工具、单配置、零插件组装 | 插件生态与 type-aware 规则不及 ESLint |
| **Prettier / Oxfmt** | 纯格式化 | Prettier 事实标准；Oxfmt 是 Rust 格式化器，有 `--migrate=prettier` | — |

**选型一句话**：重插件、要 type-aware 规则 → ESLint（可加 Oxlint 提速）；追求一体化与速度、插件依赖少 → Biome 或 Oxlint+Oxfmt。三者混用是最差的组合——同名规则跑两遍结论可能不同，修复方向会打架。

---

## 二、Flat Config 核心模型

### 2.1 为什么从 `.eslintrc` 换到 `eslint.config.js`

`.eslintrc` 时代：配置分散在多层目录，规则按"向上就近合并"叠加，**最终生效规则 = 一堆文件的合并结果**，排查"这条规则哪来的"要逐层翻。Flat config 把配置变成**一个数组、一个文件**：每个数组元素是一个"配置对象"，**后面的对象覆盖前面的**，排除靠 `ignores`，来源一目了然。

### 2.2 配置对象的结构（每个字段管什么）

```js
// eslint.config.mjs —— 用 .mjs 后缀是因为 CJS 项目里 .js 默认按 CJS 解析，
// 而数组导出写法是 ESM；项目已是 "type": "module" 则用 .js 也行
import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default [
  // ① 只有 ignores 的对象 = 全局忽略（对所有配置生效）；
  //    写在其他对象里的 ignores 只影响那个对象，两者极易混淆
  {
    ignores: ['dist/**', 'coverage/**', '*.min.js'],
  },

  // ② JS 基础规则
  {
    files: ['**/*.{js,mjs}'],        // 只匹配的文件才应用本块
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',          // ESM 解析；CJS 脚本用 'commonjs'
      globals: { /* 需要声明的全局变量 */ },
    },
    plugins: {},                     // 插件名 → 插件对象
    rules: {
      ...js.configs.recommended.rules, // 展开而非引用数组——数组间不能直接展开合并
      'no-console': 'warn',
    },
  },

  // ③ TS：typescript-eslint v8+ 的推荐组合
  ...tseslint.configs.recommended,   // 数组可以整体展开进数组
];
```

### 2.3 TypeScript type-aware 规则（开与不开差一个数量级的速度）

```js
import tseslint from 'typescript-eslint';

export default [
  // 普通规则：纯语法层，速度不受影响
  ...tseslint.configs.recommended,

  // type-aware 规则：能发现「返回 Promise 未 await」「浮空 Promise」这类
  // 需要类型信息才能判断的问题；代价是要把整个项目过一遍 TS 类型检查
  {
    files: ['**/*.{ts,tsx}'],        // 只对 TS 文件开启，避免拖慢 JS
    extends: [tseslint.configs.recommendedTypeChecked],
    languageOptions: {
      parserOptions: {
        // v8 起推荐 projectService：直接复用编辑器同款的 tsconfig 项目服务，
        // 代替旧的 project: './tsconfig.json'（旧方式要手工维护 tsconfig 路径列表）
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      '@typescript-eslint/no-floating-promises': 'error', // 只有 type-aware 才能查
    },
  },
];
```

### 2.4 React 项目常用的两块

```js
import reactHooks from 'eslint-plugin-react-hooks';

export default [
  {
    files: ['**/*.{js,jsx,ts,tsx}'],
    plugins: { 'react-hooks': reactHooks },
    rules: {
      // exhaustive-deps：useEffect 依赖数组漏写时编译期就报，
      // 这是 React 项目里价值密度最高的一条规则，不要全局关
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
    },
  },
];
```

> 各插件 flat config 的"预设快捷方式"在不同主版本里写法不同（如 `configs['flat/recommended']` 与 `configs.recommended` 并存的过渡期），**手写 plugins + rules 这套形态跨版本最稳**；快捷方式写法以所用版本的 README 为准。

---

## 三、流水线接线：本地快、CI 全

### 3.1 分层分工

```text
保存时（编辑器）      ESLint 报错立刻可见（Eslint extends 配置自动接管）
提交前（husky）      lint-staged 只查暂存文件，秒级
PR / CI（门禁）      全量 eslint + tsc --noEmit + test，慢但必须
```

### 3.2 lint-staged 与命令（flat config 就绪后命令不变）

```json
{
  "scripts": {
    "lint": "eslint .",
    "lint:fix": "eslint . --fix",
    "format": "prettier --write ."
  },
  "lint-staged": {
    "*.{js,mjs,ts,tsx}": ["eslint --fix", "prettier --write"],
    "*.{md,json,css}": ["prettier --write"]
  }
}
```

- `--cache`：只重查内容变过的文件，缓存文件要进 `.gitignore`（默认 `.eslintcache`）。**重要限定：缓存 key 只含被 lint 文件自身的 hash 与配置，感知不到"其他文件的类型变了"——开 type-aware 规则的运行禁止加 `--cache`**（ESLint CLI 文档：规则结果依赖其他文件时会报 stale results）。分层用法：纯语法规则运行可放心 `--cache`，type-aware 运行必须全量无缓存；
- `--cache-location`：CI 里缓存文件路径可自定义，配合 Actions 缓存复用（见 [GitHub Actions 前端流水线实战](./GitHub-Actions前端流水线实战.md)）。

### 3.3 提速套路：Oxlint 前置 + ESLint 精查

大仓库的成熟双跑模式——先让 Oxlint 秒级扫掉大部分问题，ESLint 只负责它独有的插件规则与 type-aware 规则：

```json
{
  "scripts": {
    "lint": "oxlint && eslint . --cache",
    "lint:typed": "oxlint && eslint ."
  }
}
```

`&&` 保证 Oxlint 报错时 ESLint 不再执行（快失败）。两边**不要重复启用同一批规则**，否则修复建议可能互相矛盾。`--cache` 只出现在 `lint`（纯语法规则场景）；`lint:typed` 是 type-aware 运行，必须无缓存全量。

---

## 四、坑表

| 坑 | 原因 | 解法 |
| --- | --- | --- |
| **全局忽略没生效** | `ignores` 写进了带 `files` 的配置对象里，只作用于那一块 | 全局忽略单独一个 `{ ignores: [...] }` 对象，放数组最前面 |
| **`eslint.config.js` 报 export 语法错** | CJS 项目里 `.js` 被按 CommonJS 解析，数组 ESM 导出非法 | 改名 `eslint.config.mjs`（最省事）或项目声明 `"type": "module"` |
| **开了 type-aware 后 lint 从 3 秒变 40 秒** | 每个文件都跑完整类型检查 | `projectService`（替代手工列 tsconfig）+ 只对 `**/*.{ts,tsx}` 开；**提速别用 `--cache`**——type-aware 依赖其他文件的类型，缓存报过期结论（官方明令） |
| **react-hooks 插件预设名报 undefined** | 插件主版本间预设导出名在迁移期不一致 | 手写 `plugins` + `rules`（本文 2.4 形态），不依赖版本特定的预设名 |
| **格式规则和 Prettier 打架** | ESLint 历史上有一批格式类规则 | ESLint 层关掉格式规则（eslint-config-prettier 一行展开）或直接不在 ESLint 里写格式规则；格式统一归 Prettier/Oxfmt |
| **css/polyfill 这类"有副作用"的导入被工具误删** | 与构建工具 `sideEffects: false` 联动的坑（本条属于包发布侧） | 包的 `package.json` 里用 `sideEffects` 数组把 css/polyfill 保留为副作用（详见 [模块化详解](../02-JavaScript/08-模块化/模块化详解.md)） |
| **Oxlint 和 ESLint 对同一文件结论不一致** | 两边都启用了同名规则，判定实现有差异 | 明确分工：同名规则只留一边；或 Oxlint 只跑 recommended 基线 |
| **本地能过 CI 挂** | 本地用了旧缓存 / Node 版本不同 / 没跑 type-aware 那块 | CI 与本地用同一命令入口（`npm run lint`）；Node 版本用 `engines` + Volta/nvm 对齐 |
| **v9 升 v10 报一批新错** | v10 给 `recommended` 加了三条新默认规则：`no-unassigned-vars`（声明未赋值）、`no-useless-assignment`（赋值从未被读）、`preserve-caught-error`（重抛错误必须带 `cause`），并移除了废弃 API | 三条新规则逐条"修或关"；按官方 migrate-to-10 指南过一遍。v9 已 EOL（2026-08-06），**无安全补丁**，别停留在 9 |

---

## 五、面试口径

**问：flat config 相比 .eslintrc 好在哪？**
> 配置收敛成一个数组文件，每个配置对象显式声明 files/ignores/rules，后面的覆盖前面的，规则来源可追溯；不再有目录层级隐式合并，插件也不再需要字符串解析的 extend 链。

**问：大仓库 lint 很慢怎么办？**
> 三层：`--cache` 只查变更文件；type-aware 规则只对 TS 文件开且用 projectService；Rust 系工具前置（Oxlint 秒级过滤，ESLint 只做插件和类型规则）。本地 lint-staged 只查暂存文件，CI 才跑全量。

**问：为什么格式规则不该放 ESLint？**
> 格式问题应该被工具自动修而不是人工报错；Prettier/Oxfmt 一条命令统一所有格式，ESLint 专注质量规则，两边重叠时会产生"改了又报、报了又改"的死循环。

---

## 六、相关链接

- [代码质量与规范化体系](./代码质量与规范化体系.md) — 原则层：分层、落地顺序、规则治理
- [GitHub Actions 前端流水线实战](./GitHub-Actions前端流水线实战.md) — CI 侧：缓存、并发、门禁编排
- [前端测试体系与质量门禁](./前端测试体系与质量门禁.md) — 测试层与门禁设计
- ESLint 官方：https://eslint.org/docs/latest/ ；typescript-eslint：https://typescript-eslint.io/ ；Oxlint：https://oxc.rs/docs/guide/usage/linter ；Biome：https://biomejs.dev/
