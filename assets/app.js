"use strict";

const DATA_KEY = "vocabuster.dataset.v1";
const STATE_KEY = "vocabuster.state.v1";
const CATEGORY_ORDER = ["构词与词性", "短语与搭配", "近义词", "其他"];
const TRANSLATION_MODES = new Set(["always", "after", "never"]);

const els = {
  fileInput: document.getElementById("fileInput"),
  clearDataBtn: document.getElementById("clearDataBtn"),
  dropZone: document.getElementById("dropZone"),
  emptyState: document.getElementById("emptyState"),
  quizState: document.getElementById("quizState"),
  controlPanel: document.querySelector(".control-panel"),
  mobileControlsToggle: document.getElementById("mobileControlsToggle"),
  mobileControlsSummary: document.getElementById("mobileControlsSummary"),
  datasetName: document.getElementById("datasetName"),
  totalCount: document.getElementById("totalCount"),
  answeredCount: document.getElementById("answeredCount"),
  correctCount: document.getElementById("correctCount"),
  favoriteCount: document.getElementById("favoriteCount"),
  modeTabs: document.getElementById("modeTabs"),
  typeSection: document.getElementById("typeSection"),
  typePicker: document.getElementById("typePicker"),
  instantJudgeToggle: document.getElementById("instantJudgeToggle"),
  translationTabs: document.getElementById("translationTabs"),
  judgeAllBtn: document.getElementById("judgeAllBtn"),
  resetAllBtn: document.getElementById("resetAllBtn"),
  queueCount: document.getElementById("queueCount"),
  questionMap: document.getElementById("questionMap"),
  questionCard: document.getElementById("questionCard"),
  toast: document.getElementById("toast"),
};

let questions = [];
let questionById = new Map();
let datasetInfo = null;
let pendingEffect = null;
let toastTimer = 0;

let state = {
  mode: "type",
  selectedType: null,
  instantJudge: false,
  translationMode: "after",
  currentId: null,
  shuffleOrder: [],
  answers: {},
  judged: {},
  favorites: {},
};

init();

function init() {
  state = { ...state, ...readJson(STATE_KEY, {}) };
  bindEvents();
  restoreDataset();
  commit({ persist: false });
}

function bindEvents() {
  els.fileInput.addEventListener("change", async (event) => {
    const [file] = event.target.files;
    if (file) {
      await loadFile(file);
    }
    event.target.value = "";
  });

  els.clearDataBtn.addEventListener("click", () => {
    if (!localStorage.getItem(DATA_KEY) && questions.length === 0) {
      showToast("当前没有缓存题库");
      return;
    }

    const confirmed = window.confirm("清除题库缓存、答题记录和设置？");
    if (!confirmed) {
      return;
    }

    localStorage.removeItem(DATA_KEY);
    localStorage.removeItem(STATE_KEY);
    questions = [];
    questionById = new Map();
    datasetInfo = null;
    state = freshState();
    commit({ persist: false });
    showToast("缓存已清除");
  });

  els.dropZone.addEventListener("dragover", (event) => {
    event.preventDefault();
    els.dropZone.classList.add("drag-over");
  });

  els.dropZone.addEventListener("dragleave", () => {
    els.dropZone.classList.remove("drag-over");
  });

  els.dropZone.addEventListener("drop", async (event) => {
    event.preventDefault();
    els.dropZone.classList.remove("drag-over");
    const [file] = event.dataTransfer.files;
    if (file) {
      await loadFile(file);
    }
  });

  els.modeTabs.addEventListener("click", (event) => {
    const button = event.target.closest("button[data-mode]");
    if (!button) {
      return;
    }
    setMode(button.dataset.mode);
  });

  els.translationTabs.addEventListener("click", (event) => {
    const button = event.target.closest("button[data-translation]");
    if (!button) {
      return;
    }
    state.translationMode = button.dataset.translation;
    commit();
  });

  els.instantJudgeToggle.addEventListener("change", () => {
    state.instantJudge = els.instantJudgeToggle.checked;
    commit();
  });

  els.mobileControlsToggle.addEventListener("click", () => {
    const isOpen = els.controlPanel.classList.toggle("mobile-controls-open");
    els.mobileControlsToggle.setAttribute("aria-expanded", String(isOpen));
  });

  els.judgeAllBtn.addEventListener("click", judgeAllAnswered);
  els.resetAllBtn.addEventListener("click", resetAllProgress);
}

