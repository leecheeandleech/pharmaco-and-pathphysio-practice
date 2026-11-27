import { setupQuestionEditor } from "./question-editor.js";
import { setupChapterOrganizer } from "./chapter-organizer.js";

const themeControl = document.getElementById("theme");
const themeStorageKey = "pharmacology-midterm.theme.v1";
const systemTheme = matchMedia("(prefers-color-scheme: dark)");
const themes = new Set(["system", "light", "dark"]);

try {
  const saved = localStorage.getItem(themeStorageKey);
  if (themes.has(saved)) themeControl.value = saved;
} catch {
  // The control still applies to the current page when storage is unavailable.
}

function updateTheme() {
  document.documentElement.dataset.theme = themeControl.value === "system"
    ? (systemTheme.matches ? "dark" : "light")
    : themeControl.value;
}

themeControl.addEventListener("change", () => {
  updateTheme();
  try {
    localStorage.setItem(themeStorageKey, themeControl.value);
  } catch {
    // This choice stays active for the current page.
  }
});
systemTheme.addEventListener("change", updateTheme);
updateTheme();

async function loadQuiz() {
  const status = document.getElementById("load-status");
  try {
    const response = await fetch("/api/bank", { cache: "no-store" });
    const bank = await response.json();
    if (!response.ok) throw new Error(bank.error || "The question bank could not be loaded.");
    startQuiz(bank);
    document.getElementById("show-sources").disabled = false;
    document.getElementById("show-question-editor").disabled = false;
    document.getElementById("show-chapter-organizer").disabled = false;
    document.getElementById("workspace").dataset.ready = "true";
    status.hidden = true;
  } catch (error) {
    const message = location.protocol === "file:"
      ? "Run npm start in the quiz folder, then open the local address printed in the terminal."
      : "Question bank unavailable. " + error.message;
    status.textContent = message;
  }
}

