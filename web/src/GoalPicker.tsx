import { useViewFilters } from "./useViewFilters";
import { gameText, tr, uiLocale } from "./i18n.mjs";
import { useEffect, useRef } from "react";
import { CharacterGrid, elements } from "./CharacterGrid";
import { InventoryGrid } from "./InventoryViews";
import { characterElement } from "./characters.mjs";
import { itemSubtype, subtypeOptions } from "./inventory.mjs";
import { characterLevel } from "./model.mjs";
import avatarRarities from "./data/wish-avatar-rarities.json";
import type { Row } from "./api";

export type GoalChoice = Row & { collection: "characters" | "weapons" };

function rarityOf(row: GoalChoice, catalog: any): number {
  const { avatar_id, item_id } = row.values;
  if (row.collection === "weapons") {
    return Number(catalog.rarities[item_id] ?? catalog.items?.[item_id]?.rarity ?? 0);
  }
  const quality = catalog.avatarMetadata?.[avatar_id]?.qualityType;
  if (quality === "QUALITY_PURPLE") return 4;
  if (quality === "QUALITY_ORANGE" || quality === "QUALITY_ORANGE_SP") return 5;
  return Number((avatarRarities.rows as Record<string, number>)[avatar_id] ?? 0);
}

export function GoalPicker({ profile, choices, catalog, characters, name, onSelect, onClose }: {
  profile: string;
  choices: GoalChoice[];
  catalog: any;
  characters: Row[];
  name: (values: Row["values"]) => string;
  onSelect: (row: GoalChoice) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [{collection}, updateTab] = useViewFilters(profile+".picker", {collection:"characters"});
  const [{search,sort,type,rarity}, update] = useViewFilters(profile+".picker."+collection,
    {search:"",sort:"name",type:"",rarity:""});
  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  const isCharacter = collection === "characters";
  const items = catalog.items ?? {};
  const candidates = choices.filter(row => row.collection === collection);
  const typeOptions = isCharacter ? Object.entries(elements).map(([id, [label]]) => [id, label]) :
    subtypeOptions(candidates, items).map(([label]: [string, number]) => [label, label]);
  const rarityOptions = [...new Set(candidates.map(row => rarityOf(row, catalog)))].filter(Boolean).sort((a, b) => b - a);
  const level = (row: GoalChoice) => isCharacter ? characterLevel(row.values) : Number(row.values.level ?? 0);
  const needle = search.trim().toLocaleLowerCase(uiLocale);
  const rows = candidates.filter(row =>
    name(row.values).toLocaleLowerCase(uiLocale).includes(needle) &&
    (!type || (isCharacter ? characterElement(row.values, catalog) : itemSubtype(row, items)) === type) &&
    (!rarity || rarityOf(row, catalog) === Number(rarity))
  ).sort((a, b) => Number(!!a.unowned) - Number(!!b.unowned) ||
    (sort === "level" ? level(b) - level(a) : 0) || name(a.values).localeCompare(name(b.values), uiLocale));

  return <dialog ref={dialog} className="goal-picker" aria-labelledby="goal-picker-title"
    onCancel={e => { e.preventDefault(); onClose(); }}>
    <div className="goal-picker-toolbar">
      <div className="goal-picker-heading">
        <h2 id="goal-picker-title">{tr("Добавить цель")}</h2>
        <button type="button" aria-label={tr("Закрыть выбор цели")} onClick={onClose}>×</button>
      </div>
      <div className="goal-picker-tabs" aria-label={tr("Виды целей")}>
        {(["characters", "weapons"] as const).map(id => <button key={id} type="button"
          aria-pressed={collection === id}
          onClick={() => updateTab({collection:id})}>
          {id === "characters" ? tr("Персонажи") : tr("Оружие")}
        </button>)}
      </div>
      <div className="goal-picker-filters">
        <input aria-label={tr("Поиск по названию")} placeholder={tr("Поиск по названию")} autoFocus value={search} onChange={e => update({search:e.target.value})} />
        <select aria-label={tr("Сортировка")} value={sort} onChange={e => update({sort:e.target.value})}>
          <option value="name">{tr("По названию")}</option><option value="level">{tr("По уровню")}</option>
        </select>
        <select aria-label={isCharacter ? tr("Стихия") : tr("Тип оружия")} value={type} onChange={e => update({type:e.target.value})}>
          <option value="">{isCharacter ? tr("Все стихии") : tr("Все типы")}</option>
          {type && !typeOptions.some(([id])=>id===type) && <option value={type}>{gameText(tr(type))} · 0</option>}
          {typeOptions.map(([id, label]) => <option key={id} value={id}>{gameText(tr(label))}</option>)}
        </select>
        <select aria-label={tr("Редкость")} value={rarity} onChange={e => update({rarity:e.target.value})}>
          <option value="">{tr("Любая редкость")}</option>
          {rarity && !rarityOptions.includes(Number(rarity)) && <option value={rarity}>{rarity} ★ · 0</option>}
          {rarityOptions.map(value => <option key={value} value={value}>{value} ★</option>)}
        </select>
      </div>
    </div>
    {!rows.length ? <p role="status">{candidates.length ? tr("Ничего не найдено.") : tr("Нет доступных целей.")}</p> :
      isCharacter ? <CharacterGrid rows={rows} catalog={catalog} name={name} favorites={[]} onSelect={onSelect} rarity={(row: GoalChoice) => rarityOf(row, catalog)} /> :
        <InventoryGrid rows={rows.map(row => ({ ...row, source_collection: "weapons" }))} items={items}
          rarities={catalog.rarities} characters={characters} avatarIcons={catalog.avatarIcons ?? {}} name={name}
          onSelect={row => onSelect({ ...row, collection: "weapons" })} />}
  </dialog>;
}
