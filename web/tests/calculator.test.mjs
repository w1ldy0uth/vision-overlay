import test from "node:test";
import assert from "node:assert/strict";
import { buildFor, calculateStats, withLevel } from "../src/calculator.mjs";

const base = {
  avatar_id: 10000002,
  skill_depot_id: 201,
  level: 90,
  ascension: 6,
  artifacts: {},
  weapon: null,
};
const catalog = {
  items: { 12345: { equipType: "EQUIP_BRACER", rarity: 5 } },
  mainProps: [{ id: 14001, propType: "FIGHT_PROP_HP" }],
  affixes: [
    { id: 1, depotId: 501, propType: "FIGHT_PROP_ATTACK", propValue: 15.56 },
    { id: 2, depotId: 501, propType: "FIGHT_PROP_HP", propValue: 239 },
  ],
  relicLevels: [
    {
      rank: 5,
      level: 21,
      addProps: [{ propType: "FIGHT_PROP_HP", value: 4780 }],
    },
  ],
  equipmentDetails: {
    weapons: {
      11501: {
        promotionId: 1,
        props: [
          { type: "FIGHT_PROP_BASE_ATTACK", curve: "attack", initial: 48 },
        ],
      },
    },
    promotions: { 1: { 0: { maxLevel: 20, props: {} } } },
    curves: { 1: { attack: { arith: "ARITH_MULTI", value: 1 } } },
    relicSets: { 12345: 15001, 12346: 15001 },
    sets: { 15001: { name: "Gladiator" } },
  },
  rarities: { 12345: 5, 12346: 5 },
  progression: {
    avatarPaths: { 10000002: 2 },
    avatarPromotions: { 2: { 0: {}, 6: {} } },
    talentLevels: {
      231: { 2: { requiredAscension: 2 }, 10: { requiredAscension: 6 } },
    },
  },
  skillDepots: { 201: { skills: [10024] } },
  skillMetadata: { 10024: { proudSkillGroupId: 231 } },
};
const weapon = { item_id: 11501, refinement: 1, ascension: 0, level: 1 };
const flower = {
  item_id: 12345,
  main_prop_id: 14001,
  level: 20,
  append_prop_ids: [1],
};
const row = {
  values: {
    avatar_id: base.avatar_id,
    skill_depot_id: 201,
    skill_levels: { 10024: 10 },
    props: { 4001: { ival: "90" }, 1002: { ival: "6" } },
    equip_guids: ["a", "b"],
  },
};
const data = {
  collections: {
    weapons: [{ entity_key: "a", values: weapon }],
    artifacts: [{ entity_key: "b", values: flower }],
  },
};

test("reset preserves current character and talents and never modifies equipped gear", () => {
  const initial = buildFor(row, data, catalog);
  const clean = buildFor(row, data, catalog, false);
  assert.equal(initial.weapon.item_id, 11501);
  assert.deepEqual(initial.artifacts.EQUIP_BRACER.append_prop_ids, [1]);
  assert.equal(clean.weapon, null);
  assert.deepEqual(clean.artifacts, {});
  assert.equal(clean.level, 90);
  assert.equal(clean.skill_levels[10024], 10);
  assert.equal(
    withLevel(clean, { level: 20, ascension: 0 }, catalog).skill_levels[10024],
    1,
  );
  initial.artifacts.EQUIP_BRACER.append_prop_ids.push(1);
  assert.deepEqual(flower.append_prop_ids, [1]);
});

test("unowned starts at level one with no borrowed gear", () => {
  const fresh = buildFor(
    { unowned: true, values: { avatar_id: 10000002, skill_depot_id: 201 } },
    data,
    catalog,
  );
  assert.equal(fresh.level, 1);
  assert.equal(fresh.skill_levels[10024], 1);
  assert.equal(fresh.weapon, null);
  assert.equal(calculateStats(fresh, catalog)[2000], 1000.986);
});

test("growth, ascension, weapon, set thresholds and flat stats use correct order", () => {
  const naked = calculateStats(base, catalog);
  assert.equal(Math.round(naked[2000]), 12858);
  assert.equal(Math.round(naked[2001]), 342);
  assert.equal(Math.round(naked[2002]), 784);
  assert.equal(naked[22], 0.884);
  const artifacts = { EQUIP_BRACER: flower };
  const equipped = calculateStats({ ...base, weapon, artifacts }, catalog);
  assert.equal(equipped[2000], naked[2000] + 4780);
  assert.ok(
    Math.abs(equipped[2001] - ((naked[2001] + 48) * 1.2 + 15.56)) < 1e-6,
  );
  const two = calculateStats(
    {
      ...base,
      weapon,
      artifacts: {
        ...artifacts,
        EQUIP_NECKLACE: { ...flower, item_id: 12346 },
      },
    },
    catalog,
  );
  assert.ok(Math.abs(two[2001] - ((naked[2001] + 48) * 1.38 + 31.12)) < 1e-6);
  assert.equal(
    calculateStats({ ...base, weapon: { ...weapon, item_id: 0 } }, catalog),
    null,
  );
});
