import { pickRandom, randomNumber, splitTeams } from "../../lib/small-tools";

const $ = <T extends HTMLElement>(id: string) => document.querySelector<T>(`#${id}`)!;
const form = $<HTMLFormElement>("picker");
const entries = $<HTMLTextAreaElement>("entries");
const button = $<HTMLButtonElement>("pick");
const picks = $("picks");
const result = picks.parentElement!;
const mode = () => form.querySelector<HTMLInputElement>('input[name="mode"]:checked')!.value;
const number = (id: string) => $<HTMLInputElement>(id).valueAsNumber;
const names = () => entries.value.split(/\r\n?|\n/).map((line) => line.trim()).filter(Boolean);

function showFields() {
  const selected = mode();
  $("list-input").hidden = selected === "number";
  $("number-fields").hidden = selected !== "number";
  $("count-field").hidden = selected !== "list";
  $("teams-field").hidden = selected !== "teams";
  button.textContent = selected === "teams" ? "Make teams" : "Pick";
}

function makeList(items: string[]) {
  const list = document.createElement("ol");
  for (const item of items) {
    const row = document.createElement("li");
    row.textContent = item;
    list.append(row);
  }
  return list;
}

form.addEventListener("input", (event) => {
  if (event.target === entries) {
    const count = names().length;
    $("entry-count").textContent = count === 1 ? "1 entry" : `${count} entries`;
  }
  showFields();
  picks.textContent = "Your picks will appear here.";
  delete result.dataset.state;
  delete picks.dataset.number;
});

form.addEventListener("submit", (event) => {
  event.preventDefault();
  const selected = mode();
  delete picks.dataset.number;
  try {
    if (selected === "number") {
      picks.textContent = String(randomNumber(number("from"), number("to")));
      picks.dataset.number = "";
    } else if (selected === "teams") {
      const teams = splitTeams(names(), number("team-count"));
      picks.replaceChildren();
      teams.forEach((team, index) => {
        const heading = document.createElement("h3");
        heading.textContent = `Team ${index + 1}`;
        picks.append(heading, makeList(team));
      });
    } else {
      picks.replaceChildren(makeList(pickRandom(names(), number("pick-count"))));
    }
    result.dataset.state = "done";
    button.textContent = selected === "teams" ? "Make teams again" : "Pick again";
  } catch (error) {
    picks.textContent = (error as Error).message;
    result.dataset.state = "error";
  }
  // On a phone the answer comes below the fields.
  result.scrollIntoView({ block: "nearest" });
});
