import test from "node:test";
import assert from "node:assert/strict";
import {
  artifactPlan,
  fillRolls,
  resizeArtifact,
  chooseRoll,
  editableArtifact,
} from "../src/artifact-builder.mjs";
const types = [
  "HP",
  "HP_PERCENT",
  "ATTACK",
  "DEFENSE",
  "CRITICAL",
  "CRITICAL_HURT",
  "ELEMENT_MASTERY",
];
const catalog = {
  mainProps: [{ id: 14001, propDepotId: 4000, propType: "FIGHT_PROP_HP" }],
  affixes: [101, 201, 301, 401, 501].flatMap((depotId) =>
    types.flatMap((name, j) =>
      [1, 2, 3, 4].map((t) => ({
        propType: "FIGHT_PROP_" + name,
        depotId,
        id: depotId * 1000 + j * 10 + t,
        propValue: t,
      })),
    ),
  ),
  items: { 75540: { setId: 15001, equipType: "EQUIP_BRACER", rarity: 5 } },
};
const flower = {
  item_id: 75543,
  level: 20,
  main_prop_id: 14001,
  append_prop_ids: [],
};
test("opening a fourth line costs a level step, then existing lines upgrade", () => {
  for (const start of [3, 4])
    for (let level = 0; level <= 20; level++) {
      const item = resizeArtifact(flower, catalog, { level, start });
      const plan = artifactPlan(item, catalog);
      assert.equal(plan.lines.length, start + Math.floor(level / 4));
      assert.equal(plan.upgrades, Math.max(0, plan.lines.length - 4));
      const filled = fillRolls(item, catalog, () => 0);
      assert.ok(artifactPlan(filled, catalog).complete);
      assert.equal(
        artifactPlan(filled, catalog).lines.filter((l) => l.upgrade).length,
        plan.upgrades,
      );
      if (level === 20) assert.equal(plan.upgrades, start === 3 ? 4 : 5);
    }
});
test("weights exclude the main stat, duplicates and extra rolls", () => {
  const choices = artifactPlan(flower, catalog).lines[0].choices;
  assert.deepEqual(
    choices.map((c) => c.weight),
    [4, 6, 6, 3, 3, 4],
  );
  assert.equal(chooseRoll(flower, catalog, 0, 501001), flower);
  const one = chooseRoll(flower, catalog, 0, 501011);
  assert.equal(chooseRoll(one, catalog, 1, 501011), one);
  const full = fillRolls(one, catalog, () => 0);
  const upgrades = artifactPlan(full, catalog).lines[4].choices;
  assert.deepEqual(
    upgrades.map((c) => c.weight),
    [1, 1, 1, 1],
  );
  assert.equal(chooseRoll(full, catalog, 4, 501051), full);
  assert.equal(chooseRoll(full, catalog, 8, 501011), full);
  const swapped = chooseRoll(full, catalog, 0, 501054);
  assert.deepEqual(swapped.append_prop_ids.slice(4), Array(4).fill(501051));
  assert.equal(full.append_prop_ids[0], 501011);
  assert.ok(artifactPlan(swapped, catalog).complete);
});
test("lower tiers have own level caps, starting counts and pools", () => {
  for (const [id, max, starts] of [
    [60140, 4, [0]],
    [60240, 4, [0, 1]],
    [60341, 12, [1, 2]],
    [57442, 16, [2, 3]],
    [75543, 20, [3, 4]],
  ]) {
    const plan = artifactPlan({ ...flower, item_id: id }, catalog);
    assert.deepEqual(plan.starts, starts);
    assert.equal(plan.max, max);
  }
  const original = { ...fillRolls(flower, catalog, () => 0), guid: "abc" };
  const downgraded = resizeArtifact(original, catalog, { rank: 4 });
  assert.equal(downgraded.level, 16);
  assert.equal(downgraded.guid, undefined);
  assert.ok(
    downgraded.append_prop_ids.every((id) => Math.floor(id / 1000) === 401),
  );
  assert.ok(artifactPlan(downgraded, catalog).complete);
  assert.equal(
    resizeArtifact(downgraded, catalog, { level: 3 }).append_prop_ids.length,
    2,
  );
  assert.equal(original.guid, "abc");
});
test("legacy five-star drafts can be edited with their previous roll tiers", () => {
  const old = {
    ...flower,
    item_id: 75540,
    append_prop_ids: [
      501011, 501013, 501021, 501031, 501041, 501024, 501042, 501023,
    ],
  };
  const restored = editableArtifact(old, catalog);
  assert.equal(restored.item_id, 75543);
  assert.ok(artifactPlan(restored, catalog).complete);
  assert.deepEqual(
    [...old.append_prop_ids].sort(),
    [...restored.append_prop_ids].sort(),
  );
});
