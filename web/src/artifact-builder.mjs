import reference from "./data/calculator.json" with { type: "json" };
import { mainOptions } from "./calculator.mjs";

const { artifactRules: rules, artifactVariants: sets } = reference;
const variants = new Map();
for (const [setId, slots] of Object.entries(sets))
  for (const [slot, ranks] of Object.entries(slots))
    for (const [rank, starts] of Object.entries(ranks))
      for (const [start, id] of Object.entries(starts))
        variants.set(id, {
          setId: Number(setId),
          slot,
          rank: Number(rank),
          start: Number(start),
          ranks,
        });

// Actual item IDs encode both rarity and initial substat count in the catalog.
// Do not derive the start count from the number of rolls in a partial draft.
export function customArtifacts(slot, catalog, rankFilter = 0) {
  const first = mainOptions(slot, catalog)[0];
  const items = [];
  if (!first) return items;
  for (const slots of Object.values(sets)) {
    const ranks = slots[slot];
    if (!ranks) continue;
    const rank = rankFilter || Math.max(...Object.keys(ranks).map(Number));
    if (!ranks[rank]) continue;
    const item_id = Object.values(ranks[rank])[0];
    if (!catalog.names[item_id] || catalog.items[item_id]?.equipType !== slot)
      continue;
    items.push({
      item_id,
      main_prop_id: first.id,
      level: rules[rank].max,
      append_prop_ids: [],
    });
  }
  return items;
}

// Older drafts could reference a technical item ID and have repeated rolls
// before four distinct lines. Keep their tiers, placing unique lines first.
export function editableArtifact(item, catalog) {
  if (item.guid || artifactPlan(item, catalog)?.complete) return item;
  const meta = catalog.items[item.item_id];
  const starts = sets[meta?.setId]?.[meta?.equipType]?.[meta?.rarity];
  if (!starts) return item;
  const base = [],
    extra = [],
    seen = new Set();
  for (const id of item.append_prop_ids) {
    const type = catalog.affixes.find((a) => a.id === id)?.propType;
    if (seen.has(type)) extra.push(id);
    else {
      seen.add(type);
      base.push(id);
    }
  }
  const start = Math.max(
    Number(Object.keys(starts)[0]),
    item.append_prop_ids.length - Math.floor(item.level / 4),
  );
  return {
    ...item,
    item_id: starts[start] ?? item.item_id,
    append_prop_ids: base.length === 4 ? [...base, ...extra] : base,
  };
}

// Relative weights for new lines only. Once four are unlocked upgrades are equiprobable.
// https://genshin-impact.fandom.com/wiki/Artifact/Distribution
function weight(type) {
  if (
    ["FIGHT_PROP_HP", "FIGHT_PROP_ATTACK", "FIGHT_PROP_DEFENSE"].includes(type)
  )
    return 6;
  if (["FIGHT_PROP_CRITICAL", "FIGHT_PROP_CRITICAL_HURT"].includes(type))
    return 3;
  return 4;
}

export function artifactPlan(item, catalog) {
  const meta = variants.get(item.item_id);
  if (!meta) return null;
  const { slot, rank, start, ranks } = meta;
  const rule = rules[rank];
  const mains = mainOptions(slot, catalog);
  const main = mains.find((m) => m.id === item.main_prop_id);
  if (!main) return null;
  const levels = [
    ...Array(start).fill(0),
    ...rule.steps.filter((n) => n <= item.level),
  ];
  const groups = new Map();
  for (const affix of catalog.affixes) {
    if (affix.depotId !== rule.depot || affix.propType === main.propType)
      continue;
    if (!groups.has(affix.propType)) groups.set(affix.propType, []);
    groups.get(affix.propType).push(affix);
  }
  for (const group of groups.values())
    group.sort((a, b) => a.propValue - b.propValue);
  const ids = item.append_prop_ids;
  const types = ids.map(
    (id) =>
      catalog.affixes.find((a) => a.id === id && a.depotId === rule.depot)
        ?.propType,
  );
  const lines = levels.map((level, i) => {
    const upgrade = i >= 4;
    const choices = [];
    for (const [type, values] of groups) {
      if (
        upgrade
          ? !types.slice(0, 4).includes(type)
          : types.slice(0, 4).some((t, j) => i !== j && t === type)
      )
        continue;
      choices.push({ type, values, weight: upgrade ? 1 : weight(type) });
    }
    const current = choices.find((c) => c.type === types[i]);
    return { level, upgrade, choices, current };
  });
  const complete =
    item.level >= 0 &&
    item.level <= rule.max &&
    Number.isInteger(item.level) &&
    ids.length === lines.length &&
    lines.every((l) => l.current);
  return {
    ...meta,
    mains,
    lines,
    complete,
    max: rule.max,
    starts: Object.keys(ranks[rank]).map(Number),
    upgrades: Math.max(0, levels.length - 4),
  };
}

