# GitHub 真题库_转 URL 索引

> 生成时间:2026-12-02|原件路径:`F:\【考公】\10-资源_GitHub真题库\`(总体积 4.2G,未复制)
>
> 三个仓库均为浅克隆(`--depth 1`),上游全部公开,**从 GitHub 重新 clone 即可完整还原**,故本备份只保留 URL 不复制文件。

## 仓库清单

| 仓库 | 内容 | 本地原路径 | 上游 URL |
|------|------|-----------|----------|
| gwy-zhenti | 2008-2026 国考+34个省考地区,行测735份+申论934份共1669卷;一卷一MD、答案解析折叠在题后、题图本地化 | `F:\【考公】\10-资源_GitHub真题库\gwy-zhenti\` | https://github.com/ProfessorZhi/gwy-zhenti |
| kaogong-shuati | 本地刷题App(Node.js+SQLite),内置58,890道行测题+错题本+正确率统计+AI解析 | `F:\【考公】\10-资源_GitHub真题库\kaogong-shuati\` | https://github.com/ERRRC/kaogong-shuati |
| kaogongzhentizhengliu | 判断推理+资料分析真题按考点重组的深度标注笔记(推理链/最快解法/易错点/母题抽象) | `F:\【考公】\10-资源_GitHub真题库\kaogongzhentizhengliu\` | https://github.com/ERRRC/kaogongzhentizhengliu |

## 还原命令(在目标机器执行)

```bash
mkdir -p "F:/【考公】/10-资源_GitHub真题库" && cd "F:/【考公】/10-资源_GitHub真题库"
git clone --depth 1 https://github.com/ProfessorZhi/gwy-zhenti.git
git clone --depth 1 https://github.com/ERRRC/kaogong-shuati.git
git clone --depth 1 https://github.com/ERRRC/kaogongzhentizhengliu.git
```

## 还原后的必做配置

1. **kaogong-shuati 首次克隆必须运行题库重组脚本**(2026-11-28 本地已执行过,重新 clone 后需再来一次):
   ```bash
   cd "F:/【考公】/10-资源_GitHub真题库/kaogong-shuati"
   node tools/reassemble-tiku.mjs
   ```
2. **启动刷题 App**:双击 `启动.bat` 或 `node server.mjs 3000` → 访问 localhost:3000
3. **日常更新**:进入各仓库目录执行 `git pull`

## 用法分工(摘自 09-资源_真题汇总.md 第一节)

| 场景 | 用哪个 |
|------|--------|
| 整卷限时模考、按年份系统刷 | gwy-zhenti:`国考\<年份>\`、`省考\河南\<年份>\` |
| 申论真题精练+对照解析 | gwy-zhenti 各省申论卷(河南2025年有县级卷/市级卷/选调生卷) |
| 碎片时间刷题、错题自动记录 | kaogong-shuati App(AI解析需配 GLM/DeepSeek API key,不配也能正常刷题) |
| 判断推理/资料分析专项突破 | kaogongzhentizhengliu |

## 关联 skill 说明

- **kaogong-naoku**(考公脑库 skill):基于 ERRRC/kaogongzhentizhengliu 的 11,282 题深度标注生成。skill 包 ≠ 仓库本身,clone 仓库得不到 skill,因此**该 skill 已直接复制**到本备份 `04-skill备份\kaogong-naoku\`,无需从 URL 重建。
- **shenlun-master**(申论训练 skill):融合半月谈白鹭、B站小马哥、袁东方法论的自建 skill,**无公开上游**,已直接复制到 `04-skill备份\shenlun-master\`。
- **kaogong-quiz / shenlun-grader / civil-service-exam**(抽题测验 / 申论批改 / 备考指导 skill):自建、无公开上游,原件在 `C:\Users\<用户名>\.agents\skills\`,2026-12-03 增补复制到 `04-skill备份\`;前两者依赖本目录真题库路径。
- 还原 skill:kaogong-naoku、shenlun-master 复制回 `C:\Users\<用户名>\.workbuddy\skills\`;civil-service-exam、kaogong-quiz、shenlun-grader 复制回 `C:\Users\<用户名>\.agents\skills\`。
