import reference from "./data/calculator.json" with { type: "json" };
import {
  artifactSet,
  artifactStats,
  weaponDetails,
} from "./equipment-details.mjs";
import { progressionReference } from "./progression.mjs";
import { characterLevel } from "./model.mjs";
import {
  activeBonuses,
  hasCharacterBonuses,
  applyDerivedBonuses,
  supplementStats,
} from "./character-bonuses.mjs";

import {
  isTraveler,
  applyTraveler,
  inferTraveler,
  iceMastery,
  supplementTraveler,
} from "./traveler-bonuses.mjs";

export const slots = [
  "EQUIP_BRACER",
  "EQUIP_NECKLACE",
  "EQUIP_SHOES",
  "EQUIP_RING",
  "EQUIP_DRESS",
];

export function snapshotItem(row) {
  const v = row.values;
  const item = { item_id: v.item_id, level: v.level, guid: row.entity_key };
  return v.kind === "weapon" || v.refinement != null
    ? { ...item, ascension: v.ascension, refinement: v.refinement ?? 1 }
    : {
        ...item,
        main_prop_id: v.main_prop_id,
        append_prop_ids: [...(v.append_prop_ids ?? [])],
      };
}

export function buildFor(row, data, catalog, equipped = true) {
  const v = row.values;
  const identity = {
    avatar_id: Number(v.avatar_id),
    skill_depot_id:
      v.skill_depot_id ?? catalog.avatarMetadata[v.avatar_id].skillDepotId,
  };
  const talents = progressionReference(identity, catalog)?.talents ?? [];
  const artifacts = {};
  let weapon = null;
  if ((equipped || isTraveler(identity.avatar_id)) && !row.unowned) {
    const ids = new Set((v.equip_guids ?? []).map(String));
    const w = data.collections.weapons?.find((r) => ids.has(r.entity_key));
    if (w) weapon = snapshotItem(w);
    for (const a of data.collections.artifacts ?? []) {
      if (!ids.has(a.entity_key)) continue;
      const slot = catalog.items[a.values.item_id]?.equipType;
      if (slots.includes(slot)) artifacts[slot] = snapshotItem(a);
    }
  }
  const build = {
    ...identity,
    level: characterLevel(v) || 1,
    ascension: Number(v.ascension ?? v.props?.["1002"]?.ival ?? 0),
    constellation: v.constellation ?? v.talent_ids?.length ?? 0,
    skill_levels: Object.fromEntries(
      talents.map(({ skillId }) => [
        skillId,
        Number(v.skill_levels?.[skillId] ?? 1),
      ]),
    ),
    weapon,
    artifacts,
  };
  if (isTraveler(build.avatar_id)) {
    const fullGear =
      !row.unowned &&
      weapon &&
      Object.keys(artifacts).length + 1 === v.equip_guids?.length;
    const baseline = fullGear ? computeStats(build, catalog) : null;
    build.traveler = inferTraveler(
      baseline,
      v.fight_props,
      data,
      build,
      catalog,
    );
  }
  return equipped ? build : { ...build, weapon: null, artifacts: {} };
}

export function talentMax(talent, ascension) {
  return Math.max(
    1,
    ...talent.levels
      .filter((l) => l.requiredAscension <= ascension)
      .map((l) => l.level),
  );
}

export function withLevel(build, target, catalog) {
  const talents = progressionReference(build, catalog)?.talents ?? [];
  return {
    ...build,
    ...target,
    skill_levels: Object.fromEntries(
      talents.map((t) => [
        t.skillId,
        Math.min(
          build.skill_levels[t.skillId] ?? 1,
          talentMax(t, target.ascension),
        ),
      ]),
    ),
  };
}

// Prop IDs match the character card's fight_props. Keep floating point precision until rendering.
const props = {
  28: "ELEMENT_MASTERY",
  20: "CRITICAL",
  22: "CRITICAL_HURT",
  26: "HEAL_ADD",
  23: "CHARGE_EFFICIENCY",
  40: "FIRE_ADD_HURT",
  42: "WATER_ADD_HURT",
  44: "WIND_ADD_HURT",
  46: "ICE_ADD_HURT",
  45: "ROCK_ADD_HURT",
  41: "ELEC_ADD_HURT",
  43: "GRASS_ADD_HURT",
  30: "PHYSICAL_ADD_HURT",
};

export function calculateStats(build, catalog) {
  const stats = computeStats(build, catalog)?.stats;
  if (!stats) return null;
  stats[28] += iceMastery(build, stats[2001]);
  return stats;
}

// Normalize the HP display to hundredths before integer rounding. Keep full
// precision in stat calculations, including derived passives.
export function displayFlatStat(id, n) {
  return Math.round(Number(id) === 2000 ? Math.round(n * 100) / 100 : n);
}

