import test from "node:test";
import assert from "node:assert/strict";
import { readFilters, saveFilters, expireFilters, lifetime } from "../src/view-filters.mjs";
import { achievementTags } from "../src/achievement-tags.mjs";
import { achievementMatches } from "../src/achievements.mjs";

test("filters expire after the last edit and stay scoped to the profile and tab", () => {
  const storage = {
    getItem(k) { return this[k]; }, setItem(k,v) { this[k]=v; }, removeItem(k) { delete this[k]; },
  };
  Object.defineProperty(globalThis, "localStorage", { value:storage, configurable:true });
  const defaults = {search:"",elements:[],hide:false};
  const filters = {search:"qi",elements:["ice"],hide:true};
  saveFilters("1.characters", filters, 10);
  assert.deepEqual(readFilters("1.characters", defaults, 11), filters);
  assert.deepEqual(readFilters("2.characters", defaults, 11), defaults);
  assert.deepEqual(readFilters("1.guides", defaults, 11), defaults);
  saveFilters("1.characters", filters, 20);
  expireFilters(lifetime+10);
  assert.deepEqual(readFilters("1.characters", defaults, lifetime+11), filters);
  expireFilters(lifetime+20);
  assert.deepEqual(readFilters("1.characters", defaults, lifetime+20), defaults);
  saveFilters("1", {elements:[null],search:4}, 1);
  assert.deepEqual(readFilters("1", defaults, 2), defaults);
  delete globalThis.localStorage;
  saveFilters("1", filters);
  assert.deepEqual(readFilters("1", defaults), defaults);
});

test("achievement tags deduplicate stages and support bilingual quest search", () => {
  const levels = [{id:"81010"},{id:"81010"},{id:"unknown"}];
  assert.deepEqual(achievementTags(levels, "ru"), {kinds:["hidden","world"],quests:["Печать кладбища мечей"]});
  const tags = achievementTags(levels, "en");
  assert.deepEqual(tags.quests, ["Break the Sword Cemetery Seal"]);
  const group = {stages:[{entity_key:"81010",values:{status_code:1}}]};
  assert.ok(achievementMatches(group, {}, "all", "all", "cemetery", tags.quests.join(" ")));
  assert.ok(!achievementMatches(group, {}, "claimed", "all", "cemetery", tags.quests.join(" ")));
  assert.ok(achievementTags([{id:84054}], "en").kinds.includes("commission"));
});
