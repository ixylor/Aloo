import { biodataPage, resumePage, type PaperLanguage } from "../../lib/paper-forms";

type Fields = Record<string, string>;
type Control = HTMLInputElement | HTMLTextAreaElement;
type Draft = { version: 1; language: PaperLanguage; design: string; fields: Fields; rows: Record<string, Fields[]> };

function node<K extends keyof HTMLElementTagNameMap>(tag: K, text = "", className = "") {
  const element = document.createElement(tag);
  if (className) element.className = className;
  element.textContent = text;
  return element;
}

function matchingFields(value: unknown, controls: Control[]): value is Fields {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  return Object.keys(value).length === controls.length
    && controls.every(({ name }) => Object.hasOwn(value, name) && typeof (value as Fields)[name] === "string");
}

function readFields(controls: Control[]): Fields {
  return Object.fromEntries(controls.map(({ name, value }) => [name, value]));
}

function writeFields(controls: Control[], fields: Fields = {}) {
  for (const control of controls) control.value = fields[control.name] ?? "";
}

function fieldControls(root: ParentNode) {
  return Array.from(root.querySelectorAll<Control>("input[name], textarea[name]"));
}

function renderResume(page: ReturnType<typeof resumePage>, photo?: HTMLImageElement) {
  const heading = node("div", "", "paper-heading");
  const info = node("div", "", "resume-info");
  const contact = node("div", "", "resume-contact");
  for (const line of page.contact) contact.append(node("p", line));
  if (page.name) info.append(node("h3", page.name));
  if (contact.childElementCount) info.append(contact);
  if (info.childElementCount) heading.append(info);
  if (photo) heading.append(photo);

  const sections = page.sections.map(({ title, text, list, items }) => {
    const section = node("section", "", "paper-section");
    section.append(node("h4", title));
    if (text) section.append(node("p", text, "paper-text"));
    if (list) section.append(node("p", list.join(" · "), "paper-text"));
    for (const item of items ?? []) {
      const entry = node("div", "", "paper-entry");
      const details = node("div");
      if (item.title) details.append(node("h5", item.title));
      if (item.place) details.append(node("p", item.place));
      if (item.points.length === 1) details.append(node("p", item.points[0]));
      else if (item.points.length) {
        const points = node("ul", "", "paper-points");
        points.append(...item.points.map((point) => node("li", point)));
        details.append(points);
      }
      if (item.when) entry.append(node("p", item.when, "paper-when"));
      if (details.childElementCount) entry.append(details);
      section.append(entry);
    }
    return section;
  });
  return [heading, ...sections];
}

function renderBiodata(page: ReturnType<typeof biodataPage>, language: PaperLanguage, photo?: HTMLImageElement) {
  const heading = node("div", "", "paper-heading");
  const info = node("div");
  if (page.line) info.append(node("p", page.line));
  info.append(node("h3", language === "hi" ? "विवाह बायोडाटा" : "Marriage biodata"));
  heading.append(info);
  if (photo) heading.append(photo);

  const groups = page.groups.map(({ title, rows }) => {
    const section = node("section", "", "paper-section");
    const list = node("dl");
    for (const [label, value] of rows) {
      const row = node("div", "", "paper-detail paper-entry");
      row.append(node("dt", label), node("dd", value));
      list.append(row);
    }
    section.append(node("h4", title), list);
    return section;
  });
  return [heading, ...groups];
}

