import test from "node:test";
import assert from "node:assert/strict";
import { calculateStats, profileStats } from "../src/calculator.mjs";
import { activeBonuses } from "../src/character-bonuses.mjs";

const near = (x, y) => assert.ok(Math.abs(x - y) < 1e-6, `${x} != ${y}`);
function build(id, constellation = 0, ascension = 6) {
  return {
    avatar_id: 10000000 + id,
    constellation,
    ascension,
    level: [1, 20, 40, 60, 60, 70, 90][ascension],
    artifacts: {},
    weapon: { item_id: 1, level: 1, ascension: 0 },
  };
}
// One synthetic item lets us vary a single input independently of other stats.
function catalog(extra = {}) {
  return {
    equipmentDetails: {
      weapons: {
        1: {
          promotionId: 1,
          props: Object.entries(extra).map(([type, initial]) => ({
            type: "FIGHT_PROP_" + type,
            initial,
            curve: "constant",
          })),
        },
      },
      promotions: { 1: { 0: { maxLevel: 20 } } },
      curves: { 1: { constant: { arith: "ARITH_MULTI", value: 1 } } },
    },
  };
}
const stats = (b, extra) => calculateStats(b, catalog(extra));

test("Xingqiu, Mona and Raiden conversions unlock at A4, with different ER bases", () => {
  for (const [id, prop] of [
    [25, 42],
    [41, 42],
    [52, 41],
  ]) {
    near(stats(build(id, 0, 3), { CHARGE_EFFICIENCY: 1 })[prop], 0);
    assert.ok(stats(build(id, 0, 4))[prop] > 0);
  }
  near(stats(build(25), { WATER_ADD_HURT: 0.466 })[42], 0.666);
  const mona = stats(build(41), {
    CHARGE_EFFICIENCY: 0.7574,
    WATER_ADD_HURT: 0.466,
  });
  near(mona[42], 0.466 + mona[23] * 0.2);
  const raiden = stats(build(52, 2), {
    CHARGE_EFFICIENCY: 1.60608,
    ELEC_ADD_HURT: 0.466,
  });
  near(raiden[41], 0.466 + (raiden[23] - 1) * 0.4);
  near(stats(build(52), { CHARGE_EFFICIENCY: -0.5 })[41], 0);
});

test("Kokomi starts with Flawless Strategy even at level one and can have negative CRIT", () => {
  const k = stats(build(54, 0, 0));
  near(k[20], -0.95);
  near(k[26], 0.25);
});

test("Dehya C1 increases base HP, Citlali C2 gives only personal EM", () => {
  const base = stats(build(79), { HP_PERCENT: -0.288 })[2000];
  const hp = { HP_PERCENT: 0.5, HP: 4780 };
  near(stats(build(79, 1), hp)[2000] - stats(build(79), hp)[2000], base * 0.2);
  near(stats(build(107, 2))[28] - stats(build(107, 1))[28], 125);
});

test("Nilou C6 scales from total HP and caps both stats at 50k HP", () => {
  for (const hp of [31234.5, 50000, 70000]) {
    const gear = { HP: hp - stats(build(70))[2000] };
    const before = stats(build(70, 5), gear),
      after = stats(build(70, 6), gear);
    near(after[20] - before[20], Math.min((hp / 1000) * 0.006, 0.3));
    near(after[22] - before[22], Math.min((hp / 1000) * 0.012, 0.6));
  }
});

test("Sandrone and Flins gain mastery from total attack once, C4 replaces Flins A4", () => {
  for (const id of [120, 133]) {
    near(stats(build(id, 0, 3))[28], 0);
    const mid = stats(build(id, 0, 4), { ATTACK: 901.5 });
    near(mid[28], mid[2001] * 0.08);
    near(stats(build(id), { ATTACK: 2200 })[28], 160);
  }
  const low = stats(build(120, 4, 3));
  near(low[28], 0);
  near(low[2001], stats(build(120, 3, 3))[2001] * 1.2);
  const c4 = stats(build(120, 4), { ATTACK: 900, ELEMENT_MASTERY: 80 });
  near(c4[2001], stats(build(120))[2001] * 1.2 + 900);
  near(c4[28], 80 + c4[2001] * 0.1);
  near(stats(build(120, 6), { ATTACK: 2500 })[28], 220);
});

test("supplement only matching raw stats, including partially applied Flins C4", () => {
  const b = build(120, 4);
  const full = stats(b);
  const profile = (fight_props, guids = ["1"]) =>
    profileStats(
      { avatar_id: b.avatar_id, equip_guids: guids, fight_props },
      { collections: {} },
      catalog(),
      b,
    );
  const raw = Object.freeze({
    2001: stats(build(120))[2001],
    28: 0,
    20: 0.123,
  });
  const fixed = profile(raw);
  near(fixed[2001], full[2001]);
  near(fixed[28], full[28]);
  assert.equal(fixed[20], raw[20]);
  assert.deepEqual(profile(fixed), fixed);
  near(profile({ ...raw, 2001: full[2001] })[28], full[28]);
  assert.equal(profile({ ...raw, 2001: 999 })[28], 0);
  assert.equal(profile({ ...raw, 28: 30 })[28], 30);
  assert.equal(profile(raw, ["1", "2"]), raw);
});

test("existing Hydro, skill-only, HP-conditional and party effects stay untouched", () => {
  const b = build(25),
    raw = { 42: 0.666 };
  const v = { avatar_id: b.avatar_id, equip_guids: ["1"], fight_props: raw };
  assert.deepEqual(
    profileStats(v, { collections: {} }, catalog({ WATER_ADD_HURT: 0.466 }), b),
    raw,
  );
  for (const id of [46, 60, 73, 87, 91, 96])
    assert.deepEqual(activeBonuses(build(id, 6)), []);
});
