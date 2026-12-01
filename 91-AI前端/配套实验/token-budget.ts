import { getEncoding } from "js-tiktoken";

export function measureTokens(
  encoding: "cl100k_base" | "o200k_base" = "o200k_base",
) {
  const tokenizer = getEncoding(encoding);
  const samples = [
    ["中文", "分析这段 React 代码，给出三个可验证的优化建议。"],
    [
      "英文",
      "Review this React code and provide three verifiable improvements.",
    ],
    ["代码", "const [count, setCount] = useState(0);\nsetCount(c => c + 1);"],
    ["JSON", '{"title":"减少重复渲染","risk":"low","approved":false}'],
    ["特殊字符", "👩‍💻 你好 e\u0301 /api/review?limit=10"],
  ];
  return samples.map(([label, text]) => {
    const ids = tokenizer.encode(text);
    return {
      label,
      text,
      encoding,
      utf16Units: text.length,
      codePoints: [...text].length,
      utf8Bytes: new TextEncoder().encode(text).length,
      tokens: ids.length,
      ids,
      roundTrip: tokenizer.decode(ids) === text,
    };
  });
}

// 明确不是供应商的 chat template：只展示序列化如何改变待编码文本。
export function compareSerializations() {
  const tokenizer = getEncoding("o200k_base");
  const compact = JSON.stringify({ title: "建议", risk: "low" });
  const pretty = JSON.stringify({ title: "建议", risk: "low" }, null, 2);
  return [compact, pretty].map((text) => ({
    text,
    tokens: tokenizer.encode(text).length,
  }));
}
