# GitHub Actions 前端流水线实战

> Updated: 2026-11-14，action 主版本号于 2026-11-14 用 GitHub API `releases/latest` 逐一实测（checkout v7.0.1 / setup-node v7.1.0 / upload-artifact v7.0.2 / download-artifact v8.0.2 / cache v6.1.0 / upload-pages-artifact v5.0.0 / deploy-pages v5.0.1 / pnpm/action-setup v6.1.1）；主版本数字有时效性，复用前请按同一方式复核。
> 定位：本篇讲**实战编排**（完整 workflow、缓存、并发、monorepo、预览部署、坑表）；**概念与工具对比**（CI/CD 是什么、各家平台差异）见 [CI/CD 持续集成与部署](./CI-CD持续集成与部署.md)。

---

## 一、版本坐标（2026-11）

| 项 | 现状（2026-11-14 API 实测） | 要点 |
| --- | --- | --- |
| `actions/checkout` | **v7** | v3~v6 在日志里出弃用警告 |
| `actions/setup-node` | **v7** | `cache:` 输入支持 npm/pnpm/yarn |
| `actions/upload-artifact` / `download-artifact` | **v7 / v8** | v4 起 artifact 不可覆盖、需唯一命名 |
| `actions/cache` | **v6** | 通用缓存 |
| `actions/upload-pages-artifact` / `deploy-pages` | **v5 / v5** | Pages 部署专用 |
| runner Node runtime | 2026-06 起默认 Node 24，**node20 已彻底移除** | 自定义 JS action 若钉死 `node20` 直接硬失败——见到告警尽早升 action 版本 |
| Node LTS | **26 Active**（2026-10-28 起）← **24 已转 Maintenance**（2026-10-20） | `node-version: 26`；不要再把 24 描述为"Active"，它只收关键修复。深挖见 [Node.js-24与26-LTS新特性](../07-Node/Node.js-24与26-LTS新特性.md) |
| 装 pnpm | **`pnpm/action-setup` v6** | **不要再用 corepack**：corepack 已随 Node 25+ 移除（TSC 决议）；后起的官方 action 还有 `pnpm/setup`，选哪个以 pnpm.io/ci 当前文档为准 |

---

## 二、一条可复制的现代前端 CI

```yaml
# .github/workflows/ci.yml
name: CI

on:
  pull_request:            # 所有 PR 触发（不写 branches = 全部分支）
  push:
    branches: [main]       # main 上的直接推送也跑，防止绕过 PR 的提交漏检

# 同分支新提交进来自动取消还在跑的旧 run：
# 省 runner 时长，也避免"结果过期"的旧检查盖在最新提交上
concurrency:
  group: ${{ github.workflow }}-${{ github.ref }}
  cancel-in-progress: true

# 最小权限：GITHUB_TOKEN 默认权限收紧为只读，
# 只有真正需要写的 job（如部署 Pages）单独放开
permissions:
  contents: read

jobs:
  quality:                 # ① 静态质量：lint + 类型检查（最快失败）
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7

      - uses: pnpm/action-setup@v6    # 自动读 package.json 的 packageManager 字段装 pnpm
      - uses: actions/setup-node@v7
        with:
          node-version: 26
          cache: pnpm        # 缓存 pnpm 下载缓存，key 自动挂到 pnpm-lock.yaml 的 hash

      - run: pnpm install --frozen-lockfile   # 严格按 lockfile 装：lock 与 package.json 不同步直接失败

      - run: pnpm lint        # 命令入口与本地完全一致（见 ESLint 篇「本地能过 CI 挂」）
      - run: pnpm typecheck   # tsc --noEmit：类型门禁不依赖构建工具转译

  test:                    # ② 单测（与 quality 并行跑，互不阻塞）
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      - uses: pnpm/action-setup@v6
      - uses: actions/setup-node@v7
        with:
          node-version: 26
          cache: pnpm
      - run: pnpm install --frozen-lockfile
      - run: pnpm test -- --coverage   # 覆盖率产物上传，PR 页可查
      - uses: actions/upload-artifact@v7
        if: always()                   # 失败也要留证据（coverage/日志）；v4+ 不可覆盖
        with:
          name: coverage
          path: coverage/
          retention-days: 7

  build:                   # ③ 构建（等 quality + test 都过才跑，省算力）
    needs: [quality, test]
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      - uses: pnpm/action-setup@v6
      - uses: actions/setup-node@v7
        with:
          node-version: 26
          cache: pnpm
      - run: pnpm install --frozen-lockfile
      - run: pnpm build
      - uses: actions/upload-artifact@v7
        with:
          name: dist-${{ github.sha }}   # v4 起 artifact 不可覆盖，带 sha 保证唯一
          path: dist/

  deploy:                  # ④ 部署：仅 main 成功后
    needs: build
    if: github.ref == 'refs/heads/main'
    runs-on: ubuntu-latest
    permissions:
      pages: write         # Pages 部署需要这三个权限，其他 job 不给
      id-token: write
      contents: read
    environment:
      name: github-pages
    steps:
      - uses: actions/download-artifact@v8
        with:
          name: dist-${{ github.sha }}
          path: dist/
      - uses: actions/upload-pages-artifact@v5
        with:
          path: dist/
      - uses: actions/deploy-pages@v5
```

**结构要点**：job 按失败速度分层（lint 秒级 → test 分钟级 → build → deploy），`needs` 只做必要串联——quality 和 test 并行，别串成一条线白等。

---

## 三、提速三板斧

### 3.1 缓存分两类，别混

