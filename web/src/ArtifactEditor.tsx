import React from "react";
import { tr, uiLocale } from "./i18n.mjs";
import { ItemIcon } from "./InventoryViews";
import {
  artifactStats,
  artifactSet,
  equipmentStatName,
  equipmentStatValue,
} from "./equipment-details.mjs";
import {
  artifactPlan,
  resizeArtifact,
  chooseRoll,
  fillRolls,
} from "./artifact-builder.mjs";
import type { Artifact } from "./BuildGear";

type Roll = { id: number; propType: string; propValue: number };
type Choice = { type: string; values: Roll[]; weight: number };
function stat(type: string) {
  return equipmentStatName(type) + (type.endsWith("_PERCENT") ? " %" : "");
}
function value(roll: Roll) {
  const percent = /PERCENT|CRITICAL|CHARGE_EFFICIENCY/.test(roll.propType);
  return (
    (roll.propValue * (percent ? 100 : 1)).toLocaleString(uiLocale, {
      maximumFractionDigits: 2,
    }) + (percent ? "%" : "")
  );
}

export function ArtifactEditor({
  item,
  catalog,
  set,
  back,
  close,
  select,
}: {
  item: Artifact;
  catalog: any;
  set: (a: Artifact) => void;
  back: () => void;
  close: () => void;
  select: (a: Artifact) => void;
}) {
  const plan = artifactPlan(item, catalog);
  const { main, substats } = artifactStats(item, catalog);
  const resize = (change: Record<string, number>) =>
    set(resizeArtifact(item, catalog, change));
  const ids = item.append_prop_ids;
  const count = Math.max(0, ids.length - 4);
  return (
    <>
      <div className="goal-picker-toolbar">
        <div className="goal-picker-heading">
          <button onClick={back}>‹ {tr("К выбору артефакта")}</button>
          <button aria-label={tr("Закрыть")} onClick={close}>
            ×
          </button>
        </div>
        <div className="build-ident">
          <ItemIcon
            icon={catalog.items[item.item_id]?.icon}
            rarity={catalog.rarities[item.item_id]}
          />
          <div>
            <strong>{catalog.names[item.item_id]}</strong>
            <br />
            <span>{artifactSet(item, catalog)?.name}</span>
          </div>
          {main && (
            <strong className="build-up">
              {equipmentStatName(main.type)} {equipmentStatValue(main)}
            </strong>
          )}
        </div>
      </div>
      {plan ? (
        <>
          <div className="artifact-fields">
            <label>
              {tr("Редкость")}
              <select
                value={plan.rank}
                onChange={(e) => resize({ rank: +e.target.value })}
              >
                {Object.keys(plan.ranks)
                  .reverse()
                  .map((n) => (
                    <option key={n} value={n}>
                      {n}★
                    </option>
                  ))}
              </select>
            </label>
            <label>
              {tr("Уровень")}
              <select
                value={item.level}
                onChange={(e) => resize({ level: +e.target.value })}
              >
                {Array.from({ length: plan.max + 1 }, (_, n) => (
                  <option key={n} value={n}>
                    +{n}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {tr("На старте")}
              <select
                value={plan.start}
                disabled={plan.starts.length === 1}
                onChange={(e) => resize({ start: +e.target.value })}
              >
                {plan.starts.map((n: number) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {tr("Основная характеристика")}
              <select
                value={item.main_prop_id}
                disabled={plan.mains.length === 1}
                onChange={(e) => resize({ main_prop_id: +e.target.value })}
              >
                {plan.mains.map((m: any) => (
                  <option key={m.id} value={m.id}>
                    {stat(m.propType)}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {item.guid && (
            <div className="build-bar artifact-copy">
              <small>
                {tr("В инвентаре предмет останется без изменений.")}
              </small>
            </div>
          )}
          <div className="artifact-summary">
            <div className="build-bar">
              <strong>
                {tr("Сабстаты")} · {substats.length}/
                {Math.min(plan.lines.length, 4)}
              </strong>
              <strong>
                {tr("Улучшения")} · {count}/{plan.upgrades}
              </strong>
            </div>
            <div className="artifact-totals">
              {substats.map((s) => (
                <span key={s.type}>
                  {equipmentStatName(s.type)} <b>{equipmentStatValue(s)}</b>
                </span>
              ))}
            </div>
          </div>
          {plan.lines.length > 0 && (
            <div className="artifact-rolls">
              {plan.lines.map((line: any, i: number) => {
                const group: Choice | undefined = line.current;
                const active = i <= ids.length;
                const currentTier =
                  group?.values.findIndex((a) => a.id === ids[i]) ?? -1;
                const label = line.upgrade
                  ? tr("Усиление")
                  : line.level
                    ? tr("Открытие")
                    : tr("Старт");
                return (
                  <div key={i} className="artifact-roll">
                    <span>
                      <b>+{line.level}</b> {label}
                    </span>
                    <select
                      aria-label={tr("Характеристика шага {0}", i + 1)}
                      value={group?.type ?? ""}
                      disabled={!active}
                      onChange={(e) => {
                        const chosen: Choice = line.choices.find(
                          (c: Choice) => c.type === e.target.value,
                        );
                        set(
                          chooseRoll(
                            item,
                            catalog,
                            i,
                            chosen.values[
                              currentTier < 0
                                ? chosen.values.length - 1
                                : currentTier
                            ].id,
                          ),
                        );
                      }}
                    >
                      <option disabled value="">
                        {tr("Выбрать")}
                      </option>
                      {line.choices.map((c: Choice) => (
                        <option key={c.type} value={c.type}>
                          {stat(c.type)}
                        </option>
                      ))}
                    </select>
                    <div
                      className="artifact-tiers"
                      role="group"
                      aria-label={tr("Величина шага {0}", i + 1)}
                    >
                      {group?.values.map((a, j) => {
                        const relative = Math.round(
                          (100 * a.propValue) /
                            group.values[group.values.length - 1].propValue,
                        );
                        return (
                          <button
                            key={a.id}
                            aria-pressed={currentTier === j}
                            title={tr(
                              "{0}% от максимального значения",
                              relative,
                            )}
                            onClick={() =>
                              set(chooseRoll(item, catalog, i, a.id))
                            }
                          >
                            {value(a)}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </>
      ) : (
        <p>{tr("Для этого предмета доступен только выбор из инвентаря.")}</p>
      )}
      <div className="build-bar artifact-footer">
        {plan && !plan.complete && (
          <button onClick={() => set(fillRolls(item, catalog))}>
            {tr("Заполнить оставшиеся случайно")}
          </button>
        )}
        {plan && ids.length > 0 && (
          <button
            onClick={() =>
              set({ ...item, guid: undefined, append_prop_ids: [] })
            }
          >
            {tr("Сбросить сабстаты")}
          </button>
        )}
        <button
          className="build-primary"
          disabled={!!plan && !plan.complete}
          onClick={() => select(item)}
        >
          {tr("Применить")}
        </button>
      </div>
    </>
  );
}
