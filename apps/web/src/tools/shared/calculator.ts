class EmptyInput extends Error {}

export function readNumber(input: HTMLInputElement, hint?: string): number {
  const raw = input.value.trim();
  if (!raw && hint) throw new EmptyInput(hint);
  if (!raw) return 0;
  const numeric = raw.replaceAll(",", "");
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(numeric)
    || (raw.includes(",") && !/^[+-]?\d{1,3}(?:(?:,\d{2})*,\d{3}|(?:,\d{3})+)(?:\.\d*)?$/.test(raw))
    || !Number.isFinite(Number(numeric))) {
    throw new Error("Enter a number, such as 1,25,000 or 250.50.");
  }
  return Number(numeric);
}

export function element<K extends keyof HTMLElementTagNameMap>(tag: K, ...content: (Node | string)[]) {
  const node = document.createElement(tag);
  node.append(...content);
  return node;
}

export function resultRows(rows: ReadonlyArray<readonly [string, Node | string]>) {
  return element("dl", ...rows.map(([label, value]) => element("div", element("dt", label), element("dd", value))));
}

export function calculator(id: string) {
  const form = document.querySelector<HTMLFormElement>(`#${id}`)!;
  const find = <T extends Element>(selector: string) => form.querySelector<T>(selector)!;
  const input = (id: string) => find<HTMLInputElement>(`#${id}`);
  const select = (id: string) => find<HTMLSelectElement>(`#${id}`);
  const answer = find<HTMLElement>("[data-answer]");
  const result = find<HTMLElement>(".result");
  form.addEventListener("submit", (event) => event.preventDefault());

  return {
    form, find, input, select,
    live(render: () => (Node | string)[]) {
      const update = () => {
        const feedback = form.querySelector("[data-copy-feedback]");
        if (feedback) feedback.textContent = "";
        try {
          answer.replaceChildren(...render());
          result.dataset.state = "done";
        } catch (error) {
          answer.textContent = error instanceof Error ? error.message : "Check the numbers and try again.";
          if (error instanceof EmptyInput) delete result.dataset.state;
          else result.dataset.state = "error";
        }
      };
      form.addEventListener("input", update);
      update();
      return update;
    },
  };
}

export async function copyResult(text: string, feedback: HTMLElement) {
  try {
    await navigator.clipboard.writeText(text);
    feedback.textContent = "Copied.";
  } catch {
    feedback.textContent = "Select the words and copy them by hand.";
  }
}
