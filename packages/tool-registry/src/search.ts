type Searchable = { name: string; keywords: readonly string[]; description?: string };

const compact = (value: string) => value.toLowerCase().replace(/[\s-]+/g, "");

export function rankTools<T extends Searchable>(tools: readonly T[], query: string): T[] {
  const words = query.trim().split(/\s+/).map(compact).filter(Boolean);
  if (!words.length) return [];
  return tools.map((tool) => {
    const name = compact(tool.name);
    const keywords = tool.keywords.map(compact);
    const description = compact(tool.description ?? "");
    let rank = name === words.join("") ? 5 : 0;
    for (const word of words) {
      if (name === word) rank += 5;
      else if (name.startsWith(word)) rank += 4;
      else if (name.includes(word)) rank += 3;
      else if (keywords.some((keyword) => keyword.includes(word))) rank += 2;
      else if (description.includes(word)) rank++;
      else return { tool, rank: 0 };
    }
    return { tool, rank };
  }).filter(({ rank }) => rank > 0).sort((a, b) => b.rank - a.rank).map(({ tool }) => tool);
}

type Phrases = { ignore: string[]; phrases: { say: string; tools: string[] }[] };

const tidy = (text: string) => text.normalize("NFC").toLowerCase()
  .replace(/[\u200b-\u200d\u093c]/g, "").replace(/\u0901/g, "\u0902")
  .replace(/\d+\s*(?=[km]b\b)/g, "")
  .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();

const sameWord = (typed: string, word: string) => typed === word || (typed.length > 2 && word.startsWith(typed));

export function phraseFinder({ ignore, phrases }: Phrases) {
  const skip = new Set(ignore.map(tidy));
  const split = (text: string) => {
    const words = tidy(text).split(" ").filter(Boolean);
    const kept = words.filter((word) => !skip.has(word));
    return kept.length ? kept : words;
  };
  const rows = phrases.map(({ say, tools }) => ({ words: split(say), tools }));
  return (query: string) => {
    const typed = split(query), scores = new Map<string, number>();
    if (!typed.length) return scores;
    for (const { words, tools } of rows) {
      const hits = typed.filter((word) => words.some((candidate) => sameWord(word, candidate))).length;
      if (!hits) continue;
      const all = hits === typed.length;
      const whole = words.every((word) => typed.some((candidate) => sameWord(candidate, word)));
      if (!all && !whole && hits < 2) continue;
      const base = (all && whole ? 100 : all ? 50 : whole ? 10 + 12 * hits : 10)
        - Math.abs(words.length - typed.length) + (words.join() === typed.join() ? 5 : 0);
      tools.forEach((id, i) => scores.set(id, Math.max(scores.get(id) ?? 0, base - i / 10)));
    }
    return scores;
  };
}

export function findTools<T extends Searchable & { id: string }>(
  tools: readonly T[], query: string, phraseScores: ReturnType<typeof phraseFinder>,
): T[] {
  const scores = phraseScores(query);
  const cleaned = tidy(query);
  rankTools(tools, query).forEach((tool, i) => {
    scores.set(tool.id, Math.max(scores.get(tool.id) ?? 0, tidy(tool.name) === cleaned ? 200 : 60 - i));
  });
  const score = (tool: T) => scores.get(tool.id) ?? 0;
  const floor = tools.some((tool) => score(tool) >= 50) ? 38 : 0;
  return tools.filter((tool) => score(tool) > floor).sort((a, b) => score(b) - score(a));
}
