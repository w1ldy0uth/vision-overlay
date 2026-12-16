import test from "node:test";
import assert from "node:assert/strict";
import {
  buildFor,
  calculateStats,
  displayFlatStat,
  profileStats,
} from "../src/calculator.mjs";
import {
  inferTraveler,
  iceMastery,
  supplementTraveler,
} from "../src/traveler-bonuses.mjs";
const traveler = {
  sumeru: true,
  training: 3,
  moon: true,
  resonances: ["Wind", "Rock", "Electric", "Grass", "Water", "Fire", "Ice"],
};
const b = {
  avatar_id: 10000005,
  skill_depot_id: 505,
  level: 90,
  ascension: 6,
  artifacts: {},
  weapon: null,
  traveler,
};
const weapon = { item_id: 11521, level: 90, ascension: 6, refinement: 5 };
const catalog = {
  equipmentDetails: {
    weapons: {
      11521: {
        promotionId: 1,
        props: [
          {
            type: "FIGHT_PROP_BASE_ATTACK",
            curve: "attack",
            initial: 608.0745972,
          },
        ],
      },
    },
    promotions: { 1: { 6: { maxLevel: 90, props: {} } } },
    curves: { 90: { attack: { arith: "ARITH_MULTI", value: 1 } } },
  },
  avatarMetadata: { 10000005: { skillDepotId: 501 } },
  skillDepots: { 505: { skills: [], energySkill: 10128 } },
  skillMetadata: { 10128: { element: "Ice" } },
};
const near = (x, y) => assert.ok(Math.abs(x - y) < 0.0001, `${x} != ${y}`);
test("story training adds to bases before multipliers for either Traveler", () => {
  for (const avatar_id of [10000005, 10000007]) {
    const a = {
      ...b,
      avatar_id,
      skill_depot_id: avatar_id === 10000005 ? 504 : 704,
    };
    const original = calculateStats({ ...a, traveler: undefined }, catalog);
    const stats = calculateStats(a, catalog);
    near(stats[2000], (original[2000] + 50) * 1.2);
    near(stats[2001], (original[2001] / 1.24 + 10) * 1.44);
    near(stats[2002], original[2002] * 1.2);
    near(stats[28], 75);
    near(stats[20], 0.15);
    near(stats[22], 0.7);
    near(stats[23], 1.2);
  }
});
test("Cryo passive requires the fourth ascension and scales with ATK until capped", () => {
  assert.equal(iceMastery({ ...b, ascension: 3 }, 2400), 0);
  assert.equal(iceMastery({ ...b, skill_depot_id: 504 }, 2400), 0);
  assert.equal(
    iceMastery({ ...b, avatar_id: 10000007, skill_depot_id: 705 }, 1000),
    80,
  );
  assert.equal(iceMastery(b, 2502.334), 160);
  const stats = calculateStats(b, catalog);
  near(stats[28], 75 + stats[2001] * 0.08);
});
test("blade uses unlocked elements independently of True Moon and active element", () => {
  const equipped = { ...b, weapon };
  near(calculateStats(equipped, catalog)[22], 1.12);
  near(
    calculateStats(
      { ...equipped, weapon: { ...weapon, refinement: 1 } },
      catalog,
    )[22],
    0.7,
  );
  near(
    calculateStats(
      { ...equipped, traveler: { ...traveler, moon: false } },
      catalog,
    )[22],
    0.92,
  );
  near(
    calculateStats(
      {
        ...equipped,
        traveler: { ...traveler, resonances: ["Ice", "Ice", "Rock"] },
      },
      catalog,
    )[22],
    0.82,
  );
  near(
    calculateStats({ ...equipped, avatar_id: 10000002 }, catalog)[22],
    0.884,
  );
});
test("only earned achievements or observed elements count, reset keeps account progress", () => {
  const row = {
    values: {
      avatar_id: b.avatar_id,
      skill_depot_id: 505,
      level: 90,
      ascension: 6,
      equip_guids: ["w"],
      fight_props: { 1: 10924.915, 4: 830.472, 2000: 10924.915, 28: 15 },
    },
  };
  const data = {
    collections: {
      weapons: [{ entity_key: "w", values: weapon }],
      achievements: [
        { entity_key: "84381", values: { status_code: 2 } },
        { entity_key: "80002", values: { status_code: 3 } },
        { entity_key: "80268", values: { status_code: 1 } },
      ],
    },
  };
  const loaded = buildFor(row, data, catalog);
  assert.deepEqual(loaded.traveler, {
    sumeru: true,
    training: 3,
    moon: true,
    resonances: ["Rock", "Ice"],
  });
  const clean = buildFor(row, data, catalog, false);
  assert.equal(clean.weapon, null);
  assert.deepEqual(clean.traveler, loaded.traveler);
  assert.equal(
    inferTraveler(null, null, { collections: {} }, b, catalog).moon,
    false,
  );
  assert.equal(
    profileStats(row.values, { collections: {} }, catalog),
    row.values.fight_props,
  );
});
test("supplement the raw snapshot just once, preserving unrelated server changes", () => {
  const plain = {
    2000: 17675.512,
    2001: 2336.24,
    2002: 870.982,
    28: 91.93,
    20: 0.785268,
    22: 1.5337,
    23: 1.1749,
  };
  const full = {
    2000: 19860.49539,
    2001: 2502.334,
    2002: 1007.486,
    28: 311.93,
    20: 0.885268,
    22: 2.1537,
    23: 1.3749,
  };
  const updated = supplementTraveler(b, plain, plain, full);
  assert.deepEqual(updated, full);
  assert.deepEqual(supplementTraveler(b, updated, plain, full), full);
  assert.equal(
    supplementTraveler(
      b,
      { ...plain, 2000: 19860.496, 2001: 2800 },
      plain,
      full,
    )[2001],
    2800,
  );
  assert.equal(displayFlatStat(2000, full[2000]), 19861);
  assert.equal(displayFlatStat(2002, full[2002]), 1007);
});
