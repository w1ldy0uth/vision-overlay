import React, { useEffect, useRef, useState } from "react";
import { tr, uiLocale } from "./i18n.mjs";
import { ItemIcon } from "./InventoryViews";
import { LevelTarget } from "./LevelTarget";
import type { ProfileData, Row } from "./api";
import { catalogGoalValues, maximumWeaponLevel } from "./goal-targets.mjs";
import {
  artifactSet,
  artifactStats,
  equipmentStatName,
  equipmentStatValue,
  weaponDetails,
} from "./equipment-details.mjs";
import { slots, snapshotItem } from "./calculator.mjs";

import { ArtifactEditor } from "./ArtifactEditor";
import { customArtifacts, editableArtifact } from "./artifact-builder.mjs";

type Level = { level: number; ascension: number };
type Weapon = Level & { item_id: number; refinement: number; guid?: string };
export type Artifact = {
  item_id: number;
  level: number;
  main_prop_id: number;
  append_prop_ids: number[];
  guid?: string;
};
export type Build = Level & {
  avatar_id: number;
  skill_depot_id: number;
  constellation: number;
  skill_levels: Record<string, number>;
  traveler?: {
    sumeru: boolean;
    training: number;
    resonances: string[];
    moon: boolean;
  };
  weapon: Weapon | null;
  artifacts: Record<string, Artifact>;
};
type Props = {
  catalog: any;
  data: ProfileData;
  build: Build;
  update: (b: Build) => void;
};
const labels: Record<string, string> = {
  weapon: tr("Оружие"),
  EQUIP_BRACER: tr("Цветок жизни"),
  EQUIP_NECKLACE: tr("Перо смерти"),
  EQUIP_SHOES: tr("Пески времени"),
  EQUIP_RING: tr("Кубок пространства"),
  EQUIP_DRESS: tr("Корона разума"),
};
function describe(p: any) {
  return equipmentStatName(p.type) + " " + equipmentStatValue(p);
}
function description(v: any, catalog: any) {
  if (v.refinement)
    return weaponDetails(v, catalog)?.props.map(describe).join(" · ");
  const { main, substats } = artifactStats(v, catalog);
  return [main, ...substats].filter(Boolean).map(describe).join(" · ");
}

