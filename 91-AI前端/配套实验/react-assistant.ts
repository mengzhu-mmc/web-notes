export type Field = "title" | "description";
export type Draft = Record<Field, string>;
export type State = {
  resourceId: string;
  version: number;
  draft: Draft;
  fieldVersions: Record<Field, number>;
  phase: "idle" | "generating" | "preview" | "applied" | "error";
  request: {
    id: string;
    baseVersion: number;
    fieldVersions: Record<Field, number>;
  } | null;
  preview: Partial<Draft>;
  undo: { draft: Draft; appliedVersion: number } | null;
  error: string | null;
};
export type Action =
  | { type: "start"; requestId: string }
  | { type: "edit"; field: Field; value: string }
  | { type: "delta"; requestId: string; resourceId: string; fields: unknown }
  | { type: "finish"; requestId: string; resourceId: string; fields: unknown }
  | { type: "fail"; requestId: string; resourceId: string; message: string }
  | { type: "stop" }
  | { type: "apply"; fields: Field[] }
  | { type: "undo" }
  | { type: "switch"; resourceId: string; draft: Draft; version: number };

export function initialState(
  resourceId: string,
  draft: Draft,
  version = 0,
): State {
  return {
    resourceId,
    version,
    draft: { ...draft },
    fieldVersions: { title: version, description: version },
    phase: "idle",
    request: null,
    preview: {},
    undo: null,
    error: null,
  };
}

function parseFields(value: unknown, final: boolean): Partial<Draft> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const fields = value as Record<string, unknown>;
  const keys = Object.keys(fields);
  if (
    !keys.length ||
    keys.some((key) => key !== "title" && key !== "description")
  )
    return null;
  const output: Partial<Draft> = {};
  for (const key of keys as Field[]) {
    const text = fields[key];
    if (
      typeof text !== "string" ||
      text.length > (key === "title" ? 80 : 500) ||
      (final && !text.trim())
    )
      return null;
    output[key] = text;
  }
  return output;
}

// 只管理本地草稿，不调用提交接口；服务端鉴权与资源版本检查不能由它替代。
export function assistantReducer(state: State, action: Action): State {
  if (action.type === "switch")
    return initialState(action.resourceId, action.draft, action.version);
  if (action.type === "edit")
    return {
      ...state,
      draft: { ...state.draft, [action.field]: action.value },
      version: state.version + 1,
      fieldVersions: {
        ...state.fieldVersions,
        [action.field]: state.version + 1,
      },
      undo: null,
    };
  if (action.type === "start") {
    if (state.phase === "generating") return state;
    return {
      ...state,
      phase: "generating",
      request: {
        id: action.requestId,
        baseVersion: state.version,
        fieldVersions: { ...state.fieldVersions },
      },
      preview: {},
      error: null,
    };
  }
  if (action.type === "stop")
    return { ...state, phase: "idle", request: null, preview: {}, error: null };
  if (action.type === "undo") {
    if (!state.undo || state.version !== state.undo.appliedVersion)
      return state;
    const version = state.version + 1;
    return {
      ...state,
      draft: { ...state.undo.draft },
      version,
      fieldVersions: { title: version, description: version },
      undo: null,
      preview: {},
      request: null,
      phase: "idle",
      error: null,
    };
  }
  if (action.type === "apply") {
    if (state.phase !== "preview" || !state.request || !action.fields.length)
      return state;
    const selected = [...new Set(action.fields)];
    if (
      selected.some(
        (field) =>
          !Object.hasOwn(state.preview, field) ||
          state.fieldVersions[field] !== state.request!.fieldVersions[field],
      )
    ) {
      return {
        ...state,
        error: "所选字段已被编辑或没有有效建议，请重新生成或重新选择",
      };
    }
    const draft = { ...state.draft };
    const fieldVersions = { ...state.fieldVersions };
    const version = state.version + 1;
    for (const field of selected) {
      draft[field] = state.preview[field]!;
      fieldVersions[field] = version;
    }
    return {
      ...state,
      draft,
      fieldVersions,
      version,
      phase: "applied",
      preview: {},
      request: null,
      undo: { draft: { ...state.draft }, appliedVersion: version },
      error: null,
    };
  }
  if (
    !state.request ||
    state.phase !== "generating" ||
    action.requestId !== state.request.id ||
    action.resourceId !== state.resourceId
  )
    return state;
  if (action.type === "fail")
    return {
      ...state,
      phase: "error",
      request: null,
      preview: {},
      error: action.message,
    };
  const fields = parseFields(action.fields, action.type === "finish");
  if (!fields)
    return action.type === "delta"
      ? state
      : {
          ...state,
          phase: "error",
          request: null,
          preview: {},
          error: "建议未通过最终校验",
        };
  return {
    ...state,
    preview:
      action.type === "finish" ? fields : { ...state.preview, ...fields },
    phase: action.type === "finish" ? "preview" : "generating",
    error: null,
  };
}
