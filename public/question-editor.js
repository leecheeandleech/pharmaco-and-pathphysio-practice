const letters = "ABCDE";
const importLimit = 2 * 1024 * 1024;

export function setupQuestionEditor({ getBank, getCurrent, getTopic, onSaved, onPractice, downloadJson }) {
  const byId = id => document.getElementById(id);
  const dialog = byId("question-editor");
  const form = byId("editor-form");
  const importForm = byId("question-import-form");
  const fileControl = byId("question-import-file");
  const status = byId("editor-status");
  const practice = byId("editor-practice-saved");
  const topic = byId("editor-topic");
  const choices = Array.from(letters, letter => byId("editor-choice-" + letter.toLowerCase()));
  const tabs = Array.from(dialog.querySelectorAll("[data-editor-mode]"));
  const controls = [
    byId("editor-close"), byId("editor-save"), byId("question-import-submit"), practice, ...tabs,
  ];
  let editing = null;
  let savedId = null;
  let busy = false;

  function fillChapters() {
    const codes = byId("editor-codes");
    topic.replaceChildren();
    codes.replaceChildren();
    const groups = new Map();
    for (const chapter of getBank().chapters) {
      if (!groups.has(chapter.group)) {
        const optionGroup = document.createElement("optgroup");
        optionGroup.label = chapter.group;
        topic.append(optionGroup);
        groups.set(chapter.group, optionGroup);
      }
      groups.get(chapter.group).append(new Option(chapter.label + " (" + chapter.id + ")", chapter.id));
      const code = document.createElement("dt");
      const name = document.createElement("dd");
      code.textContent = chapter.id;
      name.textContent = chapter.label;
      codes.append(code, name);
    }
  }
  for (const [key, [label]] of Object.entries(getBank().sources)) {
    byId("editor-ref").add(new Option(label, key));
  }

  function showStatus(message, state = "") {
    status.hidden = !message;
    status.textContent = message;
    status.dataset.state = state;
  }

  function clearResult() {
    savedId = null;
    practice.hidden = true;
    showStatus("");
  }

  function fillForm(question, fallbackTopic = "") {
    form.reset();
    const shared = question && getBank().cases[question.type];
    topic.value = question?.topic ?? (fallbackTopic || getTopic() || getBank().chapters[0].id);
    topic.disabled = Boolean(shared);
    byId("editor-id").textContent = question?.id ?? "";
    byId("editor-id").hidden = !question;
    byId("editor-shared").hidden = !shared;
    byId("editor-shared").open = false;
    byId("editor-shared-title").textContent = shared ? "Shared case · " + shared.title : "Shared case";
    byId("editor-shared-hint").textContent = shared ? "Applies to all " + question.caseSize + " parts of this case." : "";
    byId("editor-shared-context").value = shared?.context ?? "";
    byId("editor-context-label").textContent = shared ? "Context for this part" : "Clinical context";
    byId("editor-context").value = question?.context ?? "";
    byId("editor-prompt").value = question?.prompt ?? "";
    byId("editor-subject").value = question?.subject ?? "";
    for (const [index, field] of choices.entries()) field.value = question?.choices[index] ?? "";
    byId("editor-answer").value = question ? letters[question.answer] : "";
    byId("editor-why").value = question?.why ?? "";
    byId("editor-zh").value = question?.zh ?? "";
    byId("editor-ref").value = question?.ref ?? "";
    byId("editor-optional").open = Boolean(question?.zh || question?.ref);
  }

  function changeMode(mode) {
    clearResult();
    form.hidden = mode === "import";
    importForm.hidden = mode !== "import";
    byId("editor-tabs").hidden = mode === "edit";
    byId("question-editor-title").textContent = mode === "edit" ? "Edit question" : "Question bank";
    for (const tab of tabs) tab.setAttribute("aria-pressed", String(tab.dataset.editorMode === mode));
  }

  function open(question) {
    editing = question;
    fillChapters();
    fillForm(question);
    importForm.reset();
    changeMode(question ? "edit" : "add");
    dialog.showModal();
  }

  function setBusy(value) {
    busy = value;
    for (const control of controls) control.disabled = value;
    form.inert = value;
    importForm.inert = value;
  }

  function reportSaved(result, message) {
    onSaved(result.bank);
    savedId = result.ids[0];
    practice.textContent = result.ids.length > 1 ? "Practice first imported question" : "Practice question";
    practice.hidden = false;
    showStatus(message, "success");
    status.scrollIntoView({ block: "nearest" });
  }

  async function send(url, method, body) {
    const response = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body });
    const result = await response.json().catch(() => null);
    if (!response.ok || !result?.bank) {
      throw new Error(result?.error ?? "The local app could not save these changes.");
    }
    return result;
  }

  byId("show-question-editor").addEventListener("click", () => open(null));
  byId("edit-question").addEventListener("click", () => {
    const question = getCurrent();
    if (question) open(question);
  });
  for (const tab of tabs) tab.addEventListener("click", () => changeMode(tab.dataset.editorMode));
  dialog.addEventListener("cancel", event => { if (busy) event.preventDefault(); });
  practice.addEventListener("click", () => {
    dialog.close();
    if (savedId) onPractice(savedId);
  });

  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (busy) return;
    clearResult();

    const question = {
      topic: topic.value,
      subject: byId("editor-subject").value,
      context: byId("editor-context").value,
      prompt: byId("editor-prompt").value,
      choices: choices.map(field => field.value),
      answer: byId("editor-answer").value,
      why: byId("editor-why").value,
      zh: byId("editor-zh").value,
      ref: byId("editor-ref").value,
    };
    const url = editing ? "/api/questions/" + editing.id : "/api/questions";
    const body = editing ? { version: editing.editVersion, question } : question;
    if (editing && getBank().cases[editing.type]) body.caseContext = byId("editor-shared-context").value;

    setBusy(true);
    showStatus("Saving question…");
    try {
      const result = await send(url, editing ? "PUT" : "POST", JSON.stringify(body));
      if (editing) {
        editing = result.bank.questions.find(item => item.id === editing.id);
      } else {
        fillForm(null, question.topic);
      }
      const message = editing ? "Question saved." : "Question added.";
      reportSaved(result, result.answerReset ? message + " Ready for a new attempt." : message);
    } catch (error) {
      showStatus(error.message, "error");
      status.scrollIntoView({ block: "nearest" });
    } finally {
      setBusy(false);
    }
  });

  importForm.addEventListener("submit", async event => {
    event.preventDefault();
    if (busy) return;
    const file = fileControl.files[0];
    if (!file) return;
    clearResult();
    if (file.size > importLimit) {
      showStatus("Choose a question file up to 2 MiB.", "error");
      return;
    }

    setBusy(true);
    showStatus("Importing questions…");
    try {
      const result = await send("/api/questions", "POST", await file.text());
      importForm.reset();
      const count = result.ids.length;
      reportSaved(result, "Imported " + count + (count === 1 ? " question." : " questions."));
    } catch (error) {
      showStatus(error.message, "error");
      status.scrollIntoView({ block: "nearest" });
    } finally {
      setBusy(false);
    }
  });

  byId("editor-download-template").addEventListener("click", () => {
    downloadJson([
      {
        topic: getTopic() || getBank().chapters[0].id,
        prompt: "Which receptor does losartan directly block?",
        choices: ["Aldosterone receptor", "Angiotensin II type 1 receptor", "Endothelin A receptor", "Vasopressin V₂ receptor", "β₁-adrenergic receptor"],
        answer: "B",
        why: "Losartan antagonizes the angiotensin II type 1 receptor, reducing angiotensin II-mediated vasoconstriction and aldosterone release.",
      },
    ], "question-import-template.json");
  });
}
