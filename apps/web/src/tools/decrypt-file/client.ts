import { lockTool } from "../shared/lock-client";

const password = document.querySelector<HTMLInputElement>("#lock-password")!;

lockTool({
  task: "unlock",
  route: "/decrypt-file",
  done: "unlocked",
  check: () => (password.value ? undefined : "Type the password the file was locked with."),
});
