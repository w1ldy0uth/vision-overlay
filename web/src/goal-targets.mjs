import { progressionReference } from './progression.mjs';
import { equipmentOwners } from './equipment-owners.mjs';
import { characterGallery } from './characters.mjs';

export function catalogGoalValues(collection, key, catalog) {
  const character = collection === 'characters';
  const id = Number(key?.match(character ? /^catalog-avatar:([1-9]\d*)$/ : /^catalog-weapon:(1[1-5]\d{3})$/)?.[1]);
  if (!Number.isSafeInteger(id)) return undefined;
  const p = catalog.progression;
  const path = character ? p?.avatarPromotions?.[p.avatarPaths?.[id]] : p?.weaponPromotions?.[p.weaponPaths?.[id]];
  if (!path?.[0]) return undefined;
  const start = {level: 1, exp: 0, ascension: 0};
  if (!character) {
    const type = catalog.items?.[id]?.weaponType;
    return catalog.names?.[id] && type?.startsWith('WEAPON_') && type !== 'WEAPON_CROSSBOW' &&
      catalog.leveling?.weaponExp?.[catalog.rarities?.[id]]
      ? {...start, item_id: id, kind: 'weapon', refinement: 1} : undefined;
  }
  const meta = catalog.avatarMetadata?.[id];
  if (id >= 10000900 || [10000005, 10000007, 10000134, 10000135].includes(id) ||
      meta?.useType !== 'AVATAR_FORMAL' || !catalog.avatarNames?.[id] || !catalog.avatarIcons?.[id] ||
      !catalog.skillDepots?.[meta.skillDepotId]) return undefined;
  const values = {...start, avatar_id: id, skill_depot_id: meta.skillDepotId};
  const talents = progressionReference(values, catalog)?.talents ?? [];
  return {...values, skill_levels: Object.fromEntries(talents.map(talent => [talent.skillId, 1]))};
}

function catalogRow(collection, entity_key, catalog) {
  const values = catalogGoalValues(collection, entity_key, catalog);
  return values && {collection, entity_key, values, unowned: true, confirmation: 'catalog', value_format: 'catalog', revision: '0'};
}

export function goalChoices(data, catalog) {
  const characters = characterGallery(data.collections?.characters ?? [], catalog).flatMap(row =>
    row.unowned ? catalogRow('characters', row.entity_key, catalog) ?? [] : {...row, collection: 'characters'});
  const weapons = (data.collections?.weapons ?? []).map(row => ({...row, collection: 'weapons'}));
  const ownedWeapons = new Set(weapons.map(row => Number(row.values.item_id)));
  const missingWeapons = Object.keys(catalog.progression?.weaponPaths ?? {}).flatMap(id =>
    ownedWeapons.has(Number(id)) ? [] : catalogRow('weapons', `catalog-weapon:${id}`, catalog) ?? []);
  return [...characters, ...weapons, ...missingWeapons];
}

export function exactWeaponGoalKeys(goals) {
  return new Set(goals.filter(({values}) => values.collection === 'weapons' &&
    !values.entity_key.startsWith('catalog-weapon:')).map(({values}) => values.entity_key));
}

/** Resolve a catalog target to an owned copy when it becomes available. */
export function goalRow(goal, catalog, data, reservedWeapons = new Set()) {
  const {collection, entity_key} = goal;
  const rows = data.collections?.[collection] ?? [];
  if (!entity_key?.startsWith('catalog-')) return rows.find(row => row.entity_key === entity_key);
  const character = collection === 'characters';
  const identity = character ? 'avatar_id' : 'item_id';
  const separator = entity_key.indexOf(':');
  const id = entity_key.slice(separator + 1);
  const owned = rows.filter(row => String(row.values[identity]) === id && !row.values.trial_avatar_info &&
    (character || !reservedWeapons.has(row.entity_key)));
  owned.sort((a, b) => Number(b.confirmation === 'observed') - Number(a.confirmation === 'observed') ||
    (character ? 0 : Number(b.values.level ?? 0) - Number(a.values.level ?? 0) ||
      Number(b.values.ascension ?? 0) - Number(a.values.ascension ?? 0) || Number(b.values.exp ?? 0) - Number(a.values.exp ?? 0)) ||
    a.entity_key.localeCompare(b.entity_key));
  return owned[0] ?? catalogRow(collection, entity_key, catalog);
}

export function levelTargets(max = 90) {
  const caps = [20, 40, 50, 60, 70, 80];
  return Array.from({length: max}, (_, index) => index + 1).flatMap(level => {
    const ascension = caps.filter(cap => cap < level).length;
    const target = {level, ascension};
    return caps.includes(level) && level < max ? [target, {level, ascension: ascension + 1}] : [target];
  });
}

export function targetIndex(targets, target) {
  const index = targets.findIndex(t => t.level >= target.level && t.ascension >= target.ascension);
  return index === -1 ? targets.length - 1 : index;
}

export function equippedWeapon(data, characterKey) {
  if (!characterKey) return undefined;
  const owners = equipmentOwners(data.collections?.characters);
  return data.collections?.weapons?.find(row => owners.get(row.entity_key)?.entity_key === characterKey);
}

export function maximumWeaponLevel(row, catalog) {
  return progressionReference(row?.values ?? {}, catalog)?.promotions.at(-1)?.maxLevel ?? 90;
}

/** Resolve the weapon on each fresh profile projection. A physical weapon reserves stock once.
 * @returns {{goal: any, target: any, linkedFrom: any}[]}
 */
export function resolveGoalTargets(goals, catalog, data) {
  const reservedWeapons = exactWeaponGoalKeys(goals);
  const entries = goals.map(goal => {
    const target = goal.values;
    const row = goalRow(target, catalog, data, reservedWeapons);
    return {goal, target, row, linkedFrom: null};
  });
  const weapons = new Map(entries.filter(e => e.target.collection === 'weapons')
    .map(e => [e.row?.entity_key ?? e.target.entity_key, e]));
  for (const goal of goals) {
    const requested = goal.values.equipped_weapon;
    if (goal.values.collection !== 'characters' || !requested) continue;
    const row = equippedWeapon(data, goalRow(goal.values, catalog, data)?.entity_key);
    const max = maximumWeaponLevel(row, catalog);
    const targets = levelTargets(max);
    const target = {
      ...targets[targetIndex(targets, requested)],
      priority: goal.values.priority,
      collection: 'weapons', entity_key: row?.entity_key, talents: {},
    };
    const existing = weapons.get(target.entity_key);
    if (existing) {
      existing.target = {...existing.target, level: Math.max(existing.target.level, target.level),
        ascension: Math.max(existing.target.ascension, target.ascension),
        priority: Math.min(existing.target.priority, target.priority)};
      existing.linkedFrom = goal;
    } else {
      const entry = {goal: {...goal, goal_id: goal.goal_id + ':weapon'}, target, row, linkedFrom: goal};
      entries.push(entry);
      if (row) weapons.set(row.entity_key, entry);
    }
  }
  return entries;
}
