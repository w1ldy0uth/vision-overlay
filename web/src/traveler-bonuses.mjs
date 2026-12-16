// Permanent story rewards and Additional Buff Effects:
// https://library.keqingmains.com/characters/anemo/traveler-anemo
export const isTraveler = (id) => id === 10000005 || id === 10000007;
export const supportsBlade = (w) => w?.item_id === 11521 && w.refinement >= 2;
export const resonanceProps = {
  Wind: ["CRITICAL", 0.1],
  Rock: ["DEFENSE_PERCENT", 0.2],
  Electric: ["CHARGE_EFFICIENCY", 0.2],
  Grass: ["ELEMENT_MASTERY", 60],
  Water: ["HP_PERCENT", 0.2],
  Fire: ["ATTACK_PERCENT", 0.2],
  Ice: ["CRITICAL_HURT", 0.2],
};

export function applyTraveler(build, add) {
  const t = build.traveler;
  if (!t || !isTraveler(build.avatar_id)) return;
  const bonus = (prop, value) => add("FIGHT_PROP_" + prop, value);
  if (t.sumeru) bonus("BASE_ATTACK", 3);
  if (t.training >= 1) bonus("BASE_ATTACK", 7);
  if (t.training >= 2) bonus("ELEMENT_MASTERY", 15);
  if (t.training >= 3) bonus("BASE_HP", 50);
  const elements = Object.keys(resonanceProps).filter(
    (e) => Array.isArray(t.resonances) && t.resonances.includes(e),
  );
  if (t.moon)
    for (const e of elements) {
      const [prop, value] = resonanceProps[e];
      bonus(prop, value);
    }
  // 11521 R2+ grants CRIT DMG independent of True Moon, excluding the on-hit ATK buff.
  if (supportsBlade(build.weapon))
    bonus("CRITICAL_HURT", 0.06 * elements.length);
}

// Stable IDs of "Obtain the power of ..." achievements. No guessed unlocks by AR.
// True Moon gates the additional talent, not the current element.
const unlocks = {
  Wind: 84004,
  Rock: 80002,
  Electric: 80069,
  Grass: 80175,
  Water: 80268,
  Fire: 80364,
  Ice: 80525,
};
export function inferTraveler(baseline, observed, data, build, catalog) {
  const done = new Set(
    (data.collections.achievements ?? [])
      .filter((r) => [2, 3].includes(r.values.status_code))
      .map((r) => Number(r.values.achievement_id ?? r.entity_key)),
  );
  const known = new Set(
    [
      build.skill_depot_id,
      ...(data.collections.traveler_depots ?? [])
        .filter((r) => r.values.avatar_id === build.avatar_id)
        .map((r) => r.values.skill_depot_id),
    ].map(
      (id) =>
        catalog.skillMetadata?.[catalog.skillDepots?.[id]?.energySkill]
          ?.element,
    ),
  );
  const t = {
    sumeru: done.has(84070),
    training: 0,
    moon: done.has(84381),
    resonances: Object.keys(unlocks).filter(
      (e) => known.has(e) || done.has(unlocks[e]),
    ),
  };
  if (!baseline || !observed) return t;
  const { stats, base, multiplier } = baseline;
  const near = (value, target) =>
    Number.isFinite(value) && Math.abs(value - target) < 0.05;
  // Only recognize known training rewards. Stored base fields can lag behind
  // a weapon swap, so verify against totals first, allowing for the 20% talent.
  function detect(i, values) {
    for (const delta of values)
      for (const extra of [0, 0.2]) {
        const total =
          stats[2000 + i] + delta * multiplier[i] + (base[i] + delta) * extra;
        if (near(observed[2000 + i], total)) return delta;
      }
    return values.find((n) => near(observed[1 + i * 3], base[i] + n)) ?? 0;
  }
  const hp = detect(0, [0, 50]),
    atk = detect(1, [0, 3, 7, 10]);
  const mastery = observed[28] - stats[28];
  t.sumeru ||= atk === 3 || atk === 10;
  t.training =
    hp === 50
      ? 3
      : near(mastery, 15) || near(mastery, 75)
        ? 2
        : atk === 7 || atk === 10
          ? 1
          : 0;
  return t;
}

export function iceMastery(build, attack) {
  return isTraveler(build.avatar_id) &&
    [505, 705].includes(build.skill_depot_id) &&
    build.ascension >= 4
    ? Math.min(160, attack * 0.08)
    : 0;
}

// A login snapshot omits local passives. Later notifications may already
// contain some (especially Hydro). Replace only recognized partial totals.
export function supplementTraveler(build, observed, plain, full) {
  const result = { ...observed };
  for (const key of [2000, 2001, 2002, 20, 22, 23, 28]) {
    const value = observed[key];
    const expected = [plain[key]];
    if (key === 22)
      expected.push(
        plain[key] + 0.2,
        plain[key] + 0.06 * build.traveler.resonances.length,
      );
    if (key === 28)
      expected.push(
        plain[key] + 60,
        plain[key] + iceMastery(build, full[2001]),
        plain[key] + iceMastery(build, plain[2001]),
      );
    if (
      expected.some(
        (n) =>
          Math.abs(value - n) < (key >= 2000 || key === 28 ? 0.05 : 0.0001),
      )
    )
      result[key] = full[key];
  }
  return result;
}
