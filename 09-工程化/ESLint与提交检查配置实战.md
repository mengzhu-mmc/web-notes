# ESLint与提交检查配置实战

本文集中维护 ESLint、Prettier、Husky、lint-staged 和 commitlint 的接线方式。质量分层见 [代码质量体系](./代码质量与规范化体系.md)，远端门禁见 [GitHub Actions](./GitHub-Actions前端流水线实战.md)。以下是独立 React + TypeScript 应用的教学配置，不是本笔记仓库的实际工具配置。

版本核对：2026-11-22。示例使用 ESLint 10、typescript-eslint 8 的 Flat Config API、Husky 9 与 lint-staged 16。安装前核对 Node 和插件的支持范围，并提交实际安装生成的 lockfile；不要把主版本范围当成完整环境锁定。

## 一、ESLint 如何得出一个诊断

```text
文件选择 → 配置查找与匹配 → parser 生成 AST/作用域
        → 规则访问节点或类型信息 → 诊断与修复建议 → 退出码
```

AST 规则能看见语法结构；类型感知规则还向 TypeScript 项目服务查询符号与类型。例如一个函数是否返回 Promise，单看函数名不可靠，类型信息才允许 `no-floating-promises` 判断调用结果是否被处理。它需要建立项目类型信息，成本通常更接近类型检查，但不等于对每个文件重新运行一次完整 `tsc`。参考：[类型感知 lint](https://typescript-eslint.io/getting-started/typed-linting/)。

Flat Config 的核心是“对同一文件匹配多个配置对象，再按顺序合并”；后面的同名规则可覆盖前面。不是所有字段都简单覆盖，需按配置字段语义理解。**ESLint 10 默认从被检查文件所在目录向上寻找配置**，不能沿用“始终从命令工作目录找唯一根配置”的口径。需要固定入口时使用 `--config`，并确认相对路径基准。参考：[配置文件](https://eslint.org/docs/latest/use/configure/configuration-files)、[ESLint 10 迁移](https://eslint.org/docs/latest/use/migrate-to-10.0.0)。

### 诊断、自动修复与退出码不是一回事

规则通过 AST 节点访问器、作用域或类型信息找到问题；report 描述诊断，fix 提供可选文本编辑。有些问题无法安全自动修复，例如决定 Promise 拒绝应提示用户还是重试。`--fix` 不是“让业务正确”的证明；修复后还要检查 diff，工具间互相改回格式时先消除规则冲突。

ESLint 退出码通常为 0（成功且未超过告警预算）、1（存在 lint 错误或告警超限）、2（配置/内部执行错误）。CI 都应阻断非零结果，但排障方向不同：语法与规则问题回代码，配置故障回执行环境。`--quiet` 隐藏告警并不等于治理了存量；shell 中 `|| true` 会吞掉失败。

使用 `--print-config` 判断规则是否匹配，用 `--debug` 定位文件选择与配置查找；测量慢规则时再采用对应版本提供的统计选项。类型感知规则可能共享项目服务，按单条规则耗时排名也要考虑初始化归属，不能据此简单关掉第一条。

参考：[ESLint CLI 与退出码](https://eslint.org/docs/latest/use/command-line-interface)、[自定义规则的执行模型](https://eslint.org/docs/latest/extend/custom-rules)。

## 二、先建立可解释的完整配置

下面的应用约定：浏览器代码在 `src/`，`tsconfig.json` 包含这些 TS/TSX 文件；Node 工具脚本使用 `.js/.mjs/.cjs`。使用多tsconfig的Vite项目时，根配置需要正确关联应用项目；本文按单tsconfig应用验证。额外的 TS 配置文件需要纳入适合它的 TS 项目，不要滥用 `allowDefaultProject` 把整个仓库塞进默认项目。

```bash
npm install -D eslint@10 @eslint/js@10 typescript-eslint@8 typescript \
  eslint-plugin-react-hooks globals eslint-config-prettier prettier \
  husky@9 lint-staged@16 @commitlint/cli @commitlint/config-conventional
```

用于验证的最小 `tsconfig.json` 如下。已有应用应保留自己的解析与运行目标，只确认 `src` 确实进入相应项目：

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "jsx": "react-jsx",
    "strict": true,
    "noEmit": true,
    "lib": ["ES2022", "DOM"]
  },
  "include": ["src"]
}
```

`eslint.config.mjs`：

```js
import { defineConfig, globalIgnores } from "eslint/config";
import js from "@eslint/js";
import tseslint from "typescript-eslint";
import reactHooks from "eslint-plugin-react-hooks";
import globals from "globals";
import prettier from "eslint-config-prettier/flat";

export default defineConfig(
  globalIgnores(["**/dist/**", "**/coverage/**", "**/generated/**"]),
  { linterOptions: { reportUnusedDisableDirectives: "error" } },
  {
    files: ["**/*.{js,mjs,cjs}"],
    extends: [js.configs.recommended],
    languageOptions: { globals: globals.node },
  },
  {
    files: ["src/**/*.{ts,tsx}"],
    extends: [js.configs.recommended, tseslint.configs.recommendedTypeChecked],
    languageOptions: {
      globals: globals.browser,
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    plugins: { "react-hooks": reactHooks },
    rules: {
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "error",
      "@typescript-eslint/no-floating-promises": "error",
      "@typescript-eslint/no-misused-promises": "error",
    },
  },
  prettier,
);
```

关键边界：

- `defineConfig` 支持这里的 `extends` 组合；不要把带 `extends` 的对象直接塞进不支持该语法的旧版裸数组示例。
- `globalIgnores` 明确表达全局排除；某个带 `files` 的对象里的 `ignores` 只影响该对象，不会让文件从整个检查集合消失。
- `.mjs` 使用 ESM，不依赖项目 `type`；Node 版本需要支持所用配置 API。
- 浏览器代码与 Node 脚本分别声明 globals，避免用“把所有全局变量都开放”隐藏运行环境错误。
- `eslint-config-prettier` 关闭冲突的格式规则，**不会执行 Prettier**。
- 配置只开启了两条核心 Hooks 规则。需要 Compiler 诊断时，按已安装插件版本引入官方推荐预设，不能把这两条规则当成全部 Compiler 检查。

已失效的 `eslint-disable` 也会报错，避免临时例外永久留在代码中。必要例外写清具体规则、最窄范围与原因；该配置只报告不再需要的抑制，不会自动证明说明文字合理。

通过 `eslint --print-config src/App.tsx` 看最终生效配置；再检查一个确实存在的文件，不以“命令没有输出”推断文件已被检查。参考：[React Hooks ESLint 插件](https://react.dev/reference/eslint-plugin-react-hooks)。

## 三、命令入口保持一致

以下字段合并进应用的 `package.json`；`typecheck` 的配置路径要与实际项目一致。

```json
{
  "scripts": {
    "lint": "eslint src scripts --max-warnings=0",
    "lint:fix": "eslint src scripts --fix",
    "format": "prettier --write .",
    "format:check": "prettier --check .",
    "typecheck": "tsc -p tsconfig.json --noEmit",
    "prepare": "husky"
  }
}
```

若应用没有 `scripts/` 目录，就移除该参数。`--max-warnings=0` 将告警也纳入阻断；如果团队有存量告警政策，明确修改这一约束，不要认为 warning 默认导致失败。

`.prettierignore` 排除构建输出、覆盖率、生成代码及不应格式化的第三方文件。EditorConfig 负责编辑器基础文本行为；Prettier 负责语法感知排版。二者都应提交到仓库，编辑器配置不应成为 CI 正确运行的前提。

## 四、Git 暂存区：pre-commit 真正在检查什么

Git 有工作区、暂存区和提交快照。一个文件可以只暂存部分修改；因此“检查磁盘上所有文件”与“检查本次提交”并不相同。lint-staged 收集暂存文件，默认保护未暂存的部分，并在任务成功后处理修复结果；它不是一次全项目验证。参考：[lint-staged 文档](https://github.com/lint-staged/lint-staged)。

新项目已执行 `git init` 且依赖安装完成后，用 `npm exec --no -- husky init` 初始化，并检查它写入的 `prepare` 和 Hook；已有项目合并配置，不覆盖已有 Hook。将 `.husky/` 中维护的入口提交到仓库，新克隆通过安装生命周期完成接入。

维护 `.husky/pre-commit`：

```sh
npm exec --no -- lint-staged
```

Husky 9 的 Hook 无需照抄旧教程中的 `husky.sh` 引导行；初始化与 package scripts 按官方说明配置。命令使用本地已安装工具，不希望缺依赖时临时下载另一个版本。参考：[Husky 入门](https://typicode.github.io/husky/get-started.html)。

`lint-staged.config.mjs`：

```js
export default {
  "src/**/*.{ts,tsx}": ["eslint --fix --max-warnings=0", "prettier --write"],
  "**/*.{js,mjs,cjs}": ["eslint --fix --max-warnings=0", "prettier --write"],
  "**/*.{md,json,jsonc,css,scss,yml,yaml}": "prettier --write",
};
```

数组里的命令串行执行，各 glob 默认可并行。上面的三个集合互不重叠；如果用 `*` 匹配所有文件，再单列 TS 自动修复，两个任务可能同时改一个文件。确需重叠时消除重叠或关闭任务并发，不能寄希望于执行顺序。

配置字段带 `/` 时匹配路径；不带 `/` 的 glob 可以按 basename 匹配。进入 Monorepo 后，还要注意最近的 lint-staged 配置与命令工作目录，不能假定根配置自动合并所有子包规则。

### 类型检查为什么不直接放进字符串任务

错误形态：`"*.ts": "tsc --noEmit"`。lint-staged 会追加文件名，TypeScript 可能不再按项目配置检查，且遗漏跨文件消费者。

需要在提交前额外跑项目检查时使用不追加参数的函数任务：

```js
export default {
  "src/**/*.{ts,tsx}": () => "npm run typecheck",
};
```

这段是**替代形态演示**，不是与上一段同时使用的第二份完整配置。代价是即便只修改一个文件，也会执行项目检查。大型项目通常把它放在 pre-push 或 CI，pre-commit 维持快速反馈。

### lint-staged 选择文件，不等于所有工具只看到提交快照

假设 `api.ts` 修改了返回类型但还没暂存，`page.ts` 只暂存了一处调用修改。lint-staged 默认保护的是部分暂存文件中的未暂存改动；运行 TypeScript 项目检查时，仍可能读取其他磁盘文件或未跟踪依赖。于是检查读到 `api.ts` 的新类型，但提交里根本没有这个改动。

因此要区分“选择哪些文件执行命令”和“工具实际读取哪些输入”。带类型信息的 lint、项目检查和格式化配置都可能读取目标文件之外的内容。正确闭环是：本地暂存检查缩短反馈，远端从待集成提交独立 checkout 后做项目级验证；不要声称 pre-commit 已证明提交快照可构建。

默认行为还可能随选项变化，例如隐藏全部未暂存改动、禁用 stash 或不回滚都会改变恢复语义。记录采用的 lint-staged 版本与选项，并用真实的部分暂存练习核验；不要随意复制 `--no-stash` 来修复一次冲突。

### 部分暂存验证练习

1. 修改同一文件两个独立位置，仅暂存其中一个。
2. 提交前记录暂存 diff 与未暂存 diff。
3. 触发格式修复和一次故意失败的 lint。
4. 分别检查成功和失败路径：未暂存工作是否保留、提交包含哪些内容。

不要在 Hook 里额外执行 `git add .`；它可能把无关修改带入提交。默认备份 stash 也不是任意脚本和硬盘故障下的无损承诺。

## 五、提交消息是另一条 Hook

`commitlint.config.cjs`：

```js
module.exports = {
  extends: ["@commitlint/config-conventional"],
};
```

`.husky/commit-msg`：

```sh
npm exec --no -- commitlint --edit "$1"
```

`pre-commit` 检查内容，`commit-msg` 检查消息，两者不可替代。使用 squash merge 的团队也要检查最终 PR 标题或合并消息，不能只约束开发分支的临时提交。Conventional Commits 提供结构化类型和破坏性变更表达，自动发版仍需要团队自己的发布规则。

## 六、缓存、类型检查与工具选型

ESLint 文件缓存不是跨文件类型依赖图。依赖文件类型变化时，未修改的消费者也可能出现新问题。因此本教程的 CI 类型感知 lint 不使用文件级结果缓存；若引入缓存，应把类型图、配置、lockfile 等纳入正确的失效方案，并定期全量验证。参考：[类型检查排障](https://typescript-eslint.io/troubleshooting/typed-linting/)。

Oxlint、Biome 等工具可以减少部分检查成本，但必须逐条核对规则覆盖、语义、插件兼容和自动修复结果。不要引用没有项目规模、硬件、缓存状态和规则集合的“快 100 倍”数字。组合多种工具时，每条规则指定一个负责工具，迁移初期可只对比诊断，不同时自动修复。

### 架构约束：把一条依赖方向变成可观察的规则

例如项目约定 `src/shared` 不允许通过 `@/features` 导入业务层。在前面的 Flat Config 中加入以下对象；别名需由项目构建与 TS 配置定义：

```js
// 配置对象片段，加入 defineConfig(...)；不是第二份完整配置文件。
const sharedBoundary = {
  files: ["src/shared/**/*.{ts,tsx}"],
  rules: {
    "no-restricted-imports": [
      "error",
      {
        patterns: [
          {
            group: ["@/features", "@/features/**"],
            message:
              "shared 不依赖 features；将公共契约下沉，或由调用方注入能力。",
          },
        ],
      },
    ],
  },
};
```

将 `sharedBoundary` 作为额外参数传入已有 `defineConfig(...)`，仅声明变量不会使规则生效。该规则匹配导入字符串，不解析整个模块图；相对路径、动态导入和其他别名可能绕开这种有限形态。应验证实际 import 写法，复杂分层采用能解析依赖图的工具。不要把这段配置夸大成“已杜绝所有越层依赖”。公共规则与包内覆盖的顺序也要用代表文件验证。

参考：[no-restricted-imports](https://eslint.org/docs/latest/rules/no-restricted-imports)。

## 七、故障定位顺序

| 症状                    | 首先检查                              | 常见原因                            |
| ----------------------- | ------------------------------------- | ----------------------------------- |
| 配置没生效              | `--print-config` 与实际文件路径       | ESLint 10 查找规则、glob 或忽略范围 |
| TS 文件无法获得类型信息 | 最近的 tsconfig 是否包含该文件        | 配置脚本被当作浏览器项目文件        |
| 本地通过、CI 失败       | Node、lockfile、命令与检查范围        | 安装浮动、Hook 跳过、旧缓存         |
| 提交后多了无关内容      | Hook 与 lint-staged glob              | `git add .`、重叠写入任务           |
| Hook 完全没运行         | Git hooksPath、初始化结果、客户端环境 | 新克隆尚未 prepare，GUI 找不到 Node |
| lint 很慢               | typed lint 与 TS 项目构建时间         | 类型图过大、重复进程、配置过宽      |

**自测：Husky、lint-staged、ESLint 各负责什么？**

答案填写：

> （在此填写）
> 核对：Husky 接入 Git Hook；lint-staged 选择暂存文件并编排任务；ESLint 执行规则。可信合并门禁由远端检查和仓库保护规则共同实现。

## 八、配置验证记录

本轮将本篇Flat Config提取到独立最小项目，使用ESLint 10.15.0、typescript-eslint 8.73.0、TypeScript 5.9.3与react-hooks插件7.1.1验证：合格TS/Node脚本通过，故意遗漏Promise处理时由 `@typescript-eslint/no-floating-promises` 阻断。该检查覆盖配置加载与指定规则，不表示所有项目的插件组合均已验证。