export function resizeArtifact(item, catalog, change) {
  const old = artifactPlan(item, catalog);
  const rank = change.rank ?? old.rank;
  const starts = old.ranks[rank];
  const start =
    change.start ??
    (rank === old.rank ? old.start : Number(Object.keys(starts)[0]));
  const rule = rules[rank];
  const level = Math.min(change.level ?? item.level, rule.max);
  const main_prop_id = change.main_prop_id ?? item.main_prop_id;
  const main = catalog.mainProps.find((p) => p.id === main_prop_id);
  const ids = [];
  const max = start + rule.steps.filter((n) => n <= level).length;
  // A new main stat may invalidate one line and all its upgrades.
  const opened = new Set();
  for (const id of item.append_prop_ids) {
    if (ids.length === max) break;
    const affix = catalog.affixes.find((a) => a.id === id);
    if (
      !affix ||
      affix.propType === main.propType ||
      (ids.length < 4 && opened.has(affix.propType))
    )
      continue;
    const options = catalog.affixes
      .filter((a) => a.depotId === rule.depot && a.propType === affix.propType)
      .sort((a, b) => a.propValue - b.propValue);
    if (!options.length) continue;
    const oldOptions = catalog.affixes
      .filter(
        (a) => a.depotId === affix.depotId && a.propType === affix.propType,
      )
      .sort((a, b) => a.propValue - b.propValue);
    const tier = oldOptions.indexOf(affix) / Math.max(1, oldOptions.length - 1);
    ids.push(options[Math.round(tier * (options.length - 1))].id);
    opened.add(affix.propType);
  }
  return { item_id: starts[start], level, main_prop_id, append_prop_ids: ids };
}

export function chooseRoll(item, catalog, index, id) {
  const plan = artifactPlan(item, catalog);
  const line = plan?.lines[index];
  if (!line || index > item.append_prop_ids.length) return item;
  const next = line.choices.find((c) => c.values.some((a) => a.id === id));
  if (!next) return item;
  const ids = [...item.append_prop_ids];
  ids[index] = id;
  // Keep the tier of every subsequent upgrade on a replaced line.
  if (!line.upgrade && line.current && line.current.type !== next.type) {
    for (let i = 4; i < ids.length; i++) {
      const tier = line.current.values.findIndex((a) => a.id === ids[i]);
      if (tier >= 0) ids[i] = next.values[tier].id;
    }
  }
  return { ...item, guid: undefined, append_prop_ids: ids };
}

export function fillRolls(item, catalog, random = Math.random) {
  let result = item;
  for (let i = item.append_prop_ids.length; i < 9; i++) {
    const line = artifactPlan(result, catalog)?.lines[i];
    if (!line) break;
    let pick = random() * line.choices.reduce((sum, c) => sum + c.weight, 0);
    const choice = line.choices.find((c) => (pick -= c.weight) < 0);
    if (!choice) break;
    const roll = choice.values[Math.floor(random() * choice.values.length)];
    result = chooseRoll(result, catalog, i, roll.id);
  }
  return result;
}
