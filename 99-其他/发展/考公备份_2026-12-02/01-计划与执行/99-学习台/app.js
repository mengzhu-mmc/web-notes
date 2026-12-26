(function (global) {
  "use strict";

  const CAUSE_CODES = ["K", "M", "C", "T", "R"];
  const CODE_LABELS = {
    K: "知识盲区",
    M: "方法不当",
    C: "粗心失误",
    T: "时间不够",
    R: "审题错误",
  };
  const VIEW_TITLES = {
    home: "现在做什么",
    plan: "学习计划",
    practice: "练习题目",
    mistakes: "纠错本",
    score: "成绩与薄弱",
    docs: "资料与素材",
  };
  const SUBJECT_TREE = [
    { name: "公务员·行测", groups: [
      { name: "言语理解与表达", subs: ["逻辑填空", "片段阅读", "语句表达"] },
      { name: "数量关系", subs: ["数学运算", "数字推理"] },
      { name: "判断推理", subs: ["图形推理", "定义判断", "类比推理", "逻辑判断"] },
      { name: "资料分析", subs: ["文字资料", "表格资料", "图形资料", "综合资料"] },
      { name: "常识判断", subs: ["政治常识", "法律常识", "经济常识", "人文常识", "科技常识", "地理国情"] },
      { name: "政治理论", subs: ["马克思主义", "新思想", "时事政治", "党的基本知识"] },
    ] },
  ];
  const STORAGE_KEY = "gwy-study-desk:v1";

  function decodeEntities(text) {
    return String(text || "")
      .replace(/&nbsp;/g, " ")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&amp;/g, "&");
  }

  function stripHtml(html) {
    return decodeEntities(String(html || "").replace(/<[^>]*>/g, " "))
      .replace(/\s+/g, " ")
      .trim();
  }

  function searchDocs(docs, query) {
    const needle = String(query || "").trim().toLowerCase();
    if (!needle) return [];
    return docs
      .map(function (doc) {
        const plain = stripHtml(doc.content);
        const inTitle = String(doc.title || "").toLowerCase().indexOf(needle) >= 0;
        const inBody = plain.toLowerCase().indexOf(needle);
        if (!inTitle && inBody < 0) return null;
        const start = Math.max(0, inBody - 28);
        const snippet = inBody < 0
          ? plain.slice(0, 90)
          : plain.slice(start, start + 90);
        return { id: doc.id, title: doc.title, group: doc.group, snippet: snippet, score: inTitle ? 2 : 1 };
      })
      .filter(Boolean)
      .sort(function (a, b) { return b.score - a.score; });
  }

  function errorStats(mistakes) {
    const byCode = { K: 0, M: 0, C: 0, T: 0, R: 0 };
    (mistakes || []).forEach(function (item) {
      if (Object.prototype.hasOwnProperty.call(byCode, item.cause_code)) {
        byCode[item.cause_code] += 1;
      }
    });
    return { total: (mistakes || []).length, byCode: byCode };
  }

  function filterMistakes(mistakes, filters) {
    const options = filters || {};
    const query = String(options.query || "").trim().toLowerCase();
    const moduleText = String(options.module || "");
    const code = String(options.code || "");
    return (mistakes || []).filter(function (item) {
      if (code && item.cause_code !== code) return false;
      if (moduleText && item.module !== moduleText) return false;
      if (!query) return true;
      const haystack = [item.module, item.question, item.answer, item.cause]
        .join(" ")
        .toLowerCase();
      return haystack.indexOf(query) >= 0;
    });
  }

  function mergeState(current, imported) {
    const base = current && typeof current === "object" ? current : {};
    if (!imported || typeof imported !== "object" || Array.isArray(imported)) {
      return base;
    }
    const result = Object.assign({}, base, imported);
    const existing = Array.isArray(base.reviewed) ? base.reviewed : [];
    const incoming = Array.isArray(imported.reviewed) ? imported.reviewed : [];
    result.reviewed = Array.from(new Set(existing.concat(incoming).filter(function (x) {
      return typeof x === "string";
    })));
    if (imported.byKey && typeof imported.byKey === "object") {
      result.byKey = Object.assign({}, base.byKey || {}, imported.byKey);
    }
    for (const listName of ["logs", "quiz"]) {
      if (Array.isArray(imported[listName])) {
        const seen = new Set((result[listName] || []).map(function (item) { return item.id; }));
        result[listName] = (result[listName] || []).concat(
          imported[listName].filter(function (item) { return item && item.id && !seen.has(item.id); })
        );
      }
    }
    return result;
  }

  const REVIEW_INTERVALS = { learning: 1, review: [3, 7, 16, 35] };

  function hashKey(text) {
    let hash = 2166136261;
    for (let i = 0; i < text.length; i += 1) {
      hash ^= text.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    return (hash >>> 0).toString(36);
  }

  function mistakeKeyOf(item) {
    return "m:" + hashKey(String(item.module || "") + "|" + String(item.question || ""));
  }

  function applyReview(state, key, result, today) {
    const day = today || todayKey();
    const next = {
      byKey: Object.assign({}, state.byKey || {}),
      reviewed: (state.reviewed || []).filter(function (item) { return item !== key; }),
    };
    const previous = next.byKey[key];
    let entry;
    if (result === "fail") {
      entry = { status: "learning", due: addDays(day, REVIEW_INTERVALS.learning), reps: 0, last: day };
    } else if (!previous) {
      entry = { status: "learning", due: day, reps: 0, last: day };
    } else if (result === "again") {
      entry = { status: "learning", due: addDays(day, REVIEW_INTERVALS.learning), reps: previous.reps + 1, last: day };
    } else if (previous.status === "learning") {
      entry = {
        status: "review",
        due: addDays(day, REVIEW_INTERVALS.review[0]),
        reps: previous.reps + 1,
        last: day,
      };
    } else {
      const index = Math.min(previous.reps, REVIEW_INTERVALS.review.length - 1);
      entry = {
        status: "review",
        due: addDays(day, REVIEW_INTERVALS.review[index]),
        reps: previous.reps + 1,
        last: day,
      };
    }
    next.byKey[key] = entry;
    return next;
  }

  function addDays(dateKey, days) {
    const parts = String(dateKey).split("-").map(Number);
    const date = new Date(parts[0], parts[1] - 1, parts[2]);
    date.setDate(date.getDate() + Number(days || 0));
    return [
      date.getFullYear(),
      String(date.getMonth() + 1).padStart(2, "0"),
      String(date.getDate()).padStart(2, "0"),
    ].join("-");
  }

  function todayKey(now) {
    const date = now ? new Date(now) : new Date();
    return [
      date.getFullYear(),
      String(date.getMonth() + 1).padStart(2, "0"),
      String(date.getDate()).padStart(2, "0"),
    ].join("-");
  }

  function dueMistakes(mistakes, state, today) {
    const day = today || todayKey();
    return (mistakes || []).filter(function (item) {
      const entry = (state.byKey || {})[mistakeKeyOf(item)];
      if (!entry) return true;
      return entry.due <= day;
    });
  }

  function diagnoseCauses(byCode) {
    const labels = { K: "知识盲区", M: "方法不当", C: "粗心失误", T: "时间不够", R: "审题错误" };
    const tips = {
      K: "知识点没掌握，先回对应章节的笔记补一遍再重做",
      M: "方法不当，说明题目会做但解法绕远，专门整理这一类的最快解法",
      C: "粗心失误偏多，做题时放慢读题，把计算和选项核对当成固定步骤",
      T: "时间不够，先练限时，把单题 90 秒放弃的纪律执行到位",
      R: "审题错误偏多，做题时圈出限定词，如\u201c不正确\u201d\u201c属于\u201d\u201c主要\u201d",
    };
    let top = "K";
    let max = 0;
    Object.keys(labels).forEach(function (code) {
      const count = (byCode && byCode[code]) || 0;
      if (count > max) { max = count; top = code; }
    });
    if (!max) return "暂无归因错题，先把做错的题按 K/M/C/T/R 记进 06 的错题归因表。";
    return labels[top] + "最多（" + max + " 条）：" + tips[top];
  }

  const MODULE_ALIASES = {
    "言语": "yuayan", "言语理解": "yuayan", "言语理解与表达": "yuayan",
    "数量": "shuliang", "数量关系": "shuliang",
    "判断": "panduan", "判断推理": "panduan",
    "资料": "shuju", "资料分析": "shuju",
    "政治": "zhengzhi", "政治理论": "zhengzhi",
    "常识": "changshi", "常识判断": "changshi",
  };

  const QUIZ_TARGETS = {
    shuju: 80, panduan: 75, yuayan: 70, shuliang: 50, zhengzhi: null, changshi: null,
  };

  function moduleOf(name) {
    const text = String(name || "").replace(/\*/g, "");
    const hit = Object.keys(MODULE_ALIASES).find(function (alias) { return text.indexOf(alias) >= 0; });
    return hit ? MODULE_ALIASES[hit] : "";
  }

  function moduleRate(rows) {
    const out = [];
    const seen = new Set();
    (rows || []).forEach(function (row) {
      const key = moduleOf(row.module);
      if (!key || seen.has(key)) return;
      seen.add(key);
      const rate = parseFloat(String(row.rate || "").replace("%", ""));
      const total = parseInt(row.total, 10);
      const correct = parseInt(row.correct, 10);
      out.push({
        key: key,
        module: String(row.module || "").replace(/\*/g, ""),
        total: Number.isNaN(total) ? null : total,
        correct: Number.isNaN(correct) ? null : correct,
        rate: Number.isNaN(rate) ? null : rate,
      });
    });
    return out;
  }

  function heroEntrySpec(current, docContent) {
    const action = String((current && current.action) || "");
    const count = /先测\s*(\d+)\s*题/.exec(action);
    const limit = /(\d+)\s*min/i.exec(action);
    const section = /「([^」]+)」/.exec(action);
    let moduleName = section ? section[1].replace(/^[一二三四五六七八九十]+、\s*/, "") : "";
    if (!moduleName) {
      const topic = /[SST]\d+\s+([^\s·（(]+)/.exec(action);
      if (topic) moduleName = topic[1];
    }
    const key = moduleOf(moduleName);
    let anchor = "";
    if (key && docContent) {
      const aliases = Object.keys(MODULE_ALIASES)
        .filter(function (alias) { return MODULE_ALIASES[alias] === key; })
        .sort(function (a, b) { return b.length - a.length; })
        .map(function (alias) { return alias.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); });
      const sectionMatch = new RegExp(
        '<section class="module" data-m="(' + aliases.join("|") + ')"[\\s\\S]*?(?=<section class="module"|$)'
      ).exec(docContent);
      if (sectionMatch) {
        const question = /id="(q\d+)"/.exec(sectionMatch[0]);
        if (question) anchor = question[1];
      }
    }
    const parts = [];
    if (moduleName && !section) parts.push(moduleName);
    if (count) parts.push(count[1] + " 题");
    if (limit) parts.push("限时 " + limit[1] + "min");
    const hint = parts.length
      ? (section ? section[0] + " · " : "") + parts.join(" · ")
      : "当前主线见下方卡片";
    return {
      title: count ? "开始 " + count[1] + " 题先测" : (moduleName ? "现在做：" + moduleName : "快速开始"),
      hint: hint,
      buttonText: count ? "开始这 " + count[1] + " 题" : "打开当前练习",
      target: "practice:10" + (anchor ? "#" + anchor : ""),
      anchor: anchor,
      isPriority: /先测|限时/.test(action),
    };
  }

  function mergeQuizRows(sourceRows, localRows) {
    const local = [];
    (localRows || []).slice()
      .sort(function (a, b) { return String(a.date || "").localeCompare(String(b.date || "")); })
      .forEach(function (row) {
        const key = moduleOf(row.module);
        if (!key) return;
        const converted = {
          module: row.module, total: row.total, correct: row.correct,
          rate: row.rate + "%", time: row.duration || "",
        };
        const index = local.findIndex(function (item) { return moduleOf(item.module) === key; });
        if (index >= 0) local[index] = converted;
        else local.push(converted);
      });
    return local.concat(sourceRows || []);
  }

  function parseDuration(text) {
    const raw = String(text == null ? "" : text).trim().toLowerCase();
    if (!raw) return null;
    if (/^\d+$/.test(raw)) return parseInt(raw, 10);
    if (!/^[\dhm\s]+$/.test(raw)) return null;
    const hours = /(\d+)\s*h/.exec(raw);
    const minutes = /(\d+)\s*m/.exec(raw);
    const bareMinutes = hours ? /(\d+)(?!\s*[hm])\s*$/.exec(raw.slice(raw.indexOf("h") + 1)) : null;
    if (!hours && !minutes && !bareMinutes) return null;
    return (
      (parseInt(hours ? hours[1] : "0", 10) * 60) +
      parseInt(minutes ? minutes[1] : "0", 10) +
      (!minutes && bareMinutes ? parseInt(bareMinutes[1], 10) : 0)
    );
  }

  function formatDuration(minutes) {
    const total = parseInt(minutes, 10);
    if (!total) return "0 分钟";
    const hours = Math.floor(total / 60);
    const rest = total % 60;
    if (!rest) return hours + " 小时";
    if (!hours) return rest + " 分钟";
    return hours + " 小时 " + rest + " 分";
  }

  function addDuration(a, b) {
    const sum = (parseDuration(a) || 0) + (parseDuration(b) || 0);
    return String(sum);
  }

  function weekStart(dateKey) {
    const parts = String(dateKey).split("-").map(Number);
    const date = new Date(parts[0], parts[1] - 1, parts[2]);
    const offset = (date.getDay() + 6) % 7;
    date.setDate(date.getDate() - offset);
    return [
      date.getFullYear(),
      String(date.getMonth() + 1).padStart(2, "0"),
      String(date.getDate()).padStart(2, "0"),
    ].join("-");
  }

  function buildSyncPayload(state) {
    const pending = (state.logs || []).filter(function (item) { return !item.synced; });
    return {
      generatedAt: new Date().toISOString(),
      lastExportAt: (state.sync || {}).lastExportAt || "",
      logs: pending,
      quiz: (state.quiz || []).filter(function (item) { return !item.synced; }),
    };
  }

  function escapeCell(text) {
    return String(text == null ? "" : text).replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
  }

  function renderSyncMarkdown(payload) {
    const lines = [];
    lines.push("## 学习台同步");
    lines.push("");
    lines.push("> 由学习台「同步到文档」生成于 " + (payload.generatedAt || todayKey()) + "，请粘贴到 06 对应小节。");
    if (payload.logs && payload.logs.length) {
      lines.push("");
      lines.push("### 学习事件日志");
      lines.push("");
      lines.push("| # | 日期 | 专题 | 内容 | 耗时 | 备注 |");
      lines.push("|---|---|---|---|---|---|");
      payload.logs.forEach(function (item, index) {
        lines.push(
          "| " + (index + 1) +
          " | " + escapeCell(item.date) +
          " | " + escapeCell(item.topic) +
          " | " + escapeCell(item.content) +
          " | " + escapeCell(item.duration || "") +
          " | 学习台同步 |"
        );
      });
    }
    if (payload.quiz && payload.quiz.length) {
      lines.push("");
      lines.push("### S0 摸底判卷记录");
      lines.push("");
      lines.push("| 模块 | 题数 | 答对 | 正确率 | 用时 |");
      lines.push("|---|---|---|---|---|");
      payload.quiz.forEach(function (item) {
        lines.push(
          "| " + escapeCell(item.module) +
          " | " + item.total +
          " | " + item.correct +
          " | " + item.rate + "%" +
          " | " + escapeCell(item.duration || "") +
          " |"
        );
      });
    }
    return lines.join("\n") + "\n";
  }

  const APPLY_INSTRUCTIONS = "复制下面内容，把「学习事件日志」与「S0 摸底判卷记录」分别粘贴到 06-执行_学习日志与错题本.md 的对应表格，然后在 99-学习台 目录运行 python build.py，再刷新学习台。";

  function themeOf(saved, systemTheme) {
    if (saved === "light" || saved === "dark") return saved;
    return systemTheme === "dark" ? "dark" : "light";
  }

  function nextTheme(current) {
    if (current === "auto") return "light";
    if (current === "light") return "dark";
    return "auto";
  }

  const api = {
    stripHtml: stripHtml,
    searchDocs: searchDocs,
    errorStats: errorStats,
    filterMistakes: filterMistakes,
    mergeState: mergeState,
    mistakeKeyOf: mistakeKeyOf,
    applyReview: applyReview,
    REVIEW_INTERVALS: REVIEW_INTERVALS,
    addDays: addDays,
    todayKey: todayKey,
    dueMistakes: dueMistakes,
    diagnoseCauses: diagnoseCauses,
    moduleRate: moduleRate,
    mergeQuizRows: mergeQuizRows,
    QUIZ_TARGETS: QUIZ_TARGETS,
    MODULE_ALIASES: MODULE_ALIASES,
    parseDuration: parseDuration,
    formatDuration: formatDuration,
    addDuration: addDuration,
    weekStart: weekStart,
    buildSyncPayload: buildSyncPayload,
    renderSyncMarkdown: renderSyncMarkdown,
    APPLY_INSTRUCTIONS: APPLY_INSTRUCTIONS,
    themeOf: themeOf,
    nextTheme: nextTheme,
    heroEntrySpec: heroEntrySpec,
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  global.StudyDeskLogic = api;

  if (typeof document === "undefined" || !global.STUDY_DATA) return;

  const data = global.STUDY_DATA;
  const docsById = new Map(data.docs.map(function (doc) { return [doc.id, doc]; }));
  let state = normalizeState(loadState());
  let currentView = VIEW_TITLES[state.view] ? state.view : "home";
  let currentDocId = docsById.has(state.lastDoc) ? state.lastDoc : "05";
  let currentPracticeId = docsById.has(state.lastPractice) ? state.lastPractice : "10";
  const mistakeFilters = { code: "", module: "", query: "" };
  let toastTimer = null;
  let pendingShortcut = "";
  let pendingPracticeAnchor = "";

  function esc(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function normalizeState(raw) {
    const base = raw && typeof raw === "object" ? raw : {};
    const legacy = Array.isArray(base.reviewed) ? base.reviewed : [];
    const byKey = base.byKey && typeof base.byKey === "object" ? Object.assign({}, base.byKey) : {};
    legacy.forEach(function (key) {
      if (key.indexOf("m:") === 0 && !byKey[key]) {
        byKey[key] = { status: "learning", due: todayKey(), reps: 0, last: todayKey() };
      }
    });
    return Object.assign({}, base, {
      reviewed: [],
      byKey: byKey,
      logs: Array.isArray(base.logs) ? base.logs : [],
      quiz: Array.isArray(base.quiz) ? base.quiz : [],
      timer: base.timer && typeof base.timer === "object" ? base.timer : null,
      theme: base.theme || "auto",
      sync: base.sync && typeof base.sync === "object" ? base.sync : {},
    });
  }

  function loadState() {
    try {
      return normalizeState(JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}"));
    } catch (error) {
      return normalizeState({});
    }
  }

  function saveState() {
    state.view = currentView;
    state.lastDoc = currentDocId;
    state.lastPractice = currentPracticeId;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (error) {
      showToast("本地状态保存失败，可导出 JSON 备份");
    }
  }

  function mistakeKey(item) {
    return mistakeKeyOf(item);
  }

  function sourceDocForView() {
    if (currentView === "practice") return docsById.get(currentPracticeId);
    if (currentView === "mistakes") return docsById.get("06");
    if (currentView === "docs") return docsById.get(currentDocId);
    return docsById.get("05");
  }

  function docUrl(doc) {
    return doc && doc.sourceUrl ? doc.sourceUrl : "";
  }

  function openSource(id) {
    const doc = docsById.get(id);
    if (!doc) return;
    if (doc.kind === "md" || doc.kind === "mistakes") {
      currentDocId = doc.id;
      currentView = "docs";
      render();
      window.scrollTo(0, 0);
      return;
    }
    const win = window.open(docUrl(doc), "_blank");
    if (!win) {
      copyText(doc.path, "浏览器拦截了新窗口，已复制原文件路径");
    }
  }

  function copyText(text, message) {
    function notify() { showToast(message || "已复制"); }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(notify, function () { legacyCopy(text, notify); });
    } else {
      legacyCopy(text, notify);
    }
  }

  function legacyCopy(text, done) {
    const area = document.createElement("textarea");
    area.value = text;
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    try { document.execCommand("copy"); done(); } catch (error) { showToast("复制失败，请手动选择路径"); }
    area.remove();
  }

  function showToast(message) {
    const toast = document.getElementById("toast");
    toast.textContent = message;
    toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toast.hidden = true; }, 2600);
  }

  function renderNav() {
    document.getElementById("nav").innerHTML = Object.keys(VIEW_TITLES).map(function (key) {
      const active = key === currentView;
      return '<button type="button" class="nav-item' + (active ? " is-active" : "") +
        '" data-view="' + key + '"' + (active ? ' aria-current="page"' : "") + ">" +
        VIEW_TITLES[key] + "</button>";
    }).join("");
  }

  function applyTheme(theme) {
    const media = window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null;
    const resolved = themeOf(theme, media && media.matches ? "dark" : "light");
    if (document.documentElement) document.documentElement.setAttribute("data-theme", resolved);
    const label = theme === "auto" ? "跟随系统" : (resolved === "dark" ? "深色" : "浅色");
    const button = document.getElementById("themeBtn");
    if (button) button.textContent = "主题：" + label;
  }

  function syncThemeButton() {
    applyTheme(state.theme || "auto");
  }

  function weekMinutes() {
    const start = weekStart(todayKey());
    return (state.logs || []).reduce(function (sum, item) {
      return item.date >= start ? sum + (parseDuration(item.duration) || 0) : sum;
    }, 0);
  }

  function lastSourceChange() {
    const sync = state.sync || {};
    return sync.sourceFingerprint && sync.sourceFingerprint !== data.sourceFingerprint
      ? (sync.lastExportAt || "")
      : "";
  }

  function heroEntry() {
    const s0 = docsById.get("10");
    const spec = heroEntrySpec(data.current || {}, s0 ? s0.content : "");
    return (
      '<section class="hero-entry' + (spec.isPriority ? " is-priority" : "") + '">' +
      '<div class="hero-entry-text"><div class="hero-entry-kicker">' +
      (spec.isPriority ? "当前最优先" : "常用入口") + "</div>" +
      '<h2>' + esc(spec.title) + "</h2>" +
      '<p>' + esc(spec.hint) + "</p></div>" +
      '<div class="hero-entry-actions">' +
      '<button type="button" class="primary-btn hero-btn" data-goto="' + esc(spec.target) + '">' + esc(spec.buttonText) + "</button>" +
      '<button type="button" class="hero-btn" data-goto="score">登记成绩</button>' +
      '<button type="button" class="hero-btn" data-log="1">记录用时</button>' +
      "</div></section>"
    );
  }

  function renderHome() {
    const stats = errorStats(data.mistakes);
    const current = data.current || {};
    const ownLogs = (state.logs || []).map(function (item) {
      return {
        date: item.date, topic: item.topic, content: item.content,
        duration: item.duration, note: item.note, own: true,
      };
    });
    const events = ownLogs.concat(data.events || [])
      .sort(function (a, b) { return String(b.date).localeCompare(String(a.date)); })
      .slice(0, 3);
    const recentMistakes = (data.mistakes || []).slice(-3).reverse();
    const dueCount = dueMistakes(data.mistakes, state, todayKey()).length;
    const changedAt = lastSourceChange();
    return (
      '<section class="page-head"><h1>现在做什么</h1>' +
      '<p>按 05 的真实进度推进，练习与错题直接串联，不制造额外打卡压力。</p></section>' +
      '<p id="staleNote" class="stale-note" hidden>源文档在上次同步后已有修改，' +
      '<button type="button" class="link-btn" data-open-sync="1">去同步</button>或重新运行 build.py。</p>' +
      heroEntry() +
      '<div class="metric-grid">' +
      metricCard("今日待复习", dueCount + " 题", "到期与未安排的错题") +
      metricCard("本周学习", formatDuration(weekMinutes()), "来自学习台记录") +
      metricCard("已归因错题", stats.total + " 条", "K " + stats.byCode.K + " · M " + stats.byCode.M) +
      "</div>" +
      '<section class="panel focus-panel"><div class="panel-head">' +
      "<h2>当前主线</h2>" +
      '<button type="button" class="link-btn" data-source="05">在站内查看 05</button></div>' +
      '<p class="focus-action">' + esc(current.action || "未提取到当前动作") + "</p>" +
      (current.parallel ? '<p class="focus-parallel">并行支线：' + esc(current.parallel) + "</p>" : "") +
      (current.reality ? '<p class="muted small">' + esc(current.reality) + "</p>" : "") +
      '<div class="focus-actions">' +
      '<button type="button" class="primary-btn" data-timer="30">开始 30 分钟计时</button>' +
      '<button type="button" data-timer="1.5">单题 90 秒</button>' +
      '<button type="button" data-log="1">登记学习结果</button>' +
      "</div></section>" +
      '<div class="two-col">' +
      '<section class="panel"><div class="panel-head"><h2>最近学习记录</h2>' +
      '<button type="button" class="link-btn" data-log="1">记一笔</button></div>' +
      (events.length ? '<div class="record-list">' + events.map(function (item) {
        return '<div class="record"><div class="record-meta">' +
          esc(item.date || "未填日期") + " · " + esc(item.topic || "—") +
          (item.duration ? " · " + esc(item.duration) + " 分钟" : "") +
          (item.own ? ' · <span class="badge">待同步</span>' : "") + "</div>" +
          '<div>' + esc(item.content) + "</div>" +
          (item.note ? '<div class="muted small">' + esc(item.note) + "</div>" : "") +
          "</div>";
      }).join("") + "</div>" : '<p class="muted">暂无记录</p>') +
      "</section>" +
      '<section class="panel"><div class="panel-head"><h2>待复习错题</h2>' +
      '<button type="button" class="link-btn" data-goto="mistakes">进入纠错本</button></div>' +
      (recentMistakes.length ? '<div class="record-list">' + recentMistakes.map(function (item) {
        return '<div class="record"><div class="record-meta">' +
          causeBadge(item.cause_code) + " " + esc(item.module) + "</div>" +
          "<div>" + esc(item.question) + "</div></div>";
      }).join("") + "</div>" : '<p class="muted">暂无错题</p>') +
      "</section></div>"
    );
  }

  function metricCard(label, value, hint) {
    return '<div class="metric"><div class="metric-label">' + esc(label) +
      '</div><div class="metric-value">' + esc(value) +
      '</div><div class="muted small">' + esc(hint) + "</div></div>";
  }

  function causeBadge(code) {
    if (!code) return '<span class="badge">未分类</span>';
    return '<span class="badge badge-' + code + '">' + code + " " + CODE_LABELS[code] + "</span>";
  }

  function renderPlan() {
    const doc05 = docsById.get("05");
    const rows = data.progress || [];
    const toc = extractToc(doc05 ? doc05.content : "");
    return (
      '<section class="page-head"><h1>学习计划</h1>' +
      '<p>顺序推进，允许慢，不允许跳；S4 数量关系只在主线完成后作为并行支线。</p></section>' +
      '<div class="button-row"><button type="button" class="primary-btn" data-source="05">查看 05 完整专题表</button>' +
      '<button type="button" data-source="01">查看 01 总纲</button>' +
      '<button type="button" data-source="02">查看 02 关键结论</button></div>' +
      '<section class="panel"><div class="panel-head"><h2>进度总览</h2>' +
      '<span class="muted small">来源：05 · "〇、现在做什么"</span></div>' +
      '<div class="table-wrap"><table class="data-table"><thead><tr>' +
      "<th>专题</th><th>摸底基线</th><th>状态</th><th>下一步</th></tr></thead><tbody>" +
      rows.map(function (row) {
        return '<tr class="' + (row.current ? "is-current" : "") + '">' +
          "<td>" + esc(row.topic) + "</td>" +
          "<td>" + esc(row.baseline) + "</td>" +
          '<td class="status-cell">' + esc(row.status) + "</td>" +
          "<td>" + esc(row.next) + "</td></tr>";
      }).join("") + "</tbody></table></div></section>" +
      '<div class="two-col">' +
      '<section class="panel"><div class="panel-head"><h2>专题通用流程</h2></div>' +
      '<ol class="step-list"><li><strong>先测</strong>：不学习，直接做真题；达标直接打 ☑</li>' +
      "<li><strong>学</strong>：按讲推进，先做例题 → 读助教笔记 → 卡住才看视频 → 做 10 道同类题</li>" +
      "<li><strong>验</strong>：另抽 30 题；不过线只补错题对应讲，再测</li></ol>" +
      '<p class="muted small">毕业考卷锁定与已用卷号登记见 05 原文，抽题前务必核对。</p></section>' +
      '<section class="panel"><div class="panel-head"><h2>05 章节速达</h2></div>' +
      '<div class="toc-list">' + toc.map(function (item) {
        return '<button type="button" data-doc="05" data-anchor="' + esc(item.id) + '">' +
          esc(item.text) + "</button>";
      }).join("") + "</div></section></div>"
    );
  }

  function extractToc(html) {
    const results = [];
    const regex = /<(h[23])\s+id="(h-\d+)">([\s\S]*?)<\/\1>/g;
    let match;
    while ((match = regex.exec(html || "")) !== null) {
      results.push({ id: match[2], text: stripHtml(match[3]) });
    }
    return results;
  }

  function topicTreeHtml() {
    const groups = SUBJECT_TREE[0].groups;
    const body = groups.map(function (group) {
      const chips = group.subs.map(function (sub) {
        return '<button type="button" data-topic="' + esc(group.name) + " · " + esc(sub) + '">' + esc(sub) + "</button>";
      }).join("");
      return '<details class="topic-group"><summary>' + esc(group.name) + "</summary>" +
        '<div class="topic-items">' + chips + "</div></details>";
    }).join("");
    return '<section class="panel"><div class="panel-head"><h2>题型目录</h2>' +
      '<span class="muted small">点击后在新标签打开刷题 App 的对应科目，再按模块选择练习</span></div>' +
      '<div class="topic-tree">' + body + "</div></section>";
  }

  function renderPractice() {
    const items = data.docs.filter(function (doc) { return doc.group === "practice"; });
    const selected = docsById.get(currentPracticeId) || items[0];
    const isHtml = selected && selected.kind === "practice";
    return (
      '<section class="page-head"><h1>练习题目</h1>' +
      '<p>保留现有练习页的答题与答案串能力；完整题库与资源清单见「资料与素材」中的 09。</p></section>' +
      '<section class="panel shuati-panel"><div class="panel-head"><h2>在线刷题 App · 5.8 万题分类练习</h2>' +
      '<span class="muted small">下方空白说明服务未启动：请双击根目录「启动学习台.bat」</span></div>' +
      '<iframe id="shuatiFrame" class="practice-frame" src="http://localhost:3000" title="考公刷题 App"></iframe>' +
      "</section>" +
      '<div class="practice-tabs">' + items.map(function (doc) {
        return '<button type="button" class="tab-btn' +
          (doc.id === selected.id ? " is-active" : "") +
          '" data-practice="' + doc.id + '">' + esc(doc.title) + "</button>";
      }).join("") + "</div>" +
      topicTreeHtml() +
      '<section class="panel practice-panel"><div class="panel-head"><h2>' +
      esc(selected.title) + '</h2><div class="button-row compact">' +
      '<button type="button" data-source="' + selected.id + '">新标签打开</button>' +
      '<button type="button" data-copy="' + esc(selected.path) + '">复制路径</button>' +
      "</div></div>" +
      '<p class="muted small">' + esc(selected.short) + " · " + esc(selected.file) + "</p>" +
      (isHtml
        ? '<iframe id="practiceFrame" class="practice-frame" title="' + esc(selected.title) +
          '"></iframe>'
        : '<div class="prose">' + selected.content + "</div>") +
      "</section>"
    );
  }

  function renderScore() {
    const rows = moduleRate(mergeQuizRows(data.quiz_records || [], state.quiz || []));
    const filled = rows.filter(function (row) { return row.rate !== null; });
    const diagnosis = diagnoseCauses(errorStats(data.mistakes).byCode);
    const rowHtml = rows.length ? rows.map(function (row) {
      const target = QUIZ_TARGETS[row.key];
      const width = row.rate === null ? 0 : Math.max(0, Math.min(100, row.rate));
      const targetLeft = target ? Math.max(0, Math.min(100, target)) : 0;
      const gapText = target && row.rate !== null
        ? (row.rate >= target ? "已达标" : "还差 " + (target - row.rate).toFixed(1) + " 个百分点")
        : (target ? "目标 " + target + "%" : "不计入达标线");
      return '<div class="score-row">' +
        '<span class="score-name">' + esc(row.module) + "</span>" +
        '<div class="score-track">' +
        '<span class="score-fill" style="width:' + width + '%"></span>' +
        (target ? '<span class="score-target" style="left:' + targetLeft + '%" title="目标线"></span>' : "") +
        "</div>" +
        '<span class="score-meta">' + (row.rate === null ? "暂无成绩" : row.rate.toFixed(1) + "% · " + gapText) + "</span>" +
        "</div>";
    }).join("") : '<p class="score-empty">还没有可统计的摸底成绩。完成自测卷后，在 06 的「S0 摸底判卷记录」填入各模块正确率，再运行 build.py。</p>';
    const quizForm = '<details class="inline-toc"><summary>登记一次摸底成绩（可选）</summary>' +
      '<form id="quizForm" class="form-grid" style="margin-top:12px">' +
      '<div class="field"><label for="quizModule">模块</label><select id="quizModule">' +
      ["资料分析", "判断推理", "言语理解", "数量关系", "政治理论", "常识判断"].map(function (name) {
        return '<option value="' + name + '">' + name + "</option>";
      }).join("") + "</select></div>" +
      '<div class="field"><label for="quizDate">日期</label><input id="quizDate" type="date" value="' + todayKey() + '"></div>' +
      '<div class="field"><label for="quizTotal">题数</label><input id="quizTotal" type="number" min="1" value="20"></div>' +
      '<div class="field"><label for="quizCorrect">答对</label><input id="quizCorrect" type="number" min="0" value="0"></div>' +
      '<div class="field"><label for="quizDuration">用时（分钟）</label><input id="quizDuration" type="number" min="0" value="30"></div>' +
      '<div class="field span-2"><button type="submit" class="primary-btn">保存成绩</button></div>' +
      "</form></details>";
    return (
      '<section class="page-head"><h1>成绩与薄弱</h1>' +
      '<p>每个模块一条进度条，黑色竖线是 05 设定的达标线；成绩来自 06 判卷记录，也可在下方临时登记。</p></section>' +
      '<section class="panel"><div class="panel-head"><h2>模块正确率与目标线</h2>' +
      '<span class="muted small">资料 80% · 判断 75% · 言语 70% · 数量 50%</span></div>' +
      '<div class="score-list">' + rowHtml + "</div>" +
      '<div class="diagnosis"><strong>薄弱诊断：</strong>' + esc(diagnosis) + "</div></section>" +
      '<section class="panel"><div class="panel-head"><h2>登记摸底成绩</h2>' +
      '<span class="muted small">只保存在学习台，可随「同步到文档」一并带回 06</span></div>' + quizForm + "</section>"
    );
  }

  function renderMistakes() {
    const stats = errorStats(data.mistakes);
    const modules = Array.from(new Set(data.mistakes.map(function (item) { return item.module; })));
    const reviewedCount = (state.reviewed || []).filter(function (key) { return key.indexOf("m:") === 0; }).length;
    return (
      '<section class="page-head"><h1>纠错本</h1>' +
      '<p>原题、解析、错因来自 06；复习进度按间隔重复排期，保存在学习台，可通过「同步到文档」带回 06。</p></section>' +
      '<div class="stats-bar">' + CAUSE_CODES.map(function (code) {
        const count = stats.byCode[code];
        const width = stats.total ? Math.round((count / stats.total) * 100) : 0;
        return '<div class="stat-item"><div class="stat-top">' +
          causeBadge(code) + "<strong>" + count + "</strong></div>" +
          '<div class="bar"><span style="width:' + width + '%"></span></div></div>';
      }).join("") + "</div>" +
      '<section class="panel"><div class="panel-head"><h2>筛选</h2>' +
      '<span class="muted small">共 ' + stats.total + " 条 · 今日待复习 " + dueMistakes(data.mistakes, state, todayKey()).length + " 条</span></div>" +
      '<div class="filters">' +
      '<select id="mistakeCode"><option value="">全部错因</option>' +
      CAUSE_CODES.map(function (code) {
        return '<option value="' + code + '"' + (mistakeFilters.code === code ? " selected" : "") + ">" +
          code + " " + CODE_LABELS[code] + "</option>";
      }).join("") + "</select>" +
      '<select id="mistakeModule"><option value="">全部模块·题型</option>' +
      modules.map(function (mod) {
        return '<option value="' + esc(mod) + '"' + (mistakeFilters.module === mod ? " selected" : "") + ">" +
          esc(mod) + "</option>";
      }).join("") + "</select>" +
      '<input id="mistakeQuery" type="search" placeholder="搜索原题、解析或错因" value="' +
      esc(mistakeFilters.query) + '">' +
      '<button type="button" data-source="06">打开 06 原文</button>' +
      "</div>" +
      '<div id="mistakeList" class="mistake-list"></div></section>'
    );
  }

  function renderMistakeList() {
    const container = document.getElementById("mistakeList");
    if (!container) return;
    const list = filterMistakes(data.mistakes, mistakeFilters);
    if (!list.length) {
      container.innerHTML = '<p class="muted">没有符合条件的错题。</p>';
      return;
    }
    const day = todayKey();
    container.innerHTML = list.map(function (item, index) {
      const key = mistakeKey(item);
      const entry = (state.byKey || {})[key];
      const due = entry ? entry.due : day;
      const statusText = entry
        ? (entry.status === "learning" ? "学习中 · 第 " + (entry.reps + 1) + " 次" : "复习中 · 第 " + (entry.reps + 1) + " 次")
        : "未安排";
      const dueText = due <= day ? "今天该复习" : addDays(day, 0) === due ? "今天到期" : due + " 到期";
      const dueClass = due <= day ? " review-due" : " review-due is-soon";
      return '<details class="mistake-item"' + (index === 0 && mistakeFilters.query ? " open" : "") + ">" +
        "<summary>" + causeBadge(item.cause_code) +
        '<span class="mistake-module">' + esc(item.module) + "</span>" +
        '<span class="mistake-question">' + esc(item.question) + "</span>" +
        '<span class="' + dueClass.trim() + '">' + dueText + "</span></summary>" +
        '<div class="mistake-body">' +
        "<div><div class=\"field-label\">原题</div><p>" + esc(item.question) + "</p></div>" +
        "<div><div class=\"field-label\">答案解析</div><p>" + esc(item.answer) + "</p></div>" +
        "<div><div class=\"field-label\">错因</div><p>" + esc(item.cause) + "</p></div>" +
        '<div class="source-due">' + statusText + "</div>" +
        '<div class="mistake-actions">' +
        '<button type="button" data-review="' + esc(key) + '" data-result="again">又错了</button>' +
        '<button type="button" class="is-primary" data-review="' + esc(key) + '" data-result="passed">记住了</button>' +
        "</div></div></details>";
    }).join("");
  }

  function renderDocs() {
    const doc = docsById.get(currentDocId) || data.docs[0];
    const toc = doc.kind === "md" ? extractToc(doc.content) : [];
    return (
      '<section class="page-head"><h1>资料与素材</h1>' +
      '<p>全部核心文档按编号集中展示，随时回到原文件核对。</p></section>' +
      '<div class="docs-layout"><aside class="docs-list">' +
      data.docs.map(function (item) {
        return '<button type="button" class="doc-item' +
          (item.id === doc.id ? " is-active" : "") +
          '" data-doc="' + item.id + '"><span class="doc-id">' + esc(item.id) + "</span>" +
          "<span>" + esc(item.title) + "</span></button>";
      }).join("") + "</aside>" +
      '<section class="panel doc-reader"><div class="panel-head"><h2>' +
      esc(doc.title) + '</h2><div class="button-row compact">' +
      '<button type="button" data-source="' + doc.id + '">打开原文件</button>' +
      '<button type="button" data-copy="' + esc(doc.path) + '">复制路径</button>' +
      "</div></div>" +
      '<p class="muted small">' + esc(doc.file) + "</p>" +
      (toc.length ? '<details class="inline-toc"><summary>本文件目录（' + toc.length + ' 节）</summary>' +
        '<div class="toc-list">' + toc.map(function (item) {
          return '<button type="button" data-anchor="' + esc(item.id) + '">' + esc(item.text) + "</button>";
        }).join("") + "</div></details>" : "") +
      (doc.kind === "practice"
        ? '<iframe id="practiceFrame" class="practice-frame" title="' + esc(doc.title) +
          '"></iframe>'
        : '<article class="prose">' + doc.content + "</article>") +
      "</section></div>"
    );
  }

  function mountPracticeFrame() {
    const frame = document.getElementById("practiceFrame");
    if (!frame) return;
    const activeId = currentView === "docs" ? currentDocId : currentPracticeId;
    const doc = docsById.get(activeId);
    if (doc && doc.kind === "practice") {
      const anchor = pendingPracticeAnchor;
      pendingPracticeAnchor = "";
      if (anchor && frame.addEventListener) {
        frame.addEventListener("load", function () {
          try {
            const target = frame.contentDocument && frame.contentDocument.getElementById(anchor);
            if (target && target.scrollIntoView) target.scrollIntoView();
          } catch (error) {
            showToast("已打开练习页，请手动定位到 " + anchor);
          }
        }, { once: true });
      }
      frame.srcdoc = doc.content;
    }
  }

  function render() {
    renderNav();
    document.getElementById("viewTitle").textContent = VIEW_TITLES[currentView];
    document.getElementById("builtAt").textContent = "数据更新：" + (data.built_at || "未知");
    const view = document.getElementById("view");
    if (currentView === "home") view.innerHTML = renderHome();
    else if (currentView === "plan") view.innerHTML = renderPlan();
    else if (currentView === "practice") view.innerHTML = renderPractice();
    else if (currentView === "mistakes") view.innerHTML = renderMistakes();
    else if (currentView === "score") view.innerHTML = renderScore();
    else view.innerHTML = renderDocs();
    if (currentView === "mistakes") renderMistakeList();
    const stale = document.getElementById("staleNote");
    if (stale) stale.hidden = !lastSourceChange();
    syncThemeButton();
    mountPracticeFrame();
    saveState();
  }

  function goTo(target) {
    const parts = String(target || "").split(":");
    const view = parts[0];
    if (!VIEW_TITLES[view]) return;
    const idAndAnchor = String(parts[1] || "").split("#");
    const docId = idAndAnchor[0];
    const anchor = idAndAnchor[1] || "";
    if (view === "practice" && docId && docsById.has(docId)) currentPracticeId = docId;
    if (view === "docs" && docId && docsById.has(docId)) currentDocId = docId;
    pendingPracticeAnchor = anchor;
    currentView = view;
    render();
    window.scrollTo(0, 0);
  }

  function exportState() {
    const payload = Object.assign({}, state, { schemaVersion: 2, exportedAt: new Date().toISOString() });
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = "考公学习台状态.json";
    link.click();
    setTimeout(function () { URL.revokeObjectURL(link.href); }, 1000);
    showToast("已导出学习台状态（含记录、复习进度、计时与主题）");
  }

  function importState(file) {
    const reader = new FileReader();
    reader.onload = function () {
      try {
        state = normalizeState(mergeState(state, JSON.parse(String(reader.result))));
        render();
        showToast("状态已导入");
      } catch (error) {
        showToast("导入失败：文件格式不正确");
      }
    };
    reader.readAsText(file, "utf-8");
  }

  function openModal(title, html) {
    document.getElementById("modalTitle").textContent = title;
    document.getElementById("modalBody").innerHTML = html;
    document.getElementById("modalOverlay").hidden = false;
  }

  function closeModal() {
    document.getElementById("modalOverlay").hidden = true;
  }

  function logFormHtml(presetTopic) {
    const topics = (data.progress || []).map(function (row) { return row.topic; });
    const options = topics.map(function (topic) {
      return '<option value="' + esc(topic) + '"' + (topic === presetTopic ? " selected" : "") + ">" + esc(topic) + "</option>";
    }).join("");
    return '<form id="logForm" class="form-grid">' +
      '<div class="field"><label for="logDate">日期</label><input id="logDate" type="date" value="' + todayKey() + '" required></div>' +
      '<div class="field"><label for="logDuration">耗时（分钟）</label><input id="logDuration" type="number" min="0" value="30"></div>' +
      '<div class="field span-2"><label for="logTopic">专题</label><select id="logTopic">' + options + "</select></div>" +
      '<div class="field span-2"><label for="logContent">学习内容</label><input id="logContent" type="text" placeholder="例如：先测 20 题，正确 12 题" required></div>' +
      '<div class="field span-2"><label for="logNote">备注（可选）</label><input id="logNote" type="text" placeholder="卡点、明天要补的内容"></div>' +
      '<div class="field span-2"><button type="submit" class="primary-btn">保存记录</button></div>' +
      "</form>";
  }

  function saveLogForm(form) {
    const topic = form.querySelector("#logTopic").value;
    const content = form.querySelector("#logContent").value.trim();
    const date = form.querySelector("#logDate").value || todayKey();
    const duration = form.querySelector("#logDuration").value;
    const note = form.querySelector("#logNote").value.trim();
    if (!content) { showToast("请填写学习内容"); return; }
    const entry = {
      id: "log-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      date: date, topic: topic, content: content, duration: duration, note: note,
      synced: false,
      timer: state.timer && state.timer.label ? state.timer.label : "",
    };
    state.logs = (state.logs || []).concat([entry]);
    saveState();
    closeModal();
    render();
    showToast("已记录，可在「同步到文档」中带回 06");
  }

  function saveQuizForm(form) {
    const module = form.querySelector("#quizModule").value;
    const date = form.querySelector("#quizDate").value || todayKey();
    const total = parseInt(form.querySelector("#quizTotal").value, 10);
    const correct = parseInt(form.querySelector("#quizCorrect").value, 10);
    const duration = form.querySelector("#quizDuration").value;
    if (!(total > 0) || !(correct >= 0) || correct > total) { showToast("题数或答对数不正确"); return; }
    const rate = Math.round((correct / total) * 1000) / 10;
    const entry = {
      id: "quiz-" + Date.now().toString(36),
      date: date, module: module, total: total, correct: correct, rate: rate,
      duration: duration, synced: false,
    };
    state.quiz = (state.quiz || []).concat([entry]);
    saveState();
    render();
    showToast("成绩已保存");
  }

  function syncDialogHtml() {
    const payload = buildSyncPayload(state);
    const markdown = renderSyncMarkdown(payload);
    return '<p class="muted small">' + esc(APPLY_INSTRUCTIONS) + "</p>" +
      '<textarea id="syncText" readonly>' + esc(markdown) + "</textarea>" +
      '<div class="button-row"><button type="button" class="primary-btn" data-copy-sync="1">复制内容</button>' +
      '<button type="button" data-mark-synced="1">我已粘贴并重建，标记为已同步</button></div>';
  }

  let timer = { running: false, endAt: 0, remaining: 0, label: "", interval: null };

  function startTimer(minutes, label) {
    timer = { running: true, endAt: Date.now() + minutes * 60000, remaining: minutes * 60000, label: label || "", interval: null };
    state.timer = { label: timer.label, minutes: minutes, startedAt: todayKey() };
    renderTimerBar();
    timer.interval = setInterval(tickTimer, 500);
  }

  function tickTimer() {
    if (!timer.running) return;
    const left = timer.endAt - Date.now();
    timer.remaining = Math.max(0, left);
    renderTimerBar();
    if (left <= 0) {
      timer.running = false;
      clearInterval(timer.interval);
      state.timer = null;
      saveState();
      showToast("计时结束");
    }
  }

  function renderTimerBar() {
    const bar = document.getElementById("timerBar");
    const text = document.getElementById("timerText");
    if (!bar) return;
    if (!timer.running && !timer.remaining) {
      bar.hidden = true;
      return;
    }
    bar.hidden = false;
    document.getElementById("timerLabel").textContent = timer.label || "计时";
    const seconds = Math.ceil(timer.remaining / 1000);
    text.textContent = String(Math.floor(seconds / 60)).padStart(2, "0") + ":" + String(seconds % 60).padStart(2, "0");
    bar.classList.toggle("is-over", seconds <= 0);
    document.getElementById("timerToggle").textContent = timer.running ? "暂停" : "继续";
  }

  function toggleTimer() {
    if (!timer.running) {
      timer.running = true;
      timer.endAt = Date.now() + timer.remaining;
      timer.interval = setInterval(tickTimer, 500);
    } else {
      timer.running = false;
      clearInterval(timer.interval);
      timer.interval = null;
    }
    renderTimerBar();
  }

  function stopTimer() {
    timer.running = false;
    clearInterval(timer.interval);
    timer.interval = null;
    const used = timer.label ? Math.round((timer.remaining > 0 ? (Date.now() - (timer.endAt - timer.remaining)) : 0) / 60000) : 0;
    const minutes = used > 0 ? used : "";
    document.getElementById("timerBar").hidden = true;
    state.timer = null;
    saveState();
    openLogDialogWithPreset("", minutes);
  }

  function openLogDialogWithPreset(topic, minutes) {
    openModal("登记学习结果", logFormHtml(topic));
    const input = document.getElementById("logDuration");
    if (input && minutes) input.value = String(minutes);
  }

  function renderSearchResults(query) {
    const box = document.getElementById("searchResults");
    const results = searchDocs(data.docs, query).slice(0, 12);
    if (!query.trim()) {
      box.innerHTML = '<p class="muted">输入关键词搜索学习计划、练习与素材；只检索本机已收录的核心文档。</p>';
      return;
    }
    if (!results.length) {
      box.innerHTML = '<p class="muted">没有匹配结果。完整题库请从 09 的入口打开。</p>';
      return;
    }
    box.innerHTML = results.map(function (item) {
      return '<button type="button" class="search-result" data-search-doc="' + esc(item.id) + '">' +
        '<div class="search-title">' + esc(item.title) + "</div>" +
        '<div class="muted small">' + esc(item.snippet) + "</div></button>";
    }).join("");
  }

  function toggleSearch(show) {
    const overlay = document.getElementById("searchOverlay");
    overlay.hidden = !show;
    if (show) {
      const input = document.getElementById("searchInput");
      input.value = "";
      renderSearchResults("");
      input.focus();
    }
  }

  document.addEventListener("click", function (event) {
    const anchor = event.target.closest("a[href^='file:///']");
    if (anchor && !event.target.closest(".prose, iframe")) {
      const href = anchor.getAttribute("href");
      window.open(href, "_blank", "noopener");
      event.preventDefault();
      return;
    }
    const target = event.target.closest("[data-view],[data-goto],[data-source],[data-doc],[data-practice],[data-review],[data-copy],[data-anchor],[data-search-doc],[data-close-search],[data-close-modal],[data-timer],[data-log],[data-topic],[data-copy-sync],[data-mark-synced],[data-open-sync]");
    if (!target) return;
    if (target.hasAttribute("data-view")) { goTo(target.getAttribute("data-view")); return; }
    if (target.hasAttribute("data-goto")) { goTo(target.getAttribute("data-goto")); return; }
    if (target.hasAttribute("data-source")) { openSource(target.getAttribute("data-source")); return; }
    if (target.hasAttribute("data-practice")) { goTo("practice:" + target.getAttribute("data-practice")); return; }
    if (target.hasAttribute("data-copy")) { copyText(target.getAttribute("data-copy")); return; }
    if (target.hasAttribute("data-close-search")) { toggleSearch(false); return; }
    if (target.hasAttribute("data-search-doc")) {
      const id = target.getAttribute("data-search-doc");
      const doc = docsById.get(id);
      toggleSearch(false);
      goTo(doc && doc.kind === "practice" ? "practice:" + id : "docs:" + id);
      return;
    }
    if (target.hasAttribute("data-review")) {
      const key = target.getAttribute("data-review");
      const result = target.getAttribute("data-result") || "passed";
      state = applyReview(state, key, result, todayKey());
      saveState();
      renderMistakeList();
      const entry = state.byKey[key];
      showToast(result === "again" ? "已安排明天复习" : "下次复习：" + (entry ? entry.due : ""));
      return;
    }
    if (target.hasAttribute("data-close-modal")) { closeModal(); return; }
    if (target.hasAttribute("data-timer")) {
      const value = parseFloat(target.getAttribute("data-timer"));
      startTimer(value, value <= 2 ? "单题 " + Math.round(value * 60) + " 秒" : value + " 分钟限时");
      return;
    }
    if (target.hasAttribute("data-log")) { openLogDialogWithPreset("", ""); return; }
    if (target.hasAttribute("data-open-sync")) { openModal("同步到文档", syncDialogHtml()); return; }
    if (target.hasAttribute("data-topic")) {
      window.open("http://localhost:3000", "_blank");
      showToast("已打开刷题 App，请选择科目后进入「" + target.getAttribute("data-topic") + "」");
      return;
    }
    if (target.hasAttribute("data-copy-sync")) { copyText(document.getElementById("syncText").value, "同步内容已复制"); return; }
    if (target.hasAttribute("data-mark-synced")) {
      const payload = buildSyncPayload(state);
      payload.logs.forEach(function (item) { item.synced = true; });
      payload.quiz.forEach(function (item) { item.synced = true; });
      state.sync = Object.assign({}, state.sync, {
        lastExportAt: new Date().toISOString(),
        sourceFingerprint: data.sourceFingerprint,
      });
      saveState();
      closeModal();
      render();
      showToast("已标记为同步");
      return;
    }
    if (target.hasAttribute("data-doc")) {
      currentDocId = target.getAttribute("data-doc");
      currentView = "docs";
      render();
      const anchorId = target.getAttribute("data-anchor");
      if (anchorId) {
        const heading = document.getElementById(anchorId);
        if (heading) heading.scrollIntoView();
      }
      return;
    }
    if (target.hasAttribute("data-anchor")) {
      const heading = document.getElementById(target.getAttribute("data-anchor"));
      if (heading) heading.scrollIntoView();
    }
  });

  document.addEventListener("change", function (event) {
    if (event.target.id === "mistakeCode") { mistakeFilters.code = event.target.value; renderMistakeList(); }
    if (event.target.id === "mistakeModule") { mistakeFilters.module = event.target.value; renderMistakeList(); }
    if (event.target.id === "importFile" && event.target.files[0]) {
      importState(event.target.files[0]);
      event.target.value = "";
    }
  });

  document.addEventListener("submit", function (event) {
    if (event.target.id === "logForm") { event.preventDefault(); saveLogForm(event.target); }
    if (event.target.id === "quizForm") { event.preventDefault(); saveQuizForm(event.target); }
  });

  document.addEventListener("input", function (event) {
    if (event.target.id === "mistakeQuery") { mistakeFilters.query = event.target.value; renderMistakeList(); }
    if (event.target.id === "searchInput") { renderSearchResults(event.target.value); }
  });

  document.addEventListener("keydown", function (event) {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
      event.preventDefault();
      toggleSearch(true);
    } else if (event.key === "Escape" && !document.getElementById("searchOverlay").hidden) {
      toggleSearch(false);
    } else if (event.key === "Escape" && !document.getElementById("modalOverlay").hidden) {
      closeModal();
    } else if ((event.key === "g" || event.key === "G") && !isTypingTarget(event.target)) {
      pendingShortcut = "g";
    } else if (pendingShortcut === "g") {
      pendingShortcut = "";
      const view = event.key === "h" ? "home" : (event.key === "m" ? "mistakes" : "");
      if (view) { event.preventDefault(); goTo(view); }
    } else {
      pendingShortcut = "";
    }
  });

  document.getElementById("searchBtn").addEventListener("click", function () { toggleSearch(true); });
  document.getElementById("themeBtn").addEventListener("click", function () {
    state.theme = nextTheme(state.theme || "auto");
    saveState();
    applyTheme(state.theme);
  });
  document.getElementById("syncBtn").addEventListener("click", function () {
    openModal("同步到文档", syncDialogHtml());
  });
  document.getElementById("timerToggle").addEventListener("click", toggleTimer);
  document.getElementById("timerStop").addEventListener("click", stopTimer);
  document.getElementById("modalOverlay").addEventListener("click", function (event) {
    if (event.target.id === "modalOverlay") closeModal();
  });
  document.getElementById("exportBtn").addEventListener("click", exportState);
  document.getElementById("importBtn").addEventListener("click", function () {
    document.getElementById("importFile").click();
  });
  document.getElementById("sourceBtn").addEventListener("click", function () {
    const doc = sourceDocForView();
    if (doc) openSource(doc.id);
  });
  document.getElementById("searchOverlay").addEventListener("click", function (event) {
    if (event.target.id === "searchOverlay") toggleSearch(false);
  });

  function isTypingTarget(target) {
    if (!target || !target.tagName) return false;
    return target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable;
  }

  function applyInitialRoute() {
    const match = /^#(home|plan|practice|mistakes|score|docs)(?:\/(\d+))?$/.exec(location.hash || "");
    if (!match) return;
    currentView = match[1];
    if (match[2] && docsById.has(match[2])) {
      if (currentView === "practice") currentPracticeId = match[2];
      if (currentView === "docs") currentDocId = match[2];
    }
  }

  applyInitialRoute();
  applyTheme(state.theme || "auto");
  render();
})(typeof globalThis !== "undefined" ? globalThis : this);
