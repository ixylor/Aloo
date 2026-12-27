import { englishPassages } from "../tools/typing-test/passages-en";
import { hindiPassages } from "../tools/typing-test/passages-hi";

export { inscriptText, typingResult } from "./typing-score";

export const passages = [...englishPassages, ...hindiPassages];