function freshState() {
  return {
    mode: "type",
    selectedType: null,
    instantJudge: false,
    translationMode: "after",
    currentId: null,
    shuffleOrder: [],
    answers: {},
    judged: {},
    favorites: {},
  };
}

async function loadFile(file) {
  try {
    const raw = await file.text();
    const parsed = JSON.parse(raw);
    const normalized = normalizeDataset(parsed);

    questions = normalized;
    questionById = new Map(questions.map((question) => [question.id, question]));
    datasetInfo = {
      name: file.name || "uploaded.json",
      size: file.size,
      importedAt: Date.now(),
    };

    const previousSettings = {
      mode: state.mode,
      instantJudge: state.instantJudge,
      translationMode: state.translationMode,
    };

    state = {
      ...freshState(),
      ...previousSettings,
    };

    saveDataset(raw, datasetInfo);
    commit();
    showToast(`已载入 ${questions.length} 题`);
  } catch (error) {
    console.error(error);
    showToast(error instanceof SyntaxError ? "JSON 解析失败" : error.message);
  }
}

function restoreDataset() {
  const saved = readJson(DATA_KEY, null);
  if (!saved || typeof saved.raw !== "string") {
    return;
  }

  try {
    const parsed = JSON.parse(saved.raw);
    questions = normalizeDataset(parsed);
    questionById = new Map(questions.map((question) => [question.id, question]));
    datasetInfo = {
      name: saved.name || "cached.json",
      size: saved.size || saved.raw.length,
      importedAt: saved.importedAt || null,
    };
  } catch (error) {
    console.error(error);
    localStorage.removeItem(DATA_KEY);
    showToast("缓存题库已失效");
  }
}

function normalizeDataset(parsed) {
  const source = Array.isArray(parsed) ? parsed : parsed?.questions;
  if (!Array.isArray(source) || source.length === 0) {
    throw new Error("题库 JSON 需要包含 questions 数组");
  }

  const usedIds = new Set();
  return source.map((item, index) => normalizeQuestion(item, index, usedIds));
}

function normalizeQuestion(item, index, usedIds) {
  if (!item || typeof item !== "object") {
    throw new Error(`第 ${index + 1} 题格式无效`);
  }

  const questionText = String(item.question ?? item.prompt ?? item.stem ?? "").trim();
  if (!questionText) {
    throw new Error(`第 ${index + 1} 题缺少 question`);
  }

  const options = normalizeOptions(item.options, index);
  let answer = String(
    item.answer ?? item.marked_answer ?? item.correctAnswer ?? item.correct ?? "",
  ).trim();

  if (!options.some((option) => option.key === answer)) {
    const byText = options.find((option) => option.text === answer);
    if (byText) {
      answer = byText.key;
    }
  }

  if (!answer || !options.some((option) => option.key === answer)) {
    throw new Error(`第 ${index + 1} 题答案键无效`);
  }

  const baseId = String(item.id ?? item.number ?? `q-${index + 1}`).trim() || `q-${index + 1}`;
  let id = baseId;
  let suffix = 2;
  while (usedIds.has(id)) {
    id = `${baseId}-${suffix}`;
    suffix += 1;
  }
  usedIds.add(id);

  const type = CATEGORY_ORDER.includes(item.type) ? item.type : "其他";

  return {
    id,
    type,
    question: questionText,
    options,
    answer,
  };
}

