# GitHub-Actions前端流水线实战

本篇给出一条可解释的 PR 检查链，再扩展到制品和部署。配置是通用 React + TypeScript 应用的教学示例，需先建立对应 scripts；本笔记仓库不因此自动拥有应用构建、部署权限或分支保护。

## 一、把命令契约定义在 package scripts

工作流调用项目已有命令，不在 YAML 内复制 ESLint、TypeScript 和测试规则。约定：

| 命令           | 约定行为                            |
| -------------- | ----------------------------------- |
| `format:check` | 只检查格式，不修复                  |
| `lint`         | 全量执行质量规则，明确 warning 政策 |
| `typecheck`    | 使用项目配置检查类型                |
| `test:unit`    | 一次性单测，非 watch 模式           |
| `build`        | 生产构建，输出 `dist/`              |

`test:unit` 的示例命令是 `vitest run --maxWorkers=2`；并行数应根据实际 runner 的 CPU 和内存调整。构建器有自己的 worker 池，Node 堆上限不能替代并行数控制。

## 二、先用一条完整工作流建立基线

示例文件：`.github/workflows/frontend-ci.yml`。约定默认分支为 `main`、Node 主版本为 24、依赖由 npm 和 `package-lock.json` 管理；项目采用其他名称或运行时时同步调整。Actions 的 v5/v4 是本文选定的示例坐标，不声称为最新主版本；自托管runner要满足各Action的运行时要求。安全要求较高的仓库应固定经过核验的完整commit SHA，并通过依赖机器人更新。

```yaml
name: Frontend CI

on:
  pull_request:
  push:
    branches: [main]
  merge_group:

permissions:
  contents: read

concurrency:
  group: frontend-ci-${{ github.event.pull_request.number || github.ref }}
  cancel-in-progress: true

jobs:
  quality:
    runs-on: ubuntu-latest
    timeout-minutes: 20
    env:
      CI: "true"
      HUSKY: "0"
    steps:
      - uses: actions/checkout@v5
        with:
          persist-credentials: false
      - uses: actions/setup-node@v5
        with:
          node-version: "24"
          cache: npm
          cache-dependency-path: package-lock.json
      - name: Install locked dependencies
        run: npm ci
      - name: Check formatting
        run: npm run format:check
      - name: Lint
        run: npm run lint
      - name: Check types
        run: npm run typecheck
      - name: Unit tests
        run: npm run test:unit
      - name: Build
        run: npm run build
      - name: Store checked artifact
        uses: actions/upload-artifact@v4
        with:
          name: frontend-${{ github.sha }}
          path: dist/
          if-no-files-found: error
          retention-days: 7
```

为什么这样配置：

- PR 和主分支检查都保留；启用 merge queue 时还需要 `merge_group`，否则合并队列可能等不到检查。
- 同一 PR 的新提交取消旧检查，避免旧结果浪费资源；**生产部署**的并发策略另行设计，不能无条件中断已开始的发布。
- `npm ci` 根据锁文件安装，清理现有 `node_modules`；清单与锁文件不一致应失败，不能偷偷重新解析。
- `setup-node` 的 npm 缓存主要复用包下载缓存，不代表已经安装好 `node_modules`。
- `HUSKY=0` 避免 CI 再执行本地 Hook，所有必需检查在工作流中显式运行。
- `pull_request` 默认检出的通常是测试合并提交；记录实际 `github.sha`，不要把它混同于 PR 分支头。
- `if-no-files-found: error` 防止“构建脚本成功但目录不对”时上传空制品。

