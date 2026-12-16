import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { guideBlocks, guideRecommendation } from "../src/guide-markdown.mjs";

const root = new URL("../src/data/character-guides/", import.meta.url);
const english = new URL("en/", root);
const markdown = directory => readdirSync(directory).filter(file => file.endsWith(".md")).sort();
const heading = new Map([
  ["Роль и особенности", "Role and Playstyle"], ["Сборка", "Build"],
  ["Таланты", "Talents"], ["Оружие", "Weapons"], ["Артефакты", "Artifacts"],
  ["Характеристики", "Stats"], ["Отряды", "Teams"], ["Источники", "Sources"],
  ["Анемо", "Anemo"], ["Гео", "Geo"], ["Электро", "Electro"], ["Дендро", "Dendro"],
  ["Гидро", "Hydro"], ["Пиро", "Pyro"], ["Крио", "Cryo"],
]);
const urls = text => [...text.matchAll(/\]\((https:\/\/[^\s()]+)\)/g)].map(match => match[1]);
const numbers = text => (text
  .replace(/(?<=\d)[ ,\u00a0](?=\d{3}(?!\d))/g, "")
  .match(/\d+(?:[.,]\d+)?%?/g) ?? []).map(value => value.replace(",", ".")).sort();
const structure = (blocks, translate) => blocks.map(block => {
  if (block.kind === "heading") {
    return [block.kind, block.level, translate ? heading.get(block.text) : block.text];
  }
  if (block.kind === "list") return [block.kind, block.ordered, block.items.length];
  return [block.kind];
});

test("every Russian guide has an English counterpart with the same sections, list rows and sources", () => {
  const files = markdown(root);
  assert.equal(files.length, 125);
  assert.equal(new Set(files.map(file => file.split("-")[0])).size, files.length, "duplicate guide ID");
  assert.deepEqual(markdown(english), files);
  for (const file of files) {
    const original = readFileSync(new URL(file, root), "utf8");
    const translated = readFileSync(new URL(file, english), "utf8");
    assert.doesNotMatch(translated, /\p{Script=Cyrillic}|�|⁇/u, file);
    assert.deepEqual(urls(translated), urls(original), file);
    assert.deepEqual(numbers(translated), numbers(original), `${file} numerical values`);
    assert.equal(translated.match(/^<!-- updated: (.+) -->\r?$/m)?.[1], original.match(/^<!-- updated: (.+) -->\r?$/m)?.[1], file);
    const ru = guideBlocks(original);
    const en = guideBlocks(translated);
    assert.deepEqual(structure(en, false), structure(ru, true), file);
    for (const list of en.filter(block => block.kind === "list" &&
      ["Talents", "Weapons", "Artifacts", "Teams"].includes(block.section))) {
      assert(list.items.every(item => guideRecommendation(item)?.description), file);
    }
  }
});