function normalizeOptions(input, questionIndex) {
  if (!input || typeof input !== "object") {
    throw new Error(`第 ${questionIndex + 1} 题缺少 options`);
  }

  const entries = Array.isArray(input)
    ? input.map((option, index) => [letterFromIndex(index), option])
    : Object.entries(input);

  const options = entries.map(([fallbackKey, raw], index) => {
    const key = String(raw?.key ?? fallbackKey ?? letterFromIndex(index)).trim();
    const text = String(raw?.text ?? raw?.label ?? raw?.value ?? raw ?? "").trim();
    const translate = String(raw?.translate ?? "").trim();

    if (!key || !text) {
      throw new Error(`第 ${questionIndex + 1} 题存在空选项`);
    }

    return { key, text, translate };
  });

  if (options.length < 2) {
    throw new Error(`第 ${questionIndex + 1} 题至少需要两个选项`);
  }

  return options;
}

function letterFromIndex(index) {
  return String.fromCharCode(65 + index);
}

function ensureState() {
  if (!["type", "shuffle"].includes(state.mode)) {
    state.mode = "type";
  }

  if (!TRANSLATION_MODES.has(state.translationMode)) {
    state.translationMode = "after";
  }

  state.answers = state.answers && typeof state.answers === "object" ? state.answers : {};
  state.judged = state.judged && typeof state.judged === "object" ? state.judged : {};
  state.favorites = state.favorites && typeof state.favorites === "object" ? state.favorites : {};
  state.shuffleOrder = Array.isArray(state.shuffleOrder) ? state.shuffleOrder : [];

  if (questions.length === 0) {
    state.currentId = null;
    return;
  }

  const validIds = new Set(questions.map((question) => question.id));
  pruneRecord(state.answers, validIds);
  pruneRecord(state.judged, validIds);
  pruneRecord(state.favorites, validIds);

  const availableTypes = getAvailableTypes();
  if (!availableTypes.includes(state.selectedType)) {
    state.selectedType = availableTypes[0] ?? "其他";
  }

  if (state.mode === "shuffle") {
    const validOrder = state.shuffleOrder.filter((id) => validIds.has(id));
    if (validOrder.length !== questions.length) {
      state.shuffleOrder = shuffle(questions.map((question) => question.id));
    } else {
      state.shuffleOrder = validOrder;
    }
  }

  const queueIds = getQueueIds();
  if (!queueIds.includes(state.currentId)) {
    state.currentId = queueIds[0] ?? null;
  }
}

function pruneRecord(record, validIds) {
  for (const key of Object.keys(record)) {
    if (!validIds.has(key)) {
      delete record[key];
    }
  }
}

function getAvailableTypes() {
  const counts = countByType();
  return CATEGORY_ORDER.filter((type) => counts[type] > 0);
}

function countByType() {
  return questions.reduce((counts, question) => {
    counts[question.type] = (counts[question.type] || 0) + 1;
    return counts;
  }, {});
}

function getQueueIds() {
  if (state.mode === "shuffle") {
    return state.shuffleOrder.filter((id) => questionById.has(id));
  }
  return questions
    .filter((question) => question.type === state.selectedType)
    .map((question) => question.id);
}

function getCurrentQuestion() {
  return state.currentId ? questionById.get(state.currentId) : null;
}

function commit(options = {}) {
  const { persist = true } = options;
  ensureState();
  if (persist) {
    saveState();
  }
  render();
}

function render() {
  const hasData = questions.length > 0;
  els.emptyState.classList.toggle("hidden", hasData);
  els.quizState.classList.toggle("hidden", !hasData);
  els.clearDataBtn.disabled = !hasData && !localStorage.getItem(DATA_KEY);

  if (!hasData) {
    return;
  }

  renderSummary();
  renderControls();
  renderQuestionMap();
  renderQuestionCard();
}

