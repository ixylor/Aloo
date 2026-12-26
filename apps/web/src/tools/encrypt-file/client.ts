import { passwordStrength } from "../../lib/everyday";
import { lockTool } from "../shared/lock-client";

const password = document.querySelector<HTMLInputElement>("#lock-password")!;
const confirm = document.querySelector<HTMLInputElement>("#lock-confirm")!;
const strength = document.querySelector<HTMLElement>("#lock-strength")!;
const match = document.querySelector<HTMLElement>("#lock-match")!;

const strengthText = {
  weak: "Weak password: it could be guessed. It will still work, but a longer one with words and numbers is safer.",
  fair: "Fair password. Longer is safer.",
  strong: "Strong password.",
} as const;

function hint() {
  if (password.value) {
    const level = passwordStrength(password.value);
    strength.textContent = strengthText[level];
    strength.dataset.state = level;
  } else {
    strength.textContent = "";
  }
  match.textContent = confirm.value && confirm.value !== password.value ? "The two passwords don't match yet." : "";
}

password.addEventListener("input", hint);
confirm.addEventListener("input", hint);

lockTool({
  task: "lock",
  route: "/encrypt-file",
  done: "locked",
  check() {
    if (!password.value) return "Type a password.";
    if (confirm.value !== password.value) return "The two passwords don't match. Type the same password in both boxes.";
    return undefined;
  },
});