| 类型 | 工具 | 缓存什么 | key 挂什么 |
| --- | --- | --- | --- |
| 包管理器下载缓存 | `setup-node` 的 `cache: pnpm` | 全局下载缓存 | lockfile hash（自动） |
| **安装后的 node_modules** | `actions/cache@v6` 手动 | 整个 node_modules | lockfile hash + runner OS |
| 二进制大件 | `actions/cache@v6` | Playwright 浏览器（`~/.cache/ms-playwright`） | playwright 版本号 |

```yaml
# Playwright 浏览器缓存示例：不缓存的话每个 run 要下载几百 MB 浏览器
- uses: actions/cache@v6
  with:
    path: ~/.cache/ms-playwright
    key: playwright-${{ hashFiles('pnpm-lock.yaml') }}   # 依赖没变就复用浏览器
- run: pnpm exec playwright install --with-deps chromium  # --with-deps 连系统库一起装
```

### 3.2 并发取消（第二节已配）

不配 `concurrency` 时，连续 push 会排成"每提交一跑"的长队——这是新手仓库 CI 排队 30 分钟的头号原因。

### 3.3 失败前置 + 分层

贵的步骤放后面（build/E2E），便宜的放前面（lint）；E2E 只在 main 和关键 PR 跑，全量 E2E 每提交一跑是时间黑洞。

---

## 四、Monorepo 的流水线

详见 [Monorepo实战指南](./Monorepo实战指南.md)，这里只讲 CI 视角的两件事：

1. **affected 判定**：全仓构建改成"只构建被改动影响的包"。Turborepo `turbo run build --filter=...[origin/main]` 或 Nx `nx affected`。PR 里 diff 基线取 `github.event.pull_request.base.sha`。
2. **远程缓存**：`TURBO_TOKEN`/`TURBO_TEAM` 存 secrets，命中缓存的包跳过构建——monorepo CI 提速最猛的一招。

---

## 五、E2E 分片

```yaml
  e2e:
    strategy:
      fail-fast: false            # 一个分片挂了其他分片照常跑完，方便看全貌
      matrix:
        shard: [1, 2, 3, 4]       # 4 台 runner 并行，各跑 1/4 用例
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      # …node/pnpm/install 同上…
      - run: pnpm exec playwright test --shard=${{ matrix.shard }}/4
```

---

## 六、坑表

| 坑 | 原因 | 解法 |
| --- | --- | --- |
| **checkout/setup-node 报 node20 弃用警告** | runner 已默认 Node 24 runtime 且 node20 已移除，旧主版本 action 还钉在 node20 | 升到当前主版本（checkout v7 / setup-node v7，见版本坐标表） |
| **`npm ci` 直接失败** | 没有 lockfile，或 lock 与 package.json 不同步 | lock 文件必须提交；pnpm 用 `--frozen-lockfile` 同理 |
| **pnpm 找不到 / 版本不对** | 还在用 corepack（Node 25+ 已移除） | `pnpm/action-setup@v6` + package.json `packageManager` 字段锁版本 |
| **缓存 key 写错导致永远 miss** | `hashFiles('package-lock.json')` 但项目用 pnpm | key 的 hashFiles 一定要对准**实际用的** lockfile |
| **artifact 同名上传失败** | upload-artifact v4 起 artifact 不可变、不可覆盖 | 名字带唯一后缀（如 `dist-${{ github.sha }}`） |
| **fork PR 拿不到 secrets** | GitHub 安全设计：fork 的 PR 默认无 secrets | 需要 secrets 的检查放 `pull_request_target` 要极其谨慎（可执行恶意代码）；常规做法是 fork PR 只跑无 secrets 检查 |
| **旧 run 和新 run 结果打架** | 没配 concurrency，慢任务跑完时提交已经更新 | `concurrency` + `cancel-in-progress` |
| **deploy job 报 403** | Pages 类部署缺 `pages: write`/`id-token: write` 权限 | job 级 `permissions` 单独放开（最小权限原则） |
| **本地能过 CI 挂** | Node 版本、lockfile、缓存不一致 | Node 版本用 engines/管理器锁死；命令入口统一（`npm run lint` 而非裸 `eslint .`） |

---

## 七、面试口径

**问：你们的前端 CI 是怎么设计的？**
> 按"失败速度"分层：lint + 类型检查最先、单测并行、构建串在其后、部署只在 main。配并发取消避免旧 run 排队；包管理器缓存挂 lockfile hash，浏览器二进制单独缓存。monorepo 场景加 affected 判定和远程缓存。

**问：怎么把 30 分钟的 CI 压到 5 分钟？**
> 顺序通常是：并发取消砍排队 → 缓存（依赖 + node_modules + 浏览器）→ 失败前置（lint 秒级失败不再等 test/build）→ E2E 分片并行 → monorepo 只构建 affected 包 → 远程缓存命中直接跳过。

**问：GITHUB_TOKEN 的权限怎么管？**
> workflow 顶上 `permissions: contents: read` 全局最小化，个别需要写的 job（部署、发布）单独放开对应权限；fork PR 默认拿不到 secrets，不要用 `pull_request_target` 绕——那等于对恶意 PR 开门。

---

## 八、相关链接

- [CI/CD 持续集成与部署](./CI-CD持续集成与部署.md) — 概念层：CI/CD 区别、平台对比、npm ci vs install
- [ESLint-FlatConfig与规范流水线](./ESLint-FlatConfig与规范流水线.md) — lint 层配置与 Oxlint 双跑
- [性能CI卡口与性能预算](./性能CI卡口与性能预算.md) — 性能向卡口：预算、size-limit、Lighthouse CI
- [前端测试体系与质量门禁](./前端测试体系与质量门禁.md) — 测试分层与门禁
- [Monorepo实战指南](./Monorepo实战指南.md) — affected 判定与 Turborepo 远程缓存
- 官方文档：https://docs.github.com/actions ；setup-node：https://github.com/actions/setup-node