export function profileStats(values, data, catalog, equipped) {
  const raw = values.fight_props;
  if (!raw || !data?.collections) return raw;
  const traveler = isTraveler(values.avatar_id);
  if (!traveler && !hasCharacterBonuses(values.avatar_id)) return raw;
  const build = equipped ?? buildFor({ values }, data, catalog);
  if (
    !build.weapon ||
    Object.keys(build.artifacts).length + 1 !== values.equip_guids?.length
  )
    return raw;
  if (!traveler) {
    const bonuses = activeBonuses(build);
    if (!bonuses.length) return raw;
    const plain = computeStats(build, catalog, [])?.stats;
    const full = calculateStats(build, catalog);
    return plain && full ? supplementStats(raw, plain, full, bonuses) : raw;
  }
  const plain = computeStats(
    { ...build, traveler: { ...build.traveler, moon: false, resonances: [] } },
    catalog,
  )?.stats;
  const full = calculateStats(build, catalog);
  return plain && full ? supplementTraveler(build, raw, plain, full) : raw;
}

function computeStats(build, catalog, bonuses = activeBonuses(build)) {
  const avatar = reference.avatars[build.avatar_id];
  const stage = reference.promotions[avatar?.path]?.[build.ascension];
  if (!avatar || !stage) return null;
  const all = { ...avatar.initial };
  const add = (type, value) => {
    all[type] = (all[type] ?? 0) + value;
  };
  const apply = (bonus) =>
    Object.entries(bonus ?? {}).forEach(([type, value]) => add(type, value));
  for (const [type, curve] of Object.entries(avatar.curves)) {
    const scale = reference.growth[curve]?.[build.level];
    if (!scale) return null;
    all[type] *= scale;
  }
  apply(stage);
  applyTraveler(build, add);
  for (const bonus of bonuses)
    for (const [type, value] of Object.entries(bonus.direct ?? {}))
      add("FIGHT_PROP_" + type, value);
  const w = build.weapon;
  if (w) {
    const weapon = weaponDetails(w, catalog);
    if (!weapon || weapon.props.some((p) => p.value == null)) return null;
    for (const p of weapon.props) add(p.type, p.value);
    apply(reference.weapons[w.item_id]?.[w.refinement]);
  }
  const sets = {};
  for (const artifact of Object.values(build.artifacts)) {
    const stats = artifactStats(artifact, catalog);
    if (stats.main?.value == null || stats.unknownSubstats) return null;
    for (const p of [stats.main, ...stats.substats]) add(p.type, p.value);
    const set = artifactSet(artifact, catalog);
    if (set) sets[set.id] = (sets[set.id] ?? 0) + 1;
  }
  for (const [id, count] of Object.entries(sets))
    for (const [pieces, bonus] of Object.entries(reference.sets[id] ?? {}))
      if (count >= Number(pieces)) apply(bonus);
  const get = (key) => all["FIGHT_PROP_" + key] ?? 0;
  const total = (type) =>
    get("BASE_" + type) * (1 + get(type + "_PERCENT")) + get(type);
  const result = {
    2000: total("HP"),
    2001: total("ATTACK"),
    2002: total("DEFENSE"),
  };
  for (const [id, key] of Object.entries(props)) result[id] = get(key);
  applyDerivedBonuses(bonuses, build, result);
  if (!isTraveler(build.avatar_id)) return { stats: result };
  const types = ["HP", "ATTACK", "DEFENSE"];
  return {
    stats: result,
    base: types.map((type) => get("BASE_" + type)),
    multiplier: types.map((type) => 1 + get(type + "_PERCENT")),
  };
}

const mainStats = [
  ["HP"],
  ["ATTACK"],
  [
    "HP_PERCENT",
    "ATTACK_PERCENT",
    "DEFENSE_PERCENT",
    "ELEMENT_MASTERY",
    "CHARGE_EFFICIENCY",
  ],
  [
    "HP_PERCENT",
    "ATTACK_PERCENT",
    "DEFENSE_PERCENT",
    "ELEMENT_MASTERY",
    ...Object.values(props).filter((p) => p.endsWith("_ADD_HURT")),
  ],
  [
    "HP_PERCENT",
    "ATTACK_PERCENT",
    "DEFENSE_PERCENT",
    "ELEMENT_MASTERY",
    "CRITICAL",
    "CRITICAL_HURT",
    "HEAL_ADD",
  ],
];
export function mainOptions(slot, catalog) {
  const index = slots.indexOf(slot);
  return catalog.mainProps.filter(
    (p) =>
      p.propDepotId === [4000, 2000, 1000, 5000, 3000][index] &&
      mainStats[index]?.includes(p.propType.replace("FIGHT_PROP_", "")),
  );
}