function setup(form: HTMLElement, paper: HTMLElement) {
  const isResume = form.dataset.paperForm === "resume";
  const storageKey = isResume ? "alloo:resume-maker" : "alloo:marriage-biodata";
  const content = paper.querySelector<HTMLElement>("[data-paper-content]")!;
  const fields = fieldControls(form.querySelector("[data-paper-fields]")!)
    .filter((control) => !control.closest("[data-paper-rows]"));
  const design = form.querySelector<HTMLSelectElement>("[name=design]")!;
  const radios = Array.from(form.querySelectorAll<HTMLInputElement>("[name=language]"));
  const keep = form.querySelector<HTMLInputElement>("[data-keep-draft]")!;
  const draftStatus = form.querySelector<HTMLElement>("[data-draft-status]")!;
  const photoInput = form.querySelector<HTMLInputElement>("[data-paper-photo]")!;
  const photoStatus = form.querySelector<HTMLElement>("[data-photo-status]")!;
  const removePhoto = form.querySelector<HTMLButtonElement>("[data-remove-photo]")!;
  const print = form.querySelector<HTMLButtonElement>("[data-print-paper]")!;
  let photoUrl: string | undefined;
  let photo: HTMLImageElement | undefined;
  let photoReady: Promise<void> | undefined;

  const pageRule = new CSSStyleSheet();
  pageRule.replaceSync("@page { size: A4; margin: 0; }");
  document.adoptedStyleSheets.push(pageRule);

  const rowGroups = Array.from(form.querySelectorAll<HTMLElement>("[data-paper-rows]"), (group) => {
    const key = group.dataset.paperRows!;
    const list = group.querySelector<HTMLElement>("[data-row-list]")!;
    const template = group.querySelector("template")!;
    const add = group.querySelector<HTMLButtonElement>("[data-add-row]")!;
    const limit = key === "extra" ? 10 : Infinity;

    function updateAdd() {
      add.disabled = list.childElementCount >= limit;
    }

    function append(values?: Fields) {
      const row = template.content.firstElementChild!.cloneNode(true) as HTMLElement;
      writeFields(fieldControls(row), values);
      row.querySelector("button")!.addEventListener("click", () => {
        const neighbour = row.nextElementSibling ?? row.previousElementSibling;
        row.remove();
        updateAdd();
        (neighbour?.querySelector("input") ?? add).focus();
        update();
      });
      list.append(row);
      updateAdd();
      return row;
    }

    add.addEventListener("click", () => {
      if (list.childElementCount >= limit) return;
      append().querySelector("input")!.focus();
      update();
    });

    return {
      key, limit, controls: fieldControls(template.content),
      read: () => Array.from(list.children, (row) => readFields(fieldControls(row))),
      write(rows: Fields[]) {
        list.replaceChildren();
        for (const values of rows) append(values);
        updateAdd();
      },
    };
  });

  function read(): Draft {
    return {
      version: 1,
      language: radios.find((radio) => radio.checked)?.value === "hi" ? "hi" : "en",
      design: design.value,
      fields: readFields(fields),
      rows: Object.fromEntries(rowGroups.map((group) => [group.key, group.read()])),
    };
  }

  function write(draft?: Draft) {
    writeFields(fields, draft?.fields);
    for (const radio of radios) radio.checked = radio.value === (draft?.language ?? "en");
    design.value = draft?.design ?? "simple";
    for (const group of rowGroups) group.write(draft?.rows[group.key] ?? (group.key === "education" ? [{}] : []));
  }

  function restore(): Draft | undefined {
    try {
      const raw = localStorage.getItem(storageKey);
      if (!raw) return;
      const draft = JSON.parse(raw);
      if (draft?.version !== 1 || !radios.some(({ value }) => value === draft.language)
        || !Array.from(design.options).some(({ value }) => value === draft.design)
        || !matchingFields(draft.fields, fields)
        || !draft.rows || typeof draft.rows !== "object" || Array.isArray(draft.rows)
        || Object.keys(draft.rows).length !== rowGroups.length) return;
      for (const group of rowGroups) {
        const rows: unknown = draft.rows[group.key];
        if (!Array.isArray(rows) || rows.length > group.limit
          || !rows.every((row) => matchingFields(row, group.controls))) return;
      }
      return draft;
    } catch {
      return;
    }
  }

  function save(draft?: Draft) {
    try {
      if (draft) localStorage.setItem(storageKey, JSON.stringify(draft));
      else localStorage.removeItem(storageKey);
      draftStatus.textContent = "";
    } catch {
      draftStatus.textContent = draft
        ? "Could not save the draft on this device."
        : "Could not remove the draft from this device.";
    }
  }

  function render(draft: Draft) {
    const { fields, rows, language, design } = draft;
    paper.lang = language;
    paper.dataset.design = design;
    print.disabled = !fields.name.trim();
    if (photo) photo.alt = language === "hi" ? "फ़ोटो" : "Photo";
    const nodes = isResume
      ? renderResume(resumePage({ ...fields, work: rows.work, education: rows.education }, language), photo)
      : renderBiodata(biodataPage(fields, language, rows.extra.map(({ label, value }) => [label, value])), language, photo);
    content.replaceChildren(...nodes);
  }

  function update() {
    const draft = read();
    render(draft);
    if (keep.checked) save(draft);
  }

  function clearPhoto() {
    if (photoUrl) URL.revokeObjectURL(photoUrl);
    photoUrl = undefined;
    photo = undefined;
    photoReady = undefined;
    photoInput.value = "";
    removePhoto.hidden = true;
    photoStatus.textContent = "";
  }

  photoInput.addEventListener("change", () => {
    const file = photoInput.files?.[0];
    if (photoUrl) URL.revokeObjectURL(photoUrl);
    photoUrl = file ? URL.createObjectURL(file) : undefined;
    photo = undefined;
    photoReady = undefined;
    photoStatus.textContent = "";
    removePhoto.hidden = !file;
    render(read());
    if (!photoUrl) return;

    const url = photoUrl;
    const image = node("img", "", "paper-photo");
    image.src = url;
    photoReady = image.decode().then(() => {
      if (url !== photoUrl) return;
      photo = image;
      render(read());
    }, () => {
      if (url !== photoUrl) return;
      clearPhoto();
      photoStatus.textContent = "Could not open this photo. Try a JPG, PNG or WebP.";
    });
  });

  removePhoto.addEventListener("click", () => {
    clearPhoto();
    render(read());
    photoInput.focus();
  });
  form.addEventListener("input", (event) => {
    if (event.target !== keep && event.target !== photoInput) update();
  });
  keep.addEventListener("change", () => save(keep.checked ? read() : undefined));
  form.querySelector("[data-start-again]")!.addEventListener("click", () => {
    if (!window.confirm("Start again and clear this draft?")) return;
    keep.checked = false;
    save();
    clearPhoto();
    write();
    render(read());
    fields[0].focus();
  });
  print.addEventListener("click", async () => {
    while (photoReady) {
      const pending = photoReady;
      await pending;
      if (photoReady === pending) break;
    }
    if (!print.disabled) window.print();
  });

  const draft = restore();
  keep.checked = Boolean(draft);
  write(draft);
  render(read());
}

const form = document.querySelector<HTMLElement>("[data-paper-form]");
const paper = document.querySelector<HTMLElement>("[data-paper]");
if (form && paper) setup(form, paper);
