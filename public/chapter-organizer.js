const codePattern = /^[a-z][a-z0-9-]{0,63}$/;
const reservedCodes = new Set(["all", "mixed-practice"]);

export function setupChapterOrganizer({ getBank, getTopic, onSaved }) {
  const byId = id => document.getElementById(id);
  const dialog = byId("chapter-organizer");
  const list = byId("chapter-order");
  const fields = byId("chapter-fields");
  const label = byId("chapter-name");
  const code = byId("chapter-code");
  const group = byId("chapter-group");
  const status = byId("chapter-status");
  const save = byId("save-chapters");
  const add = byId("add-chapter");
  const discard = byId("discard-chapter-draft");
  const close = byId("close-chapters");
  let groups = [];
  let selected;
  let version;
  let dirty = false;
  let busy = false;

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function showStatus(message) {
    status.textContent = message;
    status.hidden = !message;
  }

  function markDirty() {
    dirty = true;
    save.disabled = false;
    showStatus("");
  }

  function getGroup(chapter) {
    return groups.find(item => item.chapters.includes(chapter));
  }

  function syncFields() {
    label.value = selected.label;
    code.value = selected.id;
    code.readOnly = !selected.isNew;
    discard.hidden = !selected.isNew;
    group.value = getGroup(selected).name;
    byId("chapter-group-names").replaceChildren(...groups.map(item => new Option(item.name, item.name)));
  }

  function select(chapter) {
    selected = chapter;
    syncFields();
    for (const button of list.querySelectorAll("[data-chapter-id]")) {
      button.setAttribute("aria-pressed", String(chapter === button.chapterEntry));
    }
  }

  function suggestCode(chapter) {
    let stem = chapter.label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
    if (!stem || !/^[a-z]/.test(stem)) stem = stem ? "chapter-" + stem : "chapter";
    stem = stem.slice(0, 55).replace(/-+$/, "");
    const existing = new Set(groups.flatMap(item => item.chapters.filter(entry => entry !== chapter).map(entry => entry.id)));
    let id = stem;
    for (let suffix = 2; existing.has(id) || reservedCodes.has(id); suffix += 1) id = stem + "-" + suffix;
    return id;
  }

  function renderOrder(focus) {
    const buttons = new Map();

    function movement(entries, entry, name, fallback) {
      const controls = element("div", "chapter-moves");
      const index = entries.indexOf(entry);
      const arrows = [-1, 1].map(offset => {
        const direction = offset < 0 ? "up" : "down";
        const button = element("button", "button chapter-arrow", offset < 0 ? "↑" : "↓");
        button.type = "button";
        button.setAttribute("aria-label", "Move " + name + " " + direction);
        button.title = button.getAttribute("aria-label");
        button.disabled = !entries[index + offset];
        button.addEventListener("click", () => {
          [entries[index], entries[index + offset]] = [entries[index + offset], entries[index]];
          markDirty();
          renderOrder({ entry, offset });
        });
        return button;
      });
      controls.append(...arrows);
      buttons.set(entry, { arrows, fallback });
      return controls;
    }

    const sections = groups.map(item => {
      const section = element("section", "chapter-group");
      section.dataset.chapterGroup = item.name;
      const heading = element("h3", "", item.name);
      heading.tabIndex = -1;
      const groupHeader = element("div", "chapter-group-header");
      groupHeader.append(heading, movement(groups, item, item.name + " group", heading));
      section.append(groupHeader);

      const rows = element("ol", "chapter-rows");
      for (const chapter of item.chapters) {
        const row = element("li", "chapter-row");
        const name = chapter.label.trim() || "New chapter";
        const selectButton = element("button", "chapter-select");
        selectButton.type = "button";
        selectButton.chapterEntry = chapter;
        selectButton.dataset.chapterId = chapter.id;
        selectButton.setAttribute("aria-pressed", String(chapter === selected));
        const count = chapter.count + (chapter.count === 1 ? " question" : " questions");
        selectButton.append(element("span", "", name), element("small", "", chapter.id + " · " + count));
        selectButton.addEventListener("click", () => select(chapter));
        row.append(selectButton, movement(item.chapters, chapter, name, selectButton));
        rows.append(row);
      }
      section.append(rows);
      return section;
    });
    list.replaceChildren(...sections);

    if (focus) {
      const { arrows, fallback } = buttons.get(focus.entry);
      const requested = arrows[focus.offset < 0 ? 0 : 1];
      (requested.disabled ? fallback : requested).focus();
    }
  }

  function open() {
    const bank = getBank();
    const byGroup = new Map();
    for (const chapter of bank.chapters) {
      if (!byGroup.has(chapter.group)) byGroup.set(chapter.group, { name: chapter.group, chapters: [] });
      byGroup.get(chapter.group).chapters.push({
        id: chapter.id, label: chapter.label, count: chapter.count, isNew: false,
      });
    }
    version = bank.chapterVersion;
    groups = Array.from(byGroup.values());
    selected = groups.flatMap(item => item.chapters).find(chapter => chapter.id === getTopic()) ?? groups[0].chapters[0];
    dirty = false;
    save.disabled = true;
    showStatus("");
    syncFields();
    renderOrder();
    dialog.showModal();
  }

  function applyGroup() {
    const name = group.value.trim();
    const previous = getGroup(selected);
    if (!name || name === previous.name) return;
    let next = groups.find(item => item.name.toLowerCase() === name.toLowerCase());
    if (!next) {
      next = { name, chapters: [] };
      groups.push(next);
    }
    if (next !== previous) {
      previous.chapters.splice(previous.chapters.indexOf(selected), 1);
      next.chapters.push(selected);
      if (previous.chapters.length === 0) groups.splice(groups.indexOf(previous), 1);
      markDirty();
      renderOrder();
    }
    syncFields();
  }

  byId("show-chapter-organizer").addEventListener("click", open);
  dialog.addEventListener("cancel", event => { if (busy) event.preventDefault(); });
  fields.addEventListener("submit", event => { event.preventDefault(); save.click(); });

  add.addEventListener("click", () => {
    const item = getGroup(selected);
    const chapter = { id: "", label: "", count: 0, isNew: true, manualCode: false };
    chapter.id = suggestCode(chapter);
    item.chapters.splice(item.chapters.indexOf(selected) + 1, 0, chapter);
    selected = chapter;
    markDirty();
    syncFields();
    renderOrder();
    label.focus();
  });

  discard.addEventListener("click", () => {
    if (!selected.isNew) return;
    const item = getGroup(selected);
    const index = item.chapters.indexOf(selected);
    item.chapters.splice(index, 1);
    if (item.chapters.length === 0) groups.splice(groups.indexOf(item), 1);
    selected = item.chapters[index] ?? item.chapters[index - 1] ?? groups[0].chapters[0];
    markDirty();
    syncFields();
    renderOrder();
    label.focus();
  });

  label.addEventListener("input", () => {
    selected.label = label.value;
    if (selected.isNew && !selected.manualCode) {
      selected.id = suggestCode(selected);
      code.value = selected.id;
    }
    markDirty();
    renderOrder();
  });
  code.addEventListener("input", () => {
    if (!selected.isNew) return;
    selected.id = code.value.trim();
    selected.manualCode = true;
    markDirty();
    renderOrder();
  });
  group.addEventListener("change", applyGroup);

  save.addEventListener("click", async () => {
    if (!dirty || busy) return;
    if (!fields.reportValidity()) return;
    if (!group.value.trim()) {
      showStatus("Enter a name for the topic group.");
      group.focus();
      return;
    }
    applyGroup();
    const chapters = groups.flatMap(item => item.chapters.map(chapter => ({
      id: chapter.id, label: chapter.label.trim(), group: item.name,
    })));
    const invalid = chapters.find(item => !item.label || !codePattern.test(item.id) || reservedCodes.has(item.id));
    if (invalid) {
      showStatus("Give every chapter a name and a code using lowercase letters, digits, or hyphens. Start each code with a letter.");
      return;
    }
    if (new Set(chapters.map(item => item.id)).size !== chapters.length) {
      showStatus("Use a different code for each chapter.");
      return;
    }

    const chapterToOpen = selected.isNew ? selected.id : null;
    busy = true;
    list.inert = true;
    fields.inert = true;
    save.disabled = true;
    close.disabled = true;
    add.disabled = true;
    showStatus("Saving chapter changes…");
    try {
      const response = await fetch("/api/chapters", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ version, chapters }),
      });
      const result = await response.json().catch(() => null);
      if (!response.ok || !result?.bank) throw new Error(result?.error ?? "Unable to save the chapter arrangement.");
      dirty = false;
      close.disabled = false;
      dialog.close();
      onSaved(result.bank, chapterToOpen);
    } catch (error) {
      showStatus(error.message);
    } finally {
      busy = false;
      list.inert = false;
      fields.inert = false;
      save.disabled = !dirty;
      close.disabled = false;
      add.disabled = false;
    }
  });
}