export function BuildGear(props: Props) {
  const { catalog, build: b, update } = props;
  const [slot, pick] = useState("");
  const w = b.weapon;
  const info = w && weaponDetails(w, catalog);
  const sets = new Map<
    number,
    { name: string; bonuses: any[]; count: number }
  >();
  for (const a of Object.values(b.artifacts)) {
    const set = artifactSet(a, catalog);
    if (set)
      sets.set(set.id, { ...set, count: (sets.get(set.id)?.count ?? 0) + 1 });
  }
  function change(key: string, item: Weapon | Artifact | null) {
    if (key === "weapon") update({ ...b, weapon: item as Weapon | null });
    else {
      const artifacts = { ...b.artifacts };
      if (item) artifacts[key] = item as Artifact;
      else delete artifacts[key];
      update({ ...b, artifacts });
    }
  }
  function choose(key: string, v: Weapon | Artifact | null) {
    return (
      <div className="build-gear-row">
        <button className="build-choice" onClick={() => pick(key)}>
          <ItemIcon
            icon={v ? catalog.items[v.item_id]?.icon : undefined}
            fallback="＋"
            rarity={v ? catalog.rarities[v.item_id] : 0}
          />
          <span>
            <small>
              {labels[key]}
              {v ? " · " + tr("Ур. ") + v.level : ""}
            </small>
            <strong>{v ? catalog.names[v.item_id] : tr("Выбрать")}</strong>
            {v && <span>{description(v, catalog)}</span>}
          </span>
        </button>
        {v && (
          <button
            aria-label={tr("Снять · {0}", labels[key])}
            onClick={() => change(key, null)}
          >
            ×
          </button>
        )}
      </div>
    );
  }
  return (
    <>
      <section className="panel build-card">
        <h3>{tr("Оружие")}</h3>
        {choose("weapon", w)}
        {w && (
          <div className="build-bar">
            <LevelTarget
              value={w}
              max={maximumWeaponLevel({ values: w }, catalog)}
              onChange={(target) => change("weapon", { ...w, ...target })}
            />
            {info?.hasEffect && (
              <label>
                {tr("Пробуждение")}{" "}
                <select
                  value={w.refinement}
                  onChange={(e) =>
                    change("weapon", {
                      ...w,
                      refinement: Number(e.target.value),
                    })
                  }
                >
                  {[1, 2, 3, 4, 5].map((n) => (
                    <option key={n} value={n}>
                      R{n}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
        )}
        {info?.effect && (
          <details>
            <summary>{info.effect.name}</summary>
            <p>{info.effect.description}</p>
          </details>
        )}
      </section>
      <section className="panel build-card">
        <h3>{tr("Артефакты")}</h3>
        {slots.map((key) => (
          <div key={key}>{choose(key, b.artifacts[key])}</div>
        ))}
        {[...sets.entries()].map(([id, set]) => (
          <div key={id}>
            <strong>
              {set.name} × {set.count}
            </strong>
            {set.bonuses
              .filter((bonus) => bonus.pieces <= set.count)
              .map((bonus) => (
                <small className="build-set" key={bonus.pieces}>
                  {bonus.pieces} · {bonus.description}
                </small>
              ))}
          </div>
        ))}
      </section>
      {slot && (
        <GearPicker
          {...props}
          slot={slot}
          close={() => pick("")}
          select={(item) => {
            change(slot, item);
            pick("");
          }}
        />
      )}
    </>
  );
}

function GearPicker({
  slot,
  close,
  select,
  build,
  catalog,
  data,
}: Props & {
  slot: string;
  close: () => void;
  select: (v: Weapon | Artifact) => void;
}) {
  const weapon = slot === "weapon";
  const dialog = useRef<HTMLDialogElement>(null);
  const [search, query] = useState("");
  const [manual, setManual] = useState(false);
  const [filter, setFilter] = useState(0);
  const [draft, edit] = useState<Artifact | null>(() =>
    build.artifacts[slot]
      ? editableArtifact(build.artifacts[slot], catalog)
      : null,
  );
  useEffect(() => {
    dialog.current?.scrollTo(0, 0);
  }, [!!draft, manual, filter, search]);
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  const type = catalog.avatarMetadata[build.avatar_id].weaponType;
  const items = catalog.items;
  const compatible = (id: number) =>
    weapon ? items[id]?.weaponType === type : items[id]?.equipType === slot;

  const entries: { item: Weapon | Artifact; owner?: Row }[] = [];
  if (!draft && !manual) {
    const characters = data.collections.characters ?? [];
    for (const row of data.collections[weapon ? "weapons" : "artifacts"] ??
      []) {
      if (!compatible(row.values.item_id)) continue;
      entries.push({
        item: snapshotItem(row) as Weapon | Artifact,
        owner: characters.find((c) =>
          c.values.equip_guids?.includes(row.entity_key),
        ),
      });
    }
  } else if (weapon) {
    for (const id of Object.keys(catalog.equipmentDetails.weapons)) {
      if (
        !compatible(Number(id)) ||
        !catalogGoalValues("weapons", "catalog-weapon:" + id, catalog)
      )
        continue;
      entries.push({
        item: { item_id: Number(id), level: 1, ascension: 0, refinement: 1 },
      });
    }
  } else if (!draft) {
    for (const item of customArtifacts(slot, catalog, filter))
      entries.push({ item });
  }
  const rarity = (id: number) => catalog.rarities[id] ?? items[id]?.rarity ?? 0;
  const title = (id: number) => catalog.names[id] ?? String(id);
  const matches = entries
    .filter(({ item, owner }) =>
      [
        title(item.item_id),
        artifactSet(item, catalog)?.name,
        catalog.avatarNames[owner?.values.avatar_id],
      ]
        .join(" ")
        .toLocaleLowerCase(uiLocale)
        .includes(search.trim().toLocaleLowerCase(uiLocale)),
    )
    .sort(
      ({ item: a }, { item: b }) =>
        rarity(b.item_id) - rarity(a.item_id) ||
        b.level - a.level ||
        title(a.item_id).localeCompare(title(b.item_id), uiLocale),
    );
  return (
    <dialog
      ref={dialog}
      className="goal-picker"
      aria-label={labels[slot]}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      {draft ? (
        <ArtifactEditor
          item={draft}
          catalog={catalog}
          set={edit}
          close={close}
          select={select}
          back={() => edit(null)}
        />
      ) : (
        <>
          <div className="goal-picker-toolbar">
            <div className="goal-picker-heading">
              <h2>{labels[slot]}</h2>
              <button aria-label={tr("Закрыть")} onClick={close}>
                ×
              </button>
            </div>
            <div className="goal-picker-tabs">
              <button aria-pressed={!manual} onClick={() => setManual(false)}>
                {tr("Инвентарь")}
              </button>
              <button aria-pressed={manual} onClick={() => setManual(true)}>
                {weapon ? tr("Справочник") : tr("Свой артефакт")}
              </button>
            </div>
            <div className="goal-picker-filters">
              <input
                autoFocus
                aria-label={tr("Поиск по названию")}
                placeholder={tr("Название, комплект или персонаж…")}
                value={search}
                onChange={(e) => query(e.target.value)}
              />
              {manual && !weapon && (
                <select
                  aria-label={tr("Редкость")}
                  value={filter}
                  onChange={(e) => setFilter(+e.target.value)}
                >
                  <option value={0}>{tr("Любая редкость")}</option>
                  {[5, 4, 3, 2, 1].map((n) => (
                    <option key={n} value={n}>
                      {n}★
                    </option>
                  ))}
                </select>
              )}
            </div>
          </div>
          {!matches.length && <p>{tr("Ничего не найдено.")}</p>}
          <div className="build-gear-options">
            {matches.map(({ item: v, owner }) => (
              <button
                key={v.guid ?? v.item_id}
                className="build-choice"
                onClick={() =>
                  weapon
                    ? select(v)
                    : edit(editableArtifact(v as Artifact, catalog))
                }
              >
                <ItemIcon
                  rarity={rarity(v.item_id)}
                  icon={items[v.item_id].icon}
                />
                <span>
                  <strong>{title(v.item_id)}</strong>
                  <small>
                    {weapon
                      ? "R" + (v as Weapon).refinement
                      : artifactSet(v, catalog)?.name}{" "}
                    · {!weapon && rarity(v.item_id) + "★ · "}
                    {tr("Ур. ")}
                    {v.level}
                    {owner
                      ? " · " + catalog.avatarNames[owner.values.avatar_id]
                      : ""}
                  </small>
                  {!manual && <span>{description(v, catalog)}</span>}
                </span>
              </button>
            ))}
          </div>
        </>
      )}
    </dialog>
  );
}
