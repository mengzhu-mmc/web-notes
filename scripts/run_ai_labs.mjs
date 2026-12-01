import { mkdtemp, readFile, writeFile, readdir, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";
import ts from "typescript";
import { AI_LABS_DIR } from "./ai_notes_structure.mjs";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const labs = join(root, AI_LABS_DIR);
const command = process.argv[2] ?? "test";
if (!["test", "tokens", "mechanics", "probe"].includes(command))
  throw new Error("未知实验命令");
const configPath = join(labs, "tsconfig.json");
const config = ts.readConfigFile(configPath, ts.sys.readFile);
if (config.error)
  throw new Error(
    ts.flattenDiagnosticMessageText(config.error.messageText, "\n"),
  );
const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, labs);
const program = ts.createProgram(parsed.fileNames, parsed.options);
const diagnostics = [...parsed.errors, ...ts.getPreEmitDiagnostics(program)];
if (diagnostics.length) {
  console.error(
    ts.formatDiagnosticsWithColorAndContext(diagnostics, {
      getCurrentDirectory: () => root,
      getCanonicalFileName: (path) => path,
      getNewLine: () => "\n",
    }),
  );
  process.exit(1);
}
// 临时目录位于实验目录下，使第三方包按仓库 node_modules 正常解析；只清理本次创建的目录。
const build = await mkdtemp(join(labs, ".generated-"));
try {
  await writeFile(join(build, "package.json"), '{"type":"module"}\n');
  for (const name of await readdir(labs)) {
    if (!name.endsWith(".ts")) continue;
    const source = await readFile(join(labs, name), "utf8");
    const result = ts.transpileModule(source, {
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.ESNext,
      },
    });
    await writeFile(
      join(build, name.replace(/\.ts$/, ".js")),
      result.outputText,
    );
  }
  if (command === "test") {
    const result = spawnSync(
      process.execPath,
      ["--test", join(root, "scripts/ai_labs.test.mjs")],
      {
        cwd: root,
        stdio: "inherit",
        env: { ...process.env, AI_LABS_BUILD: build },
      },
    );
    if (result.error) throw result.error;
    process.exitCode = result.status ?? 1;
  } else if (command === "tokens") {
    const module = await import(
      pathToFileURL(join(build, "token-budget.js")).href
    );
    console.log(
      JSON.stringify(
        {
          rows: module.measureTokens(),
          serializations: module.compareSerializations(),
          note: "真实 o200k_base 文本计数，不是任意供应商聊天请求的完整计费计数",
        },
        null,
        2,
      ),
    );
  } else if (command === "mechanics") {
    const module = await import(
      pathToFileURL(join(build, "attention-sampling.js")).href
    );
    console.log(JSON.stringify(module.mechanicsDemo(), null, 2));
  } else {
    const module = await import(
      pathToFileURL(join(build, "request-probe.js")).href
    );
    const config = {
      baseURL: process.env.OPENAI_BASE_URL ?? "",
      apiKey: process.env.OPENAI_API_KEY ?? "",
      model: process.env.MODEL ?? "",
      params: JSON.parse(process.env.AI_PROBE_PARAMS ?? "{}"),
      allowNetwork: process.env.AI_LABS_ALLOW_NETWORK === "1",
    };
    module.validateProbeConfig(config); // 未显式启用/未配置输出上限时，在网络请求之前失败
    const repeats = Number(process.env.AI_PROBE_REPEATS ?? 1);
    if (!Number.isInteger(repeats) || repeats < 1 || repeats > 3)
      throw new Error("重复次数必须在 1..3");
    const cases = [
      {
        id: "short",
        prompt:
          "分析 React 代码 const [n,setN]=useState(0)，只给一条可验证建议。",
      },
      {
        id: "long",
        prompt: `${"以下是公开合成背景：React 页面有筛选表单与结果列表，需要验证是否存在重复渲染。\n".repeat(50)}分析 const [n,setN]=useState(0)，只给一条可验证建议。`,
      },
    ];
    console.error(
      `显式联网实验：${cases.length * repeats} 次顺序请求，每次输出上限不超过 256；输入也计费。无重试，不读取本地业务文件。`,
    );
    const rows = [];
    for (let round = 0; round < repeats; round++) {
      const order = round % 2 ? [...cases].reverse() : cases;
      for (const item of order)
        rows.push({
          caseId: item.id,
          round,
          ...(await module.probeRequest(config, item.prompt)),
        });
    }
    console.log(
      JSON.stringify(
        {
          measuredAt: new Date().toISOString(),
          inputFixture: "react-public-v1",
          params: config.params,
          rows,
          limitations:
            "客户端首个文本 delta 耗时不是纯模型 TTFT；未返回的 usage 记 null，不猜测缓存命中。",
        },
        null,
        2,
      ),
    );
  }
} finally {
  await rm(build, { recursive: true, force: true });
}
