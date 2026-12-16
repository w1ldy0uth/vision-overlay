import tags from "./data/achievement-tags.json" with { type: "json" };

export function achievementTags(levels, language) {
  const keys = new Set();
  const names = new Set();
  for (const { id } of levels) {
    for (const [kind, titles] of Object.entries(tags[id] ?? {})) {
      keys.add(kind);
      if (Array.isArray(titles))
        for (const pair of titles) names.add(pair[language === "en" ? 1 : 0]);
    }
  }
  return { kinds: [...keys], quests: [...names] };
}