参考：[npm ci](https://docs.npmjs.com/cli/v11/commands/npm-ci)、[setup-node](https://github.com/actions/setup-node)、[工作流事件](https://docs.github.com/en/actions/writing-workflows/choosing-when-your-workflow-runs/events-that-trigger-workflows)、[upload-artifact](https://github.com/actions/upload-artifact)。

## 三、让检查真正阻止合并

在仓库规则中要求 PR、评审和 `quality` 对应的状态检查，确认管理员与机器人是否可以绕过。使用唯一且稳定的检查名称，避免多个工作流同名造成歧义。

验收至少包括：故意让 lint 失败、取消运行、只修改文档、更新 PR 分支、进入合并队列。逐项观察能否合并，不能只读 YAML 推断。工作流 `paths` 过滤与 job `if` 跳过的状态语义不同，见 [必需检查排障](https://docs.github.com/en/pull-requests/collaborating-with-pull-requests/collaborating-on-repositories-with-code-quality-features/troubleshooting-required-status-checks)。

## 四、拆分并行 job 时不要漏掉结果聚合

项目变大后，可将 lint、typecheck、unit、build 拆成独立 job；每个 job 需自己的 checkout 和安装，或者明确消费上游制品。一个统一门禁 job 可等待所有必需任务，但必须显式判定各任务结果。

```yaml
# 局部示意：与同一工作流中的 lint、typecheck、unit、build 配套
quality-gate:
  if: ${{ always() }}
  needs: [lint, typecheck, unit, build]
  runs-on: ubuntu-latest
  steps:
    - name: Require all checks to succeed
      env:
        LINT_RESULT: ${{ needs.lint.result }}
        TYPE_RESULT: ${{ needs.typecheck.result }}
        UNIT_RESULT: ${{ needs.unit.result }}
        BUILD_RESULT: ${{ needs.build.result }}
      run: |
        test "$LINT_RESULT" = success
        test "$TYPE_RESULT" = success
        test "$UNIT_RESULT" = success
        test "$BUILD_RESULT" = success
```

这是 `jobs` 下的片段，不能单独作为完整工作流。`always()` 只保证有机会执行；不检查 `needs.*.result` 就直接 `echo passed`，会把失败或跳过掩盖成绿灯。

### 跳过、软失败和必需检查的组合

| 情况                        | 可能观察到的状态          | 门禁设计                                   |
| --------------------------- | ------------------------- | ------------------------------------------ |
| 整条工作流被 paths/分支过滤 | 必需检查可能一直 Pending  | 必需门禁工作流尽量总是触发                 |
| job 自身 if 不满足          | skipped，可能不会阻止合并 | 聚合门禁显式确认是否允许跳过               |
| 上游失败导致后续 job 跳过   | 普通依赖链不继续          | 需要聚合时使用合适条件并检查上游结果       |
| step 使用 continue-on-error | 后续继续，最终可能成功    | 必需检查不软化；确需使用则检查原始 outcome |
| 失败后上传报告              | 上传成功不代表测试成功    | 报告步骤和业务检查分别判断                 |

Step 的 `outcome` 表示应用 continue-on-error 之前的结果，`conclusion` 是之后的结果；只看绿色 job 或被软化的 conclusion 可能漏掉失败。上述 `quality-gate` 假定必需上游没有将错误软化成成功；若改了这一点，必须同时改聚合契约。

对于确实无需测试的文档改动，可让独立分类步骤产出受控的判断，再由稳定名称的门禁验证“按政策无需运行”。判断失败或影响范围未知时执行全量，而不是默认跳过。不要由 PR 可随意改动的字符串决定自己免检。

参考：[工作流条件与失败处理](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax)、[步骤 outcome/conclusion](https://docs.github.com/en/actions/reference/workflows-and-actions/contexts#steps-context)、[必需检查排障](https://docs.github.com/en/pull-requests/collaborating-with-pull-requests/collaborating-on-repositories-with-code-quality-features/troubleshooting-required-status-checks)。

## 五、缓存与 affected 的正确性

| 对象               | 可以复用什么                 | 必须考虑的失效输入                   |
| ------------------ | ---------------------------- | ------------------------------------ |
| npm 下载缓存       | 已下载包                     | OS、工具版本、lockfile               |
| 构建缓存           | 编译与打包结果               | 源码、依赖、配置、公开构建参数、平台 |
| 类型感知 lint 结果 | 需谨慎，跨文件类型会影响结果 | 类型图、配置、所有相关依赖           |
| 发布制品           | 某一次确定构建的输出         | 不应被其他构建覆盖                   |

Monorepo 的 affected 不是 `git diff` 路径列表：改动基础包还要检查反向依赖它的应用。比较基线要从真实目标分支确定，历史不足时先获取所需历史；共享配置或依赖锁变更可直接全量。优化的验收方法是把 affected 与全量结果对照，保留周期性全量运行。

## 六、PR 代码与部署凭据的边界

PR 内容是不可信输入：脚本、依赖安装生命周期和 Action 参数都可能执行代码。普通 `pull_request` 检查使用最小权限，不向来自 fork 的代码发生产凭据。不要在拥有高权限的 `pull_request_target` 中 checkout 并执行贡献者的代码。来自 PR 标题、分支名等文本应通过环境变量传给脚本并正确引用，不直接拼进 shell 源码。

部署建议放在受保护主分支或审批环境，使用短期身份或平台凭据配置；只下载当前可信构建产生的制品，并核对 run、commit 与制品对应关系。预览环境不应复用生产写权限。参考：[GitHub Actions 安全使用](https://docs.github.com/en/actions/reference/security/secure-use)。

## 七、部署 job 如何拿到同一份 dist

部署 job 使用 `needs: quality` 后，仍需 `actions/download-artifact` 下载 `frontend-${{ github.sha }}`。没有 download 或其他制品传递步骤，第二个 runner 上不会凭空出现 `dist/`。部署动作的具体命令取决于对象存储/CDN 平台，不能用一个不存在的 `npm run deploy` 假装已经完整接通。

发布先上传资源，再切入口；保存 release 与 source map 映射，失败时恢复旧入口。需要跨环境复用同一制品时，把可变的公开配置移至运行时读取；客户端产物中不应包含凭据。详见 [发布策略](./构建产物分析与发布策略.md)。

### 下载成功不能替代来源校验

跨工作流发布时，记录并核对制品的仓库、源事件、源提交、运行 ID、构建结果与摘要。不能只按名称下载“最新 dist”：同名制品可能来自另一个 PR 或过期运行。受信发布应选择已批准的提交与流水线，校验来源后晋级同一份不可变制品。

摘要证明字节是否一致，来源证明描述制品由谁、按什么构建过程生成；两者都不证明业务行为正确。若先上传 PR 制品再通过高权限 workflow_run 消费，要特别防止把不可信产物当脚本执行，缓存与制品都属于信任边界。

参考：[GitHub Actions 安全使用](https://docs.github.com/en/actions/security-for-github-actions/security-guides/security-hardening-for-github-actions)、[制品存储与共享](https://docs.github.com/en/actions/using-workflows/storing-workflow-data-as-artifacts)。

## 八、排障与练习

**练习：故意删掉 build 产出的目录，检查 upload 是否失败；再让 unit 失败，确认聚合门禁不会变绿。**

观察记录：

> （在此填写）
> **问题：为什么缓存命中后仍要 npm ci？**

答案填写：

> （在此填写）
> 核对要点：下载缓存不等于已安装依赖树；安装还涉及链接、平台选择和生命周期；锁文件与清单仍需核验。

### 门禁验收记录应该能反证“假绿灯”

| 故意制造的变化                 | 预期行为                   | 保留证据                   |
| ------------------------------ | -------------------------- | -------------------------- |
| 未处理的 Promise               | lint 失败且禁止合并        | 规则名、文件、实际 SHA     |
| 只改依赖类型导致消费者不兼容   | 全量类型/typed lint 能发现 | 消费者路径、缓存输入       |
| 工作流 job 被取消或跳过        | 必需门禁不能悄悄通过       | needs 结果、聚合日志       |
| 锁文件与清单不一致             | 安装失败                   | Node/npm 版本与失败步骤    |
| build 成功但无 dist            | 制品上传失败               | 输出路径与上传结果         |
| 文档改动、merge queue、fork PR | 触发和权限符合约定         | 事件名、检出 SHA、检查名称 |

填写区：

> （在此填写项目实际检查名称、触发事件、观察到的合并状态与失败证据）

这张表是验收方案，不能因为 YAML 已解析就填“全部通过”。当前笔记没有替任何远端仓库开启分支保护或执行生产发布。
