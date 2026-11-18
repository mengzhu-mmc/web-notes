export function dot(a: number[], b: number[]): number {
  if (
    !a.length ||
    a.length !== b.length ||
    ![...a, ...b].every(Number.isFinite)
  ) {
    throw new Error("向量必须非空、等长且有限");
  }
  return a.reduce((sum, value, i) => sum + value * b[i], 0);
}

export function softmax(logits: number[], temperature = 1): number[] {
  if (
    !logits.length ||
    !logits.every(Number.isFinite) ||
    !Number.isFinite(temperature) ||
    temperature < 0
  ) {
    throw new Error("logits 必须有限，temperature 必须 >= 0");
  }
  const maximum = Math.max(...logits);
  if (temperature === 0) {
    const winner = logits.indexOf(maximum); // 固定 logits 下的教学版贪心；不是远程 API 的确定性承诺
    return logits.map((_, i) => (i === winner ? 1 : 0));
  }
  const weights = logits.map((value) =>
    Math.exp((value - maximum) / temperature),
  );
  const sum = weights.reduce((a, b) => a + b, 0);
  return weights.map((value) => value / sum);
}

export function topP(probabilities: number[], threshold: number) {
  if (
    !probabilities.length ||
    !probabilities.every((p) => Number.isFinite(p) && p >= 0) ||
    Math.abs(probabilities.reduce((a, b) => a + b, 0) - 1) > 1e-9 ||
    !Number.isFinite(threshold) ||
    threshold <= 0 ||
    threshold > 1
  ) {
    throw new Error("需要归一化分布和 (0,1] 内的 top-p");
  }
  const ranked = probabilities
    .map((p, index) => ({ p, index }))
    .sort((a, b) => b.p - a.p || a.index - b.index);
  const kept: typeof ranked = [];
  let mass = 0;
  for (const item of ranked) {
    kept.push(item);
    mass += item.p;
    if (mass >= threshold) break;
  }
  return kept.map((item) => ({
    index: item.index,
    probability: item.p / mass,
  }));
}

export function causalAttention(
  queries: number[][],
  keys: number[][],
  values: number[][],
) {
  const count = queries.length;
  const dimension = queries[0]?.length ?? 0;
  const valueDimension = values[0]?.length ?? 0;
  if (
    !count ||
    keys.length !== count ||
    values.length !== count ||
    !dimension ||
    !valueDimension ||
    !queries.every((q) => q.length === dimension) ||
    !keys.every((k) => k.length === dimension) ||
    !values.every(
      (v) => v.length === valueDimension && v.every(Number.isFinite),
    )
  ) {
    throw new Error("Q/K/V 必须有兼容的非空维度");
  }
  return queries.map((query, position) => {
    const scores = keys
      .slice(0, position + 1)
      .map((key) => dot(query, key) / Math.sqrt(dimension));
    const visible = softmax(scores);
    const weights = [
      ...visible,
      ...Array(count - visible.length).fill(0),
    ] as number[];
    const output = Array.from({ length: valueDimension }, (_, d) =>
      weights.reduce((sum, weight, i) => sum + weight * values[i][d], 0),
    );
    return { position, weights, output };
  });
}

export function mechanicsDemo() {
  return {
    attention: causalAttention(
      [
        [1, 0],
        [0, 1],
        [1, 1],
      ],
      [
        [1, 0],
        [0, 1],
        [1, 1],
      ],
      [
        [10, 0],
        [0, 20],
        [30, 30],
      ],
    ),
    sampling: [0, 0.5, 1, 2].map((temperature) => ({
      temperature,
      probabilities: softmax([3, 2, 0], temperature),
    })),
    nucleus: topP(softmax([3, 2, 0]), 0.9),
  };
}
