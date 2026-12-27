export function photoSlotPrompt(element: HTMLElement, hasPhoto: boolean) {
  element.querySelector("[data-prompt]")!.textContent = hasPhoto ? "Choose a different photo" : "Choose a photo, or drop it here";
}

export function listenForPhotoSlot(element: HTMLElement, choose: (file: File) => void, dropFile = choose) {
  const picker = element.querySelector("input")!;
  const drop = element.querySelector<HTMLElement>(".drop")!;
  picker.addEventListener("change", () => {
    if (picker.files?.[0]) choose(picker.files[0]);
    picker.value = "";
  });
  drop.addEventListener("dragover", (event) => {
    if (!event.dataTransfer?.types.includes("Files")) return;
    event.preventDefault();
    drop.dataset.drag = "";
  });
  drop.addEventListener("dragleave", () => { delete drop.dataset.drag; });
  drop.addEventListener("drop", (event) => {
    delete drop.dataset.drag;
    const file = event.dataTransfer?.files[0];
    if (!file) return;
    event.preventDefault();
    dropFile(file);
  });
}