function startQuiz(data) {
  "use strict";

  let { questions, chapters, cases, sources, guides, mixedIds, practiceIds = [] } = data;
  let questionById = new Map(questions.map(question => [question.id, question]));
  let chapterById = new Map(chapters.map(chapter => [chapter.id, chapter]));
  let mixedQuestions = mixedIds.map(id => questionById.get(id));
  let practiceQuestions = practiceIds.map(id => questionById.get(id));
  const practiceTopic = "mixed-practice";
  const letters = "ABCDE";
  const storageKey = "pharmacology-midterm.practice.v1";
  const validModes = new Set(["all", "open", "missed", "flagged"]);
  const defaults = { topic: "all", mode: "all", format: "all", order: "chapter", question: null };
  const ui = Object.fromEntries(Array.from(document.querySelectorAll("[id]"), node => [node.id, node]));

  let storageAvailable = true;
  const state = readProgress();
  const requestedPractice = new URLSearchParams(location.search).get("practice") === "mixed";
  if (requestedPractice && practiceQuestions.length && state.topic !== practiceTopic) {
    state.topic = practiceTopic;
    state.mode = "all";
    state.question = null;
  }
  const drafts = new Map();
  let retrying = null;
  let visible = [];
  let questionIndex = -1;

  function validResponse(id, choice, revisions) {
    const question = questionById.get(id);
    const savedRevision = revisions && Object.hasOwn(revisions, id) ? revisions[id] : undefined;
    return question && Number.isInteger(choice) && choice >= 0 && choice < question.choices.length
      && savedRevision === question.answerRevision;
  }

  function readProgress() {
    let saved;
    try {
      saved = JSON.parse(localStorage.getItem(storageKey)) || {};
      localStorage.setItem(storageKey, JSON.stringify(saved));
    } catch {
      storageAvailable = false;
      saved = {};
    }

    const responses = new Map();
    for (const [id, choice] of Object.entries(saved.responses || {})) {
      if (validResponse(id, choice, saved.answerRevisions)) {
        responses.set(id, choice);
      }
    }
    const flagged = Array.isArray(saved.flagged) ? saved.flagged : [];
    const validTopic = chapterById.has(saved.topic) || (saved.topic === practiceTopic && practiceQuestions.length > 0);
    return {
      topic: validTopic ? saved.topic : defaults.topic,
      mode: validModes.has(saved.mode) ? saved.mode : defaults.mode,
      format: ["extended", "short"].includes(saved.format) ? saved.format : defaults.format,
      order: saved.order === "mixed" ? saved.order : defaults.order,
      question: questionById.has(saved.question) ? saved.question : defaults.question,
      responses,
      flagged: new Set(flagged.filter(id => questionById.has(id))),
    };
  }

  function progressSnapshot() {
    const revisions = [];
    for (const id of state.responses.keys()) {
      const revision = questionById.get(id).answerRevision;
      if (revision) revisions.push([id, revision]);
    }
    return {
      responses: Object.fromEntries(state.responses),
      flagged: Array.from(state.flagged),
      ...(revisions.length ? { answerRevisions: Object.fromEntries(revisions) } : {}),
    };
  }

  function saveProgress() {
    if (storageAvailable) {
      try {
        const { topic, mode, format, order, question } = state;
        localStorage.setItem(storageKey, JSON.stringify({ topic, mode, format, order, question, ...progressSnapshot() }));
      } catch {
        storageAvailable = false;
      }
    }
    ui["storage-status"].textContent = storageAvailable
      ? "Progress saved in this browser."
      : "Progress available for this session only.";
  }

  function make(tag, className, content) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (content !== undefined) node.textContent = content;
    return node;
  }

  function makeLink(href, label) {
    const link = make("a", "", label);
    link.href = href;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    return link;
  }

  function addTopic(parent, id, title, count) {
    const button = make("button", id === "all" ? "topic-btn all-topic" : "topic-btn");
    button.type = "button";
    button.dataset.topic = id;
    const label = make("span", "", title);
    const amount = make("small", "", String(count));
    amount.setAttribute("aria-label", count + (count === 1 ? " question" : " questions"));
    button.append(label, amount);
    parent.append(button);
  }

  function buildTopics(expanded) {
    ui.topics.replaceChildren();
    addTopic(ui.topics, "all", "All topics", questions.length);
    if (practiceQuestions.length) addTopic(ui.topics, practiceTopic, "Mixed practice", practiceQuestions.length);
    const groups = new Map();
    for (const chapter of chapters) {
      let unit = groups.get(chapter.group);
      if (!unit) {
        unit = make("details", "unit");
        unit.open = expanded ? expanded.has(chapter.group) : groups.size === 0;
        unit.append(make("summary", "", chapter.group));
        ui.topics.append(unit);
        groups.set(chapter.group, unit);
      }
      addTopic(unit, chapter.id, chapter.label, chapter.count);
    }
  }

  function buildSources() {
    const course = [
      [guides.CV.url, guides.CV.title],
      [guides.RGU.url, guides.RGU.title],
      [guides.sample.url, guides.sample.title],
      [guides.CV.url + "#page=179", "Cardiovascular single-best-answer and shared-case samples"],
    ];
    if (guides.sample01) course.push([guides.sample01.url, guides.sample01.title]);
    for (const [href, label] of course) {
      const item = make("li");
      item.append(makeLink(href, label));
      ui["course-links"].append(item);
    }
    for (const [label, href] of Object.values(sources)) {
      const item = make("li");
      item.append(makeLink(href, label));
      ui["external-links"].append(item);
    }
  }

  function restoreTopicVisibility() {
    const selected = ui.topics.querySelector('[data-topic="' + state.topic + '"]');
    const unit = selected?.closest("details");
    if (unit) unit.open = true;
  }

  function statusOf(question) {
    if (!state.responses.has(question.id)) return "unanswered";
    return state.responses.get(question.id) === question.answer ? "correct" : "missed";
  }

  function matchesMode(question) {
    switch (state.mode) {
      case "open": return !state.responses.has(question.id);
      case "missed": return statusOf(question) === "missed";
      case "flagged": return state.flagged.has(question.id);
      default: return true;
    }
  }

  function scopedQuestions() {
    if (state.topic === practiceTopic) return practiceQuestions;
    const ordered = state.order === "mixed" ? mixedQuestions : questions;
    return ordered.filter(question => (state.topic === "all" || question.topic === state.topic)
      && (state.format === "all" || (state.format === "short" ? question.type === "s" : question.extended)));
  }

  function refreshView() {
    // Keep the current question visible long enough to read feedback after its status changes.
    visible = scopedQuestions().filter(question => question.id === state.question || matchesMode(question));
    questionIndex = visible.findIndex(question => question.id === state.question);
    if (questionIndex === -1 && visible.length > 0) {
      questionIndex = 0;
      state.question = visible[0].id;
    }
    if (visible.length === 0) state.question = null;
  }

  function render() {
    refreshView();
    const isPractice = state.topic === practiceTopic;
    const chapter = chapterById.get(state.topic);
    const count = chapter?.count ?? questions.length;
    ui["topic-title"].textContent = isPractice ? "Mixed practice" : chapter?.label ?? "All questions";
    const extended = !isPractice && state.format === "extended";
    const filteredFormat = !isPractice && state.format !== "all";
    const total = isPractice ? practiceQuestions.length : filteredFormat ? scopedQuestions().length : count;
    const label = (extended ? " extended-case question" : state.format === "short" && !isPractice
      ? " short question" : " question") + (total === 1 ? "" : "s");
    ui["topic-count"].textContent = state.mode === "all"
      ? total + label
      : visible.length + " of " + total + " in this view";
    ui.mode.value = state.mode;
    ui.format.value = state.format;
    ui.order.value = state.order;
    ui["format-control"].hidden = isPractice;
    ui["order-control"].hidden = isPractice;
    syncPracticeUrl(isPractice);
    for (const button of ui.topics.querySelectorAll("[data-topic]")) {
      if (button.dataset.topic === state.topic) button.setAttribute("aria-current", "true");
      else button.removeAttribute("aria-current");
    }

    const question = visible[questionIndex];
    ui.question.hidden = !question;
    ui.empty.hidden = Boolean(question);
    ui.navigation.hidden = !question;
    if (question) {
      renderQuestion(question);
      renderNavigator();
    } else {
      renderEmptyState();
    }
    renderProgress();
    saveProgress();
  }

  function syncPracticeUrl(isPractice) {
    const route = new URL(location.href);
    if (isPractice) route.searchParams.set("practice", "mixed");
    else if (route.searchParams.get("practice") === "mixed") route.searchParams.delete("practice");
    if (route.href !== location.href) history.replaceState(null, "", route);
  }

  function renderQuestion(question) {
    const shared = cases[question.type];
    const chapter = chapterById.get(question.topic);
    const isRetry = retrying === question.id;
    const submitted = state.responses.has(question.id) && !isRetry;
    const selected = submitted ? state.responses.get(question.id) : drafts.get(question.id);
    const flagged = state.flagged.has(question.id);

    ui["question-number"].textContent = "Question " + (questionIndex + 1) + " of " + visible.length;
    const kind = shared
      ? (question.extended ? "Extended case" : "Shared case") + " · Part " + question.casePart + " of " + question.caseSize
      : { m: "Mechanism", s: "Short question" }[question.type] ?? "Clinical vignette";
    ui["question-type"].textContent = chapter.label + " · " + kind;
    ui["question-type"].hidden = state.topic === practiceTopic;
    ui.flag.setAttribute("aria-pressed", String(flagged));
    ui["flag-label"].textContent = flagged ? "Flagged" : "Flag";
    ui.case.hidden = !shared;
    ui.case.dataset.extended = String(Boolean(question.extended));
    ui["case-title"].textContent = shared?.title ?? "";
    ui["case-text"].textContent = shared?.context ?? "";
    ui.context.hidden = !question.context;
    ui.context.textContent = question.context;
    ui.prompt.textContent = question.prompt;

    ui.options.disabled = submitted;
    ui.choices.replaceChildren();
    question.choices.forEach((label, index) => {
      ui.choices.append(renderChoice(label, index, selected, submitted, question.answer));
    });

    ui.submit.hidden = submitted;
    ui.submit.disabled = submitted || selected === undefined;
    ui.retry.hidden = !submitted;
    ui.previous.disabled = questionIndex <= 0;
    ui.next.disabled = questionIndex >= visible.length - 1;
    ui.feedback.hidden = !submitted;
    if (submitted) renderFeedback(question, selected, chapter);
  }

  function renderChoice(label, index, selected, submitted, answer) {
    const row = make("label", "choice");
    const input = make("input", "sr-only");
    input.type = "radio";
    input.name = "choice";
    input.value = String(index);
    input.checked = index === selected;
    const letter = make("span", "choice-letter", letters[index]);
    letter.setAttribute("aria-hidden", "true");
    row.append(input, letter, make("span", "choice-text", label));

    if (submitted) {
      row.classList.add("is-locked");
      if (index === answer) {
        row.classList.add("is-correct");
        row.append(make("span", "choice-status", index === selected ? "Your correct choice" : "Correct answer"));
      } else if (index === selected) {
        row.classList.add("is-wrong");
        row.append(make("span", "choice-status", "Your choice"));
      }
    }
    return row;
  }

  function renderFeedback(question, selected, chapter) {
    const correct = selected === question.answer;
    const answer = question.answer;
    ui.feedback.dataset.result = correct ? "correct" : "incorrect";
    ui["feedback-result"].textContent = correct ? "Correct" : "Incorrect";
    ui["feedback-answer"].textContent = letters[answer] + ". " + question.choices[answer];
    const subject = { pharmacology: "Pharmacology", pathophysiology: "Pathophysiology" }[question.subject];
    ui["feedback-topic"].textContent = [chapter.label, subject].filter(Boolean).join(" · ");
    ui["feedback-topic"].hidden = state.topic !== practiceTopic;
    ui["feedback-why"].textContent = question.why;
    ui["feedback-zh"].textContent = question.zh;
    ui["feedback-zh"].hidden = !question.zh;
    const guide = guides[chapter.guide];
    ui["feedback-sources"].replaceChildren();
    if (guide) {
      ui["feedback-sources"].append(makeLink(guide.url + "#page=" + chapter.page,
        "Course guide · " + (chapter.guide === "CV" ? "Cardiovascular" : "Respiratory/GI/Renal") + " " + chapter.number));
    }
    if (question.ref) {
      const [label, href] = sources[question.ref];
      ui["feedback-sources"].append(makeLink(href, label));
    }
    ui["feedback-sources"].hidden = !ui["feedback-sources"].childElementCount;
  }

  function renderEmptyState() {
    const message = {
      all: ["No questions in this view", "Choose a topic to continue."],
      open: ["No unanswered questions", "Every question in this topic has a submitted answer."],
      missed: ["No missed questions", "Missed questions appear here after you submit an incorrect answer."],
      flagged: ["No flagged questions", "Use Flag on a question to save it for review."],
    }[state.mode];
    const emptyChapter = chapterById.get(state.topic)?.count === 0;
    if (emptyChapter) {
      message[0] = "This chapter has no questions yet";
      message[1] = "Add a question here or import a JSON file using the chapter code.";
    } else if (state.topic !== practiceTopic && state.mode === "all" && state.format !== "all") {
      message[0] = state.format === "short" ? "No short questions in this topic" : "No extended cases in this topic";
      message[1] = "Choose another topic or show all formats.";
    }
    ui["clear-filter"].hidden = emptyChapter;
    ui["empty-add-question"].hidden = !emptyChapter;
    ui["clear-filter"].textContent = state.mode === "all" ? "Show all formats" : "Clear status filter";
    ui["empty-title"].textContent = message[0];
    ui["empty-copy"].textContent = message[1];
    ui["notice"].textContent = message[0];
  }

  function renderProgress() {
    let correct = 0;
    for (const [id, answer] of state.responses) {
      if (questionById.get(id).answer === answer) correct += 1;
    }
    const answered = state.responses.size;
    ui.answered.textContent = String(answered);
    ui["answered-total"].textContent = "of " + questions.length + " answered";
    ui.progress.max = questions.length;
    ui.progress.value = answered;
    ui.progress.textContent = answered + " of " + questions.length;
    ui.accuracy.textContent = answered ? Math.round(100 * correct / answered) + "%" : "—";
    ui["flagged-count"].textContent = String(state.flagged.size);
  }

  function renderNavigator() {
    ui["jump-number"].max = String(visible.length);
    ui["jump-number"].placeholder = "1–" + visible.length;
    ui["jump-number"].value = "";
    ui["jump-error"].textContent = "";
    const windowSize = 16;
    const start = Math.floor(questionIndex / windowSize) * windowSize;
    ui.navigator.replaceChildren();
    visible.slice(start, start + windowSize).forEach((question, offset) => {
      const index = start + offset;
      const number = index + 1;
      const button = make("button", "nav-number", String(number));
      button.type = "button";
      button.dataset.index = String(index);
      button.dataset.status = statusOf(question);
      button.dataset.flagged = String(state.flagged.has(question.id));
      const suffix = state.flagged.has(question.id) ? ", flagged" : "";
      button.setAttribute("aria-label", "Question " + number + ", " + statusOf(question) + suffix);
      if (index === questionIndex) button.setAttribute("aria-current", "true");
      ui.navigator.append(button);
    });
  }

  function focusInView(node, start = node) {
    node.focus({ preventScroll: true });
    const bounds = start.getBoundingClientRect();
    if (bounds.top < 12 || bounds.top + Math.min(bounds.height, 84) > window.innerHeight - 12) {
      start.scrollIntoView({ block: "start" });
    }
  }

  function goTo(index) {
    const target = visible[index];
    if (!target) return;
    if (target.id !== state.question) retrying = null;
    state.question = target.id;
    render();
    focusInView(ui.prompt, ui.question);
  }

  function changeFilters(topic, mode, order, format = state.format) {
    state.topic = topic;
    state.mode = mode;
    state.format = format;
    state.order = order;
    const previous = scopedQuestions().find(question => question.id === state.question && matchesMode(question));
    state.question = previous?.id ?? null;
    retrying = null;
    render();
  }

  function toggleFlag() {
    const id = state.question;
    if (!id) return;
    if (state.flagged.has(id)) state.flagged.delete(id);
    else state.flagged.add(id);
    const flagged = state.flagged.has(id);
    ui.flag.setAttribute("aria-pressed", String(flagged));
    ui["flag-label"].textContent = flagged ? "Flagged" : "Flag";
    ui.notice.textContent = flagged ? "Question flagged." : "Flag removed.";
    renderProgress();
    renderNavigator();
    saveProgress();
  }

  function submitAnswer(event) {
    event.preventDefault();
    const question = visible[questionIndex];
    if (!question || state.responses.has(question.id) && retrying !== question.id) return;
    const selected = drafts.get(question.id);
    if (selected === undefined) return;
    state.responses.set(question.id, selected);
    drafts.delete(question.id);
    retrying = null;
    render();
    focusInView(ui.feedback);
  }

  function retryQuestion() {
    retrying = state.question;
    drafts.delete(state.question);
    render();
    focusInView(ui.choices.querySelector("input"), ui.choices);
  }

  function setMobileTopics(open) {
    ui.sidebar.classList.toggle("is-open", open);
    ui["toggle-topics"].setAttribute("aria-expanded", String(open));
  }

  const mobileQuery = matchMedia("(max-width: 760px)");
  function placeSidebar() {
    if (mobileQuery.matches) ui["mobile-sidebar"].append(ui.sidebar);
    else document.querySelector(".layout").prepend(ui.sidebar);
  }
  mobileQuery.addEventListener("change", placeSidebar);

  ui["toggle-topics"].addEventListener("click", () => setMobileTopics(!ui.sidebar.classList.contains("is-open")));
  ui.topics.addEventListener("click", event => {
    const target = event.target.closest("button[data-topic]");
    if (!target) return;
    if (target.dataset.topic !== state.topic) changeFilters(target.dataset.topic, "all", state.order);
    if (mobileQuery.matches) {
      setMobileTopics(false);
      if (state.question) focusInView(ui.prompt, ui.question);
      else focusInView(ui.study);
    }
  });
  ui.mode.addEventListener("change", () => changeFilters(state.topic, ui.mode.value, state.order));
  ui.order.addEventListener("change", () => changeFilters(state.topic, state.mode, ui.order.value));
  ui.format.addEventListener("change", () => changeFilters(state.topic, state.mode, state.order, ui.format.value));
  ui["empty-add-question"].addEventListener("click", () => ui["show-question-editor"].click());
  ui["clear-filter"].addEventListener("click", () => {
    const format = state.mode === "all" ? "all" : state.format;
    changeFilters(state.topic, "all", state.order, format);
    if (state.question) focusInView(ui.prompt, ui.question);
  });

  ui.flag.addEventListener("click", toggleFlag);
  ui.choices.addEventListener("change", event => {
    drafts.set(state.question, Number(event.target.value));
    ui.submit.disabled = false;
  });
  ui["answer-form"].addEventListener("submit", submitAnswer);
  ui.retry.addEventListener("click", retryQuestion);
  ui.previous.addEventListener("click", () => goTo(questionIndex - 1));
  ui.next.addEventListener("click", () => goTo(questionIndex + 1));
  ui.navigator.addEventListener("click", event => {
    const button = event.target.closest("button[data-index]");
    if (button) goTo(Number(button.dataset.index));
  });

  ui["jump-form"].noValidate = true;
  ui["jump-form"].addEventListener("submit", event => {
    event.preventDefault();
    const number = Number(ui["jump-number"].value);
    if (!Number.isInteger(number) || number < 1 || number > visible.length) {
      ui["jump-error"].textContent = "Enter a number from 1 to " + visible.length + ".";
      ui["jump-number"].focus();
      return;
    }
    goTo(number - 1);
  });
  ui["jump-number"].addEventListener("input", () => { ui["jump-error"].textContent = ""; });

  function downloadJson(snapshot, filename) {
    const url = URL.createObjectURL(new Blob([JSON.stringify(snapshot, null, 2)], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 500);
  }

  function downloadProgress() {
    downloadJson({ format: "pharma-midterm-progress", version: 1, ...progressSnapshot() },
      "pharma-midterm-progress.json");
  }

  async function importProgress(event) {
    const input = event.target;
    const file = input.files[0];
    if (!file) return;
    const status = ui["progress-file-status"];
    try {
      const snapshot = JSON.parse(await file.text());
      if (snapshot?.format !== "pharma-midterm-progress" || snapshot.version !== 1
        || !snapshot.responses || typeof snapshot.responses !== "object" || Array.isArray(snapshot.responses)
        || !Array.isArray(snapshot.flagged)) {
        throw new Error("Choose a progress file exported by this quiz.");
      }

      let added = 0;
      for (const [id, choice] of Object.entries(snapshot.responses)) {
        if (!state.responses.has(id) && validResponse(id, choice, snapshot.answerRevisions)) {
          state.responses.set(id, choice);
          drafts.delete(id);
          added += 1;
        }
      }
      let flags = 0;
      for (const id of snapshot.flagged) {
        if (questionById.has(id) && !state.flagged.has(id)) {
          state.flagged.add(id);
          flags += 1;
        }
      }
      retrying = null;
      render();
      const answerLabel = added === 1 ? " answer" : " answers";
      const flagLabel = flags === 1 ? " flag" : " flags";
      status.textContent = "Imported " + added + answerLabel + " and " + flags + flagLabel + ".";
    } catch (error) {
      status.textContent = error instanceof SyntaxError ? "This file is not valid JSON." : error.message;
    } finally {
      input.value = "";
    }
  }

  ui["show-sources"].addEventListener("click", () => ui["source-dialog"].showModal());
  ui["show-progress"].addEventListener("click", () => {
    ui["progress-file-status"].textContent = "";
    ui["progress-dialog"].showModal();
  });
  ui["export-progress"].addEventListener("click", downloadProgress);
  ui["import-progress"].addEventListener("change", importProgress);
  ui["show-reset"].addEventListener("click", () => {
    ui["reset-dialog"].returnValue = "";
    ui["reset-dialog"].showModal();
  });
  ui["reset-dialog"].addEventListener("close", () => {
    if (ui["reset-dialog"].returnValue !== "reset") return;
    state.responses.clear();
    state.flagged.clear();
    drafts.clear();
    Object.assign(state, defaults);
    retrying = null;
    render();
    restoreTopicVisibility();
    focusInView(ui.prompt, ui.question);
    ui.notice.textContent = "Practice progress reset.";
  });

  function applyBank(next) {
    const priorQuestions = questionById;
    const expanded = new Set(Array.from(ui.topics.querySelectorAll("details[open] summary"), item => item.textContent));
    data = next;
    ({ questions, chapters, cases, sources, guides, mixedIds, practiceIds } = next);
    questionById = new Map(questions.map(question => [question.id, question]));
    chapterById = new Map(chapters.map(chapter => [chapter.id, chapter]));
    mixedQuestions = mixedIds.map(id => questionById.get(id));
    practiceQuestions = practiceIds.map(id => questionById.get(id));

    const revised = id => !questionById.has(id)
      || priorQuestions.get(id)?.answerRevision !== questionById.get(id).answerRevision;
    for (const id of state.responses.keys()) if (revised(id)) state.responses.delete(id);
    for (const id of drafts.keys()) if (revised(id)) drafts.delete(id);
    for (const id of state.flagged) if (!questionById.has(id)) state.flagged.delete(id);
    if (retrying && revised(retrying)) retrying = null;

    buildTopics(expanded);
    updateExtendedCount();
    if (!chapterById.has(state.topic) && state.topic !== practiceTopic) state.topic = "all";
    restoreTopicVisibility();
    render();
  }

  function practiceSaved(id) {
    const question = questionById.get(id);
    if (!question) return;
    state.question = id;
    changeFilters(question.topic, "all", state.order, "all");
    restoreTopicVisibility();
    focusInView(ui.prompt, ui.question);
  }

  function updateExtendedCount() {
    const count = questions.filter(question => question.extended).length;
    ui.format.querySelector('[value="extended"]').textContent = "Extended cases (" + count + ")";
    const shortCount = questions.filter(question => question.type === "s").length;
    ui.format.querySelector('[value="short"]').textContent = "Short questions (" + shortCount + ")";
  }

  const currentTopic = () => chapterById.has(state.topic) ? state.topic : visible[questionIndex]?.topic;
  setupQuestionEditor({
    getBank: () => data,
    getCurrent: () => visible[questionIndex],
    getTopic: currentTopic,
    onSaved: applyBank,
    onPractice: practiceSaved,
    downloadJson,
  });

  setupChapterOrganizer({
    getBank: () => data,
    getTopic: currentTopic,
    onSaved: (next, newId) => {
      applyBank(next);
      if (newId) {
        changeFilters(newId, "all", state.order, "all");
        restoreTopicVisibility();
        if (mobileQuery.matches) setMobileTopics(false);
        focusInView(ui.study);
      }
      ui.notice.textContent = "Chapter arrangement saved.";
    },
  });

  placeSidebar();
  buildTopics();
  buildSources();
  updateExtendedCount();
  restoreTopicVisibility();
  render();
}

loadQuiz();
