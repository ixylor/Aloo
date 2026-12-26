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
