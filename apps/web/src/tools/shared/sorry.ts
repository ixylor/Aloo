import potato from "../../components/potato.svg?url";

// Loaded with the first error, so pages without one carry none of this.
const sheet = new CSSStyleSheet();
sheet.replaceSync(`@layer tool {
  .sorry { display: flex; align-items: center; gap: 12px; margin-block-start: 10px; font-size: .9375rem }
  .sorry::after { content: "This one is a hot potato." }
  .sorry img { flex: none; inline-size: 104px; block-size: auto }
}`);
document.adoptedStyleSheets.push(sheet);

// Only for a file or a run that failed. Not for a field to correct, a password, or a size that could not be met.
const failed = /could ?n[o']t|cannot|can['’]t|damaged|incomplete|went wrong|unexpectedly/i;
const toFix = /password|unlock|\bfit\b|this small|large|limit|\benter\b/i;

/** Puts one potato at the end of the first red box that tells of a real failure, after its reason and its button. */
export function sorry(panel: HTMLElement) {
  const box = [...panel.querySelectorAll<HTMLElement>('.result[data-state="error"]:not(ul)')].find((each) =>
    !each.closest("[hidden]") && failed.test(each.textContent!) && !toFix.test(each.textContent!));
  const old = panel.querySelector(".sorry");
  if (box && old?.parentElement === box) return;
  old?.remove();
  if (!box) return;
  const picture = document.createElement("img");
  picture.src = potato + "#sorry";
  picture.alt = "";
  picture.width = 356;
  picture.height = 306;
  const place = document.createElement("span");
  place.className = "sorry";
  // The reason has been read out already; the joke is not read as well.
  place.setAttribute("aria-hidden", "true");
  place.append(picture);
  box.append(place);
}
