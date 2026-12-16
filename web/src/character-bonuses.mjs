// Catalog 7.3. Only permanent, personal sheet stats. A passive's ID is its
// groupId; a constellation's ID is the corresponding talent in the depot.
// Apply direct stats to the equipment pool, then scale from the final totals.
/**
 * @typedef {{id: number, ascension?: number, constellation?: number,
 *   direct?: Record<string, number>, from?: number,
 *   scale?: (value: number, build: {constellation: number}) => Record<number, number>}} Bonus
 * @type {Record<number, Bonus[]>}
 */
const rules = {
  10000025: [
    // Xingqiu
    { id: 2522, ascension: 4, direct: { WATER_ADD_HURT: 0.2 } },
  ],
  10000041: [
    // Mona
    { id: 4122, ascension: 4, from: 23, scale: (er) => ({ 42: er * 0.2 }) },
  ],
  10000052: [
    // Raiden Shogun
    {
      id: 5222,
      ascension: 4,
      from: 23,
      scale: (er) => ({ 41: Math.max(0, er - 1) * 0.4 }),
    },
  ],
  10000054: [
    // Kokomi
    { id: 5425, ascension: 0, direct: { HEAL_ADD: 0.25, CRITICAL: -1 } },
  ],
  10000070: [
    // Nilou
    {
      id: 706,
      constellation: 6,
      from: 2000,
      scale: (hp) => {
        const rate = Math.min(50000, hp) * 0.000006;
        return { 20: rate, 22: rate * 2 };
      },
    },
  ],
  10000079: [
    // Dehya
    { id: 791, constellation: 1, direct: { HP_PERCENT: 0.2 } },
  ],
  10000107: [
    // Citlali
    { id: 1072, constellation: 2, direct: { ELEMENT_MASTERY: 125 } },
  ],
  10000120: [
    // Flins: C4 replaces the A4 conversion, including its cap.
    { id: 1204, constellation: 4, direct: { ATTACK_PERCENT: 0.2 } },
    {
      id: 12022,
      ascension: 4,
      from: 2001,
      scale: (atk, build) => ({
        28:
          build.constellation >= 4
            ? Math.min(220, atk * 0.1)
            : Math.min(160, atk * 0.08),
      }),
    },
  ],
  10000133: [
    // Sandrone
    {
      id: 13322,
      ascension: 4,
      from: 2001,
      scale: (atk) => ({ 28: Math.min(160, atk * 0.08) }),
    },
  ],
};

export function hasCharacterBonuses(id) {
  return Object.hasOwn(rules, id);
}

export function activeBonuses(build) {
  return (rules[build.avatar_id] ?? []).filter(
    (rule) =>
      (build.ascension ?? 0) >= (rule.ascension ?? 0) &&
      (build.constellation ?? 0) >= (rule.constellation ?? 0),
  );
}

export function applyDerivedBonuses(bonuses, build, stats) {
  for (const rule of bonuses) {
    if (!rule.scale) continue;
    const deltas = rule.scale(stats[rule.from], build);
    for (const [id, delta] of Object.entries(deltas)) stats[id] += delta;
  }
}

// A notification may include some or all of these bonuses already. Only
// fill recognized omissions, never replace unrelated or stale server values.
export function supplementStats(raw, plain, full, bonuses) {
  const matches = (id, stats) =>
    Number.isFinite(raw[id]) &&
    Math.abs(raw[id] - stats[id]) <
      (id >= 2000 || Number(id) === 28 ? 0.05 : 0.0001);
  for (const { from } of bonuses)
    if (from && !matches(from, plain) && !matches(from, full)) return raw;
  const result = { ...raw };
  for (const key of Object.keys(full)) {
    if (plain[key] !== full[key] && matches(key, plain) && !matches(key, full))
      result[key] = full[key];
  }
  return result;
}