function renderSummary() {
  const ids = new Set(questions.map((question) => question.id));
  const answered = Object.keys(state.answers).filter((id) => ids.has(id)).length;
  const correct = questions.filter(
    (question) => state.judged[question.id] && state.answers[question.id] === question.answer,
  ).length;
  const favorites = Object.keys(state.favorites).filter((id) => ids.has(id)).length;

  els.datasetName.textContent = datasetInfo?.name || "本地题库";
  els.totalCount.textContent = String(questions.length);
  els.answeredCount.textContent = String(answered);
  els.correctCount.textContent = String(correct);
  els.favoriteCount.textContent = String(favorites);
}

function renderControls() {
  for (const button of els.modeTabs.querySelectorAll("button[data-mode]")) {
    button.classList.toggle("active", button.dataset.mode === state.mode);
  }

  for (const button of els.translationTabs.querySelectorAll("button[data-translation]")) {
    button.classList.toggle("active", button.dataset.translation === state.translationMode);
  }

  els.instantJudgeToggle.checked = Boolean(state.instantJudge);
  els.typeSection.classList.toggle("hidden", state.mode !== "type");
  els.mobileControlsSummary.textContent =
    state.mode === "shuffle" ? "打乱刷题" : `按类型刷 · ${state.selectedType || "全部"}`;

  const counts = countByType();
  els.typePicker.replaceChildren(
    ...CATEGORY_ORDER.map((type) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "type-button";
      button.classList.toggle("active", type === state.selectedType);
      button.disabled = !counts[type];
      button.append(span(type), span(String(counts[type] || 0)));
      button.addEventListener("click", () => {
        state.mode = "type";
        state.selectedType = type;
        state.currentId = null;
        commit();
      });
      return button;
    }),
  );

  const queueIds = getQueueIds();
  const pending = queueIds.filter((id) => state.answers[id] && !state.judged[id]).length;
  els.judgeAllBtn.disabled = pending === 0;
  els.resetAllBtn.disabled =
    Object.keys(state.answers).length === 0 && Object.keys(state.judged).length === 0;
}

function renderQuestionMap() {
  const queueIds = getQueueIds();
  const currentIndex = Math.max(0, queueIds.indexOf(state.currentId));
  els.queueCount.textContent = queueIds.length ? `${currentIndex + 1} / ${queueIds.length}` : "0 / 0";

  els.questionMap.replaceChildren(
    ...queueIds.map((id, index) => {
      const question = questionById.get(id);
      const button = document.createElement("button");
      button.type = "button";
      button.className = "map-button";
      button.textContent = String(index + 1);
      button.title = `${question.id} · ${question.type}`;
      button.classList.toggle("current", id === state.currentId);
      button.classList.toggle("answered", Boolean(state.answers[id]));
      button.classList.toggle("favorite", Boolean(state.favorites[id]));
      if (state.judged[id]) {
        button.classList.toggle("correct", state.answers[id] === question.answer);
        button.classList.toggle("wrong", state.answers[id] !== question.answer);
      }
      button.addEventListener("click", () => {
        state.currentId = id;
        commit();
      });
      return button;
    }),
  );
}

