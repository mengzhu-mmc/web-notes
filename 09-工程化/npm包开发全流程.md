# npm包开发全流程

包开发的交付物是消费者真正安装的文件与契约。仓库源码能运行，只证明开发环境可用；发布还要验证入口、类型、依赖、资源和兼容范围。

## 一、先确定发布契约

明确运行环境（浏览器/Node）、模块格式、最低版本、公开入口、类型声明、CSS 与资源、peer 依赖和许可。只有确实需要时才同时发布 ESM/CJS/UMD，多格式会增加测试与互操作成本。

以下是单 ESM 包的示意清单，前提是构建确实生成对应文件：

```json
{
  "name": "@notes/example",
  "version": "0.1.0",
  "type": "module",
  "files": ["dist", "README.md", "LICENSE"],
  "exports": {
    ".": {
      "types": "./dist/index.d.ts",
      "import": "./dist/index.js"
    }
  },
  "types": "./dist/index.d.ts"
}
```

包名为示例，不代表已占用或可发布。`.js/.mjs/.cjs` 与 type 一起决定模块格式；`module` 字段的历史生态用途不能替代标准 exports。双格式包需各自正确声明入口与类型，并验证是否意外创建双实例状态。

## 二、代码规范直接复用主干配置

ESLint、Prettier、Husky、lint-staged、commitlint 的配置统一见 [规范接线](./ESLint与提交检查配置实战.md)。本篇不再复制旧 `.eslintrc` 或 `husky install/add` 教程，避免同仓维护多种互相冲突的初始化方式。

TypeScript 类型检查、JS 构建和声明产出分别定义 scripts。打包器 external 要与依赖契约一致：组件库常将 React 作为 peer 并从输出中排除；其他 dependencies 是否打入需按使用环境决定，不能一概全部 external。

## 三、验证对象是 tarball

推荐顺序：清理与安装 → 静态/类型/行为检查 → 构建 → `npm pack --dry-run` 查看文件 → 生成 tarball → 在干净消费者中安装验证。必须先 build 再查看最终发布内容，避免检查的是旧 dist。

重点检查：

- exports 每个分支都指向实际文件。
- `.d.ts` 引用路径可以被最低支持版本解析。
- CSS、字体和必要静态资源进入发布包。
- sourcemap 与源码暴露符合项目策略。
- 未带入凭据、测试数据、临时日志和本地路径。
- React 等 peer 在消费者侧只形成正确实例关系。

`files` 白名单减少意外内容，不替代实际查看 tarball。安装时会执行的生命周期脚本必须必要、可解释且可在消费者环境完成。参考：[npm package.json](https://docs.npmjs.com/cli/v11/configuring-npm/package-json)、[npm pack](https://docs.npmjs.com/cli/v11/commands/npm-pack)。

## 四、SemVer 与发布标签

版本号表达兼容契约；删除公开 API、改变参数含义或输出行为，即便代码很少，也可能是破坏性变更。0.x 版本仍需向消费者明确稳定性预期。

dist-tag（如 latest、beta）是名称到版本的指针，不是版本范围，也不意味着 beta 自动隔离所有生产安装。预发布应有明确渠道，发布后验证 registry 的实际文件与标签；不要在教学或检查过程中顺手发布真实包。

## 五、CI 与回退

流水线使用受控发布身份，检查与发布权限分离，记录 commit、包版本和制品摘要。已发布版本通常不可用“同版本覆盖”修正；常见方式是发布修复版、调整标签或弃用有问题版本，具体遵守 registry 策略。

Monorepo 的 changeset 与依赖升级关系见 [Monorepo](./Monorepo实战指南.md)。对消费者来说，升级文档、迁移说明与兼容测试和产物同样重要。

## 六、自测

**问题：为什么 workspace 内 import 正常，发到 npm 后却找不到文件？**

答案填写：

> （在此填写）
> 核对：工作区消费源码、遗漏构建、files 白名单缺失、exports 路径错误、声明文件引用错误。