function renderQuestionCard() {
  const queueIds = getQueueIds();
  const question = getCurrentQuestion();

  if (!question || queueIds.length === 0) {
    const empty = document.createElement("div");
    empty.className = "empty-card";
    const box = document.createElement("div");
    const title = document.createElement("h2");
    title.textContent = "当前类型没有题目";
    const text = document.createElement("p");
    text.textContent = "切换类型或打乱刷题后继续。";
    box.append(title, text);
    empty.append(box);
    els.questionCard.className = "question-card";
    els.questionCard.replaceChildren(empty);
    return;
  }

  const index = queueIds.indexOf(question.id);
  const selected = state.answers[question.id];
  const judged = Boolean(state.judged[question.id]);
  const correct = judged && selected === question.answer;

  els.questionCard.className = "question-card";
  const inner = document.createElement("div");
  inner.className = "question-inner";

  const top = document.createElement("div");
  top.className = "question-top";

  const meta = document.createElement("div");
  meta.className = "question-meta";
  meta.append(
    chip(`第 ${index + 1} / ${queueIds.length} 题`),
    chip(question.type, "type"),
    chip(question.id),
  );

  const favoriteTop = iconButton("star", state.favorites[question.id] ? "取消收藏" : "收藏");
  favoriteTop.classList.toggle("favorite", Boolean(state.favorites[question.id]));
  favoriteTop.addEventListener("click", () => toggleFavorite(question.id));

  top.append(meta, favoriteTop);

  const text = document.createElement("p");
  text.className = "question-text";
  appendQuestionText(text, question.question);

  const optionList = document.createElement("ul");
  optionList.className = "option-list";

  for (const option of question.options) {
    const item = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    button.className = "option-button";
    button.disabled = judged;
    button.classList.toggle("selected", selected === option.key);
    if (judged) {
      button.classList.toggle("correct", option.key === question.answer);
      button.classList.toggle("wrong", selected === option.key && selected !== question.answer);
    }
    button.setAttribute("aria-pressed", selected === option.key ? "true" : "false");
    button.addEventListener("click", () => chooseOption(question.id, option.key));

    const key = document.createElement("span");
    key.className = "option-key";
    key.textContent = option.key;

    const main = document.createElement("span");
    main.className = "option-main";
    const word = document.createElement("span");
    word.className = "option-word";
    word.textContent = option.text;
    main.append(word);

    if (shouldShowTranslation(question.id, option.translate)) {
      const translation = document.createElement("span");
      translation.className = "option-translation";
      translation.textContent = option.translate;
      main.append(translation);
    }

    button.append(key, main);
    item.append(button);
    optionList.append(item);
  }

  const verdict = document.createElement("div");
  verdict.className = "verdict";
  if (judged) {
    verdict.classList.add("show", correct ? "correct" : "wrong");
    const answerText = question.options.find((option) => option.key === question.answer)?.text || "";
    verdict.textContent = correct
      ? "判定正确"
      : `判定错误，正确答案 ${question.answer}. ${answerText}`;
  }

  const actions = document.createElement("div");
  actions.className = "question-actions";

  const left = document.createElement("div");
  left.className = "cluster";
  const reset = actionButton("refresh", "重置本题");
  reset.disabled = !state.answers[question.id] && !state.judged[question.id];
  reset.addEventListener("click", () => resetQuestion(question.id));
  const favorite = actionButton("star", state.favorites[question.id] ? "取消收藏" : "收藏");
  favorite.classList.toggle("favorite", Boolean(state.favorites[question.id]));
  favorite.addEventListener("click", () => toggleFavorite(question.id));
  left.append(reset, favorite);

  const right = document.createElement("div");
  right.className = "cluster";
  const prev = actionButton("arrow-left", "上一道");
  prev.disabled = index <= 0;
  prev.addEventListener("click", () => navigate(-1));
  const next = actionButton("arrow-right", "下一道");
  next.disabled = index >= queueIds.length - 1;
  next.addEventListener("click", () => navigate(1));
  right.append(prev, next);

  actions.append(left, right);
  inner.append(top, text, optionList, verdict, actions);
  els.questionCard.replaceChildren(inner);

  if (pendingEffect) {
    const effect = pendingEffect;
    pendingEffect = null;
    requestAnimationFrame(() => {
      els.questionCard.classList.add(effect);
    });
  }
}

function appendQuestionText(target, text) {
  const parts = text.split(/(\[[^\]]+\])/g).filter(Boolean);
  for (const part of parts) {
    if (part.startsWith("[") && part.endsWith("]")) {
      const mark = document.createElement("mark");
      mark.textContent = part;
      target.append(mark);
    } else {
      target.append(document.createTextNode(part));
    }
  }
}

function shouldShowTranslation(questionId, translation) {
  if (!translation) {
    return false;
  }
  if (state.translationMode === "always") {
    return true;
  }
  if (state.translationMode === "after" && state.judged[questionId]) {
    return true;
  }
  return false;
}

function chooseOption(questionId, optionKey) {
  if (state.judged[questionId]) {
    return;
  }

  state.answers[questionId] = optionKey;

  if (state.instantJudge) {
    state.judged[questionId] = true;
    const question = questionById.get(questionId);
    const correct = question && question.answer === optionKey;
    pendingEffect = correct ? "correct-flash" : "wrong-flash";
    showToast(correct ? "判定正确" : "判定错误");
  }

  commit();
}

function judgeAllAnswered() {
  const queueIds = getQueueIds();
  let judgedCount = 0;
  let correctCount = 0;
  let currentWasJudged = false;

  for (const id of queueIds) {
    if (state.answers[id] && !state.judged[id]) {
      state.judged[id] = true;
      judgedCount += 1;
      const question = questionById.get(id);
      if (question && state.answers[id] === question.answer) {
        correctCount += 1;
      }
      if (id === state.currentId) {
        currentWasJudged = true;
      }
    }
  }

  if (judgedCount === 0) {
    showToast("没有待判定的已答题");
    commit();
    return;
  }

  if (currentWasJudged) {
    const question = getCurrentQuestion();
    pendingEffect = state.answers[question.id] === question.answer ? "correct-flash" : "wrong-flash";
  }

  showToast(`已判定 ${judgedCount} 题，正确 ${correctCount} 题`);
  commit();
}

function resetAllProgress() {
  state.answers = {};
  state.judged = {};
  state.currentId = null;
  commit();
  showToast("答题记录已重置");
}

function resetQuestion(id) {
  delete state.answers[id];
  delete state.judged[id];
  commit();
}

function toggleFavorite(id) {
  if (state.favorites[id]) {
    delete state.favorites[id];
  } else {
    state.favorites[id] = true;
  }
  commit();
}

function navigate(delta) {
  const queueIds = getQueueIds();
  const index = queueIds.indexOf(state.currentId);
  const nextIndex = index + delta;
  if (nextIndex < 0 || nextIndex >= queueIds.length) {
    return;
  }
  state.currentId = queueIds[nextIndex];
  commit();
}

function setMode(mode) {
  if (!["type", "shuffle"].includes(mode)) {
    return;
  }

  if (mode === "shuffle" && state.mode === "shuffle") {
    state.shuffleOrder = shuffle(questions.map((question) => question.id));
    state.currentId = null;
    showToast("已重新打乱");
  } else if (mode === "shuffle") {
    state.shuffleOrder = shuffle(questions.map((question) => question.id));
    state.currentId = null;
  } else if (state.mode !== mode) {
    state.currentId = null;
  }

  state.mode = mode;
  commit();
}

function actionButton(iconName, label) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "button ghost";
  button.append(icon(iconName), span(label));
  return button;
}

function iconButton(iconName, label) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "icon-button";
  button.setAttribute("aria-label", label);
  button.title = label;
  button.append(icon(iconName));
  return button;
}

function icon(name) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
  use.setAttribute("href", `#icon-${name}`);
  svg.append(use);
  return svg;
}

function chip(text, extraClass = "") {
  const element = document.createElement("span");
  element.className = `chip ${extraClass}`.trim();
  element.textContent = text;
  return element;
}

function span(text) {
  const element = document.createElement("span");
  element.textContent = text;
  return element;
}

function shuffle(items) {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function readJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch (error) {
    console.error(error);
    return fallback;
  }
}

function saveDataset(raw, info) {
  try {
    localStorage.setItem(
      DATA_KEY,
      JSON.stringify({
        ...info,
        raw,
      }),
    );
  } catch (error) {
    console.error(error);
    showToast("题库过大，浏览器缓存写入失败");
  }
}

function saveState() {
  try {
    localStorage.setItem(STATE_KEY, JSON.stringify(state));
  } catch (error) {
    console.error(error);
    showToast("状态缓存写入失败");
  }
}

function showToast(message) {
  window.clearTimeout(toastTimer);
  els.toast.textContent = message;
  els.toast.classList.add("show");
  toastTimer = window.setTimeout(() => {
    els.toast.classList.remove("show");
  }, 2400);
}
