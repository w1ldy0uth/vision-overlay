import React, { useEffect, useMemo, useState } from "react";
import { get, type Row, type ProfileData } from "./api";
import { tr, uiLocale } from "./i18n.mjs";
import { characterGallery, matchesCharacterElements } from "./characters.mjs";
import {
  CharacterGrid,
  CharacterElementFilters,
  elements,
} from "./CharacterGrid";
import { stats } from "./CharacterDetails";
import { activeBonuses } from "./character-bonuses.mjs";
import { TooltipButton } from "./TooltipButton";
import { LevelTarget } from "./LevelTarget";
import { ItemIcon } from "./InventoryViews";
import { useViewFilters } from "./useViewFilters";
import { progressionReference } from "./progression.mjs";
import { talentLevels } from "./talents.mjs";
import {
  buildFor,
  calculateStats,
  profileStats,
  displayFlatStat,
  talentMax,
  withLevel,
} from "./calculator.mjs";
import { BuildGear, type Build } from "./BuildGear";
import {
  isTraveler,
  supportsBlade,
  resonanceProps,
  iceMastery,
} from "./traveler-bonuses.mjs";
import "./calculator.css";

type Saved = { id: string; revision: number; name: string; build: Build };
type Props = { data: ProfileData; catalog: any };
type Draft = { saved?: Saved; name: string; build?: Build; initial?: Build };
const numbers = (n: number) => Array.from({ length: n }, (_, i) => i + 1);

// Stored JSON may order the gear slots and other keys differently from a fresh draft.
function buildKey(build?: Build) {
  return JSON.stringify(build, (_, value) =>
    value && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(
          Object.keys(value)
            .sort()
            .map((key) => [key, value[key]]),
        )
      : value,
  );
}

export function Calculator({ data, catalog }: Props) {
  const url = "/api/v1/profiles/" + data.profile_id + "/builds";
  const [list, setList] = useState<Saved[] | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  const characters: Row[] = useMemo(
    () => characterGallery(data.collections.characters ?? [], catalog),
    [data, catalog],
  );
  useEffect(() => {
    const controller = new AbortController();
    get<{ builds: Saved[] }>(url, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setList(result.builds);
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setError(tr("Не удалось загрузить билды."));
      });
    return () => controller.abort();
  }, [url, reload]);
  function open(next: Draft | null) {
    setError("");
    setConfirm("");
    if (
      next?.build &&
      isTraveler(next.build.avatar_id) &&
      !next.build.traveler
    ) {
      const avatar = next.build.avatar_id;
      const character = characters.find((r) => r.values.avatar_id === avatar);
      if (character)
        next = {
          ...next,
          build: {
            ...next.build,
            traveler: (buildFor(character, data, catalog) as Build).traveler,
          },
        };
    }
    setDraft(next);
    window.scrollTo(0, 0);
  }
  async function write(body: object, deleting = false) {
    setBusy(true);
    setError("");
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Vision-Control": "1",
        },
        body: JSON.stringify(body),
      });
      if (!response.ok) throw Error();
      const saved = await response.json();
      setList((old) =>
        deleting
          ? old!.filter((s) => s.id !== saved.deleted)
          : [saved, ...old!.filter((s) => s.id !== saved.id)],
      );
      open(null);
    } catch {
      setError(
        tr(
          "Не удалось изменить билд. Проверьте подключение и актуальность версии билда.",
        ),
      );
    } finally {
      setBusy(false);
    }
  }
  const b = draft?.build;
  const row = characters.find((r) => r.values.avatar_id === b?.avatar_id);
  const equipped = row
    ? (buildFor(row, data, catalog, true) as Build)
    : undefined;
  const bare = row ? (buildFor(row, data, catalog, false) as Build) : undefined;
  const key = buildKey(b);
  const dirty = b && key !== buildKey(draft?.initial) && key !== buildKey(bare);
  const notice = error && (
    <div className="banner error" role="alert">
      {error}{" "}
      <button
        onClick={() => {
          setError("");
          setReload((n) => n + 1);
        }}
      >
        {tr("Обновить список")}
      </button>
    </div>
  );
  if (!catalog.avatarMetadata || !catalog.equipmentDetails)
    return <p>{tr("Загрузка справочника…")}</p>;
  if (!draft)
    return (
      <div className="calculator">
        <div className="build-bar">
          <button
            className="build-primary"
            disabled={!list || busy}
            onClick={() => open({ name: "" })}
          >
            ＋ {tr("Добавить билд")}
          </button>
        </div>
        {notice}
        {list?.length === 0 && (
          <div className="panel build-empty">
            <strong>{tr("Сохранённых билдов пока нет")}</strong>
            <p>{tr("Выберите персонажа и сравните варианты экипировки.")}</p>
          </div>
        )}
        <div className="build-list">
          {list?.map((s) => (
            <article key={s.id} className="panel build-card">
              <div className="build-ident">
                <ItemIcon icon={catalog.avatarIcons[s.build.avatar_id]} />
                <div>
                  <h3>{s.name}</h3>
                  <span>
                    {catalog.avatarNames[s.build.avatar_id]} · {tr("Ур. ")}
                    {s.build.level} · C{s.build.constellation}
                  </span>
                </div>
              </div>
              {confirm === s.id ? (
                <div role="alert">
                  <p>{tr("Удалить билд «{0}»?", s.name)}</p>
                  <div className="build-bar">
                    <button disabled={busy} onClick={() => setConfirm("")}>
                      {tr("Отмена")}
                    </button>
                    <button
                      disabled={busy}
                      className="build-delete"
                      onClick={() =>
                        void write(
                          { id: s.id, revision: s.revision, delete: true },
                          true,
                        )
                      }
                    >
                      {tr("Удалить")}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="build-bar">
                  <button
                    disabled={busy}
                    onClick={() =>
                      open({ saved: s, name: s.name, build: s.build })
                    }
                  >
                    {tr("Изменить")}
                  </button>
                  <button
                    disabled={busy}
                    className="build-delete"
                    onClick={() => setConfirm(s.id)}
                  >
                    {tr("Удалить")}
                  </button>
                </div>
              )}
            </article>
          ))}
        </div>
      </div>
    );
  const update = (build: Build) => setDraft({ ...draft, build });
  return (
    <div className="calculator">
      <div className="build-bar build-actions">
        <button disabled={busy} onClick={() => open(null)}>
          ‹ {tr("Мои билды")}
        </button>
        <input
          maxLength={80}
          aria-label={tr("Название билда")}
          placeholder={tr("Название билда")}
          value={draft.name}
          onChange={(e) => setDraft({ ...draft, name: e.target.value })}
        />
        <button disabled={busy || !dirty} onClick={() => bare && update(bare)}>
          {tr("Очистить")}
        </button>
        <button
          className="build-primary"
          disabled={busy || !b || !draft.name.trim()}
          onClick={() =>
            void write({
              id: draft.saved?.id,
              revision: draft.saved?.revision,
              name: draft.name.trim(),
              build: b,
            })
          }
        >
          {tr("Сохранить")}
        </button>
      </div>
      {notice}
      {!b ? (
        <CharacterPicker
          characters={characters}
          catalog={catalog}
          profile={data.profile_id}
          choose={(r) => {
            const build = buildFor(r, data, catalog, true) as Build;
            open({
              ...draft,
              name: draft.name.trim() || catalog.avatarNames[build.avatar_id],
              build,
              initial: build,
            });
          }}
        />
      ) : (
        <div className="build-layout">
          <div className="build-settings">
            <div className="panel build-card">
              <div className="build-bar">
                <div className="build-ident">
                  <ItemIcon icon={catalog.avatarIcons[b.avatar_id]} />
                  <div>
                    <h2>{catalog.avatarNames[b.avatar_id]}</h2>
                    <small>
                      {row?.unowned ? tr("Не получен") : tr("Получен")}
                    </small>
                  </div>
                </div>
                <button
                  onClick={() =>
                    open({
                      ...draft,
                      build: undefined,
                      name:
                        draft.name === catalog.avatarNames[b.avatar_id]
                          ? ""
                          : draft.name,
                    })
                  }
                >
                  {tr("Сменить персонажа")}
                </button>
              </div>
              {row && !row.unowned && (
                <div className="goal-picker-tabs">
                  <button
                    disabled={!equipped}
                    onClick={() => equipped && update(equipped)}
                  >
                    {tr("Текущая экипировка")}
                  </button>
                  <button onClick={() => bare && update(bare)}>
                    {tr("С нуля")}
                  </button>
                </div>
              )}
              <div className="build-bar">
                <LevelTarget
                  value={b}
                  max={100}
                  onChange={(target) =>
                    update(withLevel(b, target, catalog) as Build)
                  }
                />
                <label>
                  {tr("Созвездие")}{" "}
                  <select
                    value={b.constellation}
                    onChange={(e) =>
                      update({ ...b, constellation: Number(e.target.value) })
                    }
                  >
                    {[0, ...numbers(6)].map((n) => (
                      <option key={n} value={n}>
                        C{n}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <TravelerDepot
                build={b}
                data={data}
                catalog={catalog}
                update={update}
              />
              {b.traveler && (
                <TravelerBonuses build={b} catalog={catalog} update={update} />
              )}
            </div>
            <Talents build={b} catalog={catalog} update={update} />
            <BuildGear
              key={b.avatar_id}
              build={b}
              catalog={catalog}
              data={data}
              update={update}
            />
          </div>
          <Preview
            build={b}
            catalog={catalog}
            current={
              row
                ? profileStats(row.values, data, catalog, equipped)
                : undefined
            }
          />
        </div>
      )}
    </div>
  );
}

function CharacterPicker({
  profile,
  characters,
  catalog,
  choose,
}: {
  profile: string;
  characters: Row[];
  catalog: any;
  choose: (r: Row) => void;
}) {
  const [{ search, selected }, update] = useViewFilters(
    profile + ".builds.avatars",
    { search: "", selected: [] as string[] },
  );
  const rows = characters
    .filter(
      (r) =>
        matchesCharacterElements(r, catalog, selected) &&
        catalog.avatarNames[r.values.avatar_id]
          ?.toLocaleLowerCase(uiLocale)
          .includes(search.trim().toLocaleLowerCase(uiLocale)),
    )
    .sort(
      (a, b) =>
        Number(!!a.unowned) - Number(!!b.unowned) ||
        catalog.avatarNames[a.values.avatar_id].localeCompare(
          catalog.avatarNames[b.values.avatar_id],
          uiLocale,
        ),
    );
  return (
    <section className="panel">
      <div className="toolbar">
        <input
          placeholder={tr("Выберите персонажа")}
          aria-label={tr("Поиск персонажа")}
          value={search}
          onChange={(e) => update({ search: e.target.value })}
        />
        <CharacterElementFilters
          selected={selected}
          onChange={(selected) => update({ selected })}
        />
      </div>
      {!rows.length && (
        <p className="build-empty">{tr("Ничего не найдено.")}</p>
      )}
      <CharacterGrid
        rows={rows}
        name={(v: any) => catalog.avatarNames[v.avatar_id]}
        catalog={catalog}
        favorites={[]}
        onSelect={choose}
        rarity={(r: Row) =>
          catalog.avatarMetadata[r.values.avatar_id]?.qualityType ===
          "QUALITY_PURPLE"
            ? 4
            : 5
        }
      />
    </section>
  );
}

type Controls = { build: Build; catalog: any; update: (b: Build) => void };

function TravelerBonuses({ build: b, update, catalog }: Controls) {
  const t = b.traveler!;
  const set = (change: Partial<typeof t>) =>
    update({ ...b, traveler: { ...t, ...change } });
  const training = [
    tr("Нет"),
    tr("+7 базовой атаки"),
    tr("+7 базовой атаки, +15 МС"),
    tr("+7 базовой атаки, +15 МС, +50 базового HP"),
  ];
  const attack = calculateStats(b, catalog)?.[2001];
  const mastery = attack && iceMastery(b, attack);
  return (
    <details className="traveler-bonuses">
      <summary>
        {tr("Бонусы Путешественника")} · {tr("Стихии")} {t.resonances.length}/7
      </summary>
      <div>
        <label>
          <input
            type="checkbox"
            checked={t.sumeru}
            onChange={() => set({ sumeru: !t.sumeru })}
          />
          {tr("Сумеру · +3 базовой атаки")}
        </label>
        <label>
          {tr("Тренировки со Скирк")}{" "}
          <select
            value={t.training}
            onChange={(e) => set({ training: +e.target.value })}
          >
            {training.map((text, i) => (
              <option key={i} value={i}>
                {text}
              </option>
            ))}
          </select>
        </label>
        <label>
          <input
            type="checkbox"
            checked={t.moon}
            onChange={() => set({ moon: !t.moon })}
          />
          {tr("Дополнительный талант «Истинной луны»")}
        </label>
        <div className="goal-picker-tabs">
          {Object.keys(resonanceProps).map((key) => (
            <button
              key={key}
              aria-pressed={t.resonances.includes(key)}
              onClick={() =>
                set({
                  resonances: Object.keys(resonanceProps).filter((e) =>
                    e === key
                      ? !t.resonances.includes(e)
                      : t.resonances.includes(e),
                  ),
                })
              }
            >
              {elements[key][0]}
            </button>
          ))}
        </div>
        <small>
          {tr(
            "Отметьте все освоенные стихии. Текущая стихия выбирается отдельно.",
          )}
        </small>
        {supportsBlade(b.weapon) && (
          <small>
            {tr("Клинок озарения · +{0}% крит. урона", 6 * t.resonances.length)}
          </small>
        )}
        {!!mastery && (
          <small>
            {tr(
              "Прозрачный лёд · +{0} МС",
              mastery.toLocaleString(uiLocale, { maximumFractionDigits: 2 }),
            )}
          </small>
        )}
      </div>
    </details>
  );
}

function TravelerDepot({
  build: b,
  data,
  catalog,
  update,
}: Controls & { data: ProfileData }) {
  const options = (
    catalog.avatarMetadata[b.avatar_id]?.skillDepotIds ?? []
  ).flatMap((id: number) => {
    const key =
      catalog.skillMetadata[catalog.skillDepots[id]?.energySkill]?.element;
    return elements[key] ? [{ id, label: elements[key][0] }] : [];
  });
  if (options.length < 2) return null;
  return (
    <label>
      {tr("Стихия")}{" "}
      <select
        value={b.skill_depot_id}
        onChange={(e) => {
          const id = Number(e.target.value);
          const v = [
            ...(data.collections.characters ?? []),
            ...(data.collections.traveler_depots ?? []),
          ].find(
            (r) =>
              r.values.avatar_id === b.avatar_id &&
              r.values.skill_depot_id === id,
          )?.values;
          const next = {
            ...b,
            skill_depot_id: id,
            skill_levels: v?.skill_levels ?? {},
            constellation: v?.talent_ids?.length ?? 0,
          };
          update(
            withLevel(
              next,
              { level: b.level, ascension: b.ascension },
              catalog,
            ) as Build,
          );
        }}
      >
        {!options.some((o: any) => o.id === b.skill_depot_id) && (
          <option value={b.skill_depot_id}>{tr("Без стихии")}</option>
        )}
        {options.map((o: any) => (
          <option key={o.id} value={o.id}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

function Talents({ build: b, catalog, update }: Controls) {
  const talent_ids = (
    catalog.skillDepots[b.skill_depot_id]?.talents ?? []
  ).slice(0, b.constellation);
  const levels = talentLevels({ ...b, talent_ids }, catalog);
  return (
    <section className="panel build-card">
      <h3>{tr("Таланты")}</h3>
      {progressionReference(b, catalog)?.talents.map((t: any) => {
        const id = t.skillId,
          bonus = levels.find((l) => l.id === id)?.bonus ?? 0;
        const skill = catalog.characterDetails.skills[id];
        return (
          <label className="build-talent" key={id}>
            <ItemIcon icon={skill?.icon} />
            <span title={skill?.description}>
              {skill?.name ?? catalog.skillNames[id]}
            </span>
            <select
              value={b.skill_levels[id]}
              onChange={(e) =>
                update({
                  ...b,
                  skill_levels: {
                    ...b.skill_levels,
                    [id]: Number(e.target.value),
                  },
                })
              }
            >
              {numbers(talentMax(t, b.ascension)).map((n) => (
                <option key={n} value={n}>
                  {n}
                  {bonus ? " + " + bonus : ""}
                </option>
              ))}
            </select>
          </label>
        );
      })}
      <small>
        {tr(
          "Уровни талантов зависят от возвышения. Бонусы созвездий показаны отдельно.",
        )}
      </small>
    </section>
  );
}

function Preview({
  build,
  catalog,
  current,
}: {
  build: Build;
  catalog: any;
  current?: Record<string, number>;
}) {
  const values = calculateStats(build, catalog) as Record<
    string,
    number
  > | null;
  const bonuses = activeBonuses(build)
    .map(({ id, constellation }) => ({
      id,
      constellation,
      entry:
        catalog.characterDetails?.[
          constellation ? "constellations" : "passives"
        ]?.[id],
    }))
    .filter((bonus) => bonus.entry?.name);
  const format = (n: number | undefined, p: boolean, id: string) =>
    n == null
      ? "—"
      : p
        ? (Math.round(n * 1e6) / 1e4).toLocaleString(uiLocale, {
            minimumFractionDigits: 1,
            maximumFractionDigits: 1,
          }) + "%"
        : displayFlatStat(id, n).toLocaleString(uiLocale);
  return (
    <aside
      className="panel build-card build-preview"
      aria-label={tr("Итоговые характеристики")}
    >
      <h3>{tr("Итоговые характеристики")}</h3>
      {!values ? (
        <p>{tr("Для расчёта не хватает данных в справочнике.")}</p>
      ) : (
        <>
          {bonuses.length > 0 && (
            <div className="build-bonuses">
              <strong>{tr("Учтённые бонусы")}</strong>
              {bonuses.map(({ id, constellation, entry }) => (
                <TooltipButton key={id} entry={entry} className="build-bonus">
                  {constellation ? "C" + constellation + " · " : ""}
                  {entry.name}
                </TooltipButton>
              ))}
            </div>
          )}
          {stats.map(([group, fields], index) => (
            <section key={group}>
              <div className="build-stat build-stat-head">
                <strong>{group}</strong>
                <span>{index === 0 && current ? tr("Профиль") : ""}</span>
                <span>{index === 0 ? tr("Билд") : ""}</span>
              </div>
              {fields.map(([id, label, percent]) => {
                const before = current?.[id],
                  after = values[id];
                const differs =
                  before != null &&
                  format(before, percent, id) !== format(after, percent, id);
                return (
                  <div key={id} className="build-stat">
                    <span>{label}</span>
                    <span>{current ? format(before, percent, id) : ""}</span>
                    <b
                      className={
                        differs
                          ? before! < after
                            ? "build-up"
                            : "build-down"
                          : ""
                      }
                    >
                      {format(after, percent, id)}
                    </b>
                  </div>
                );
              })}
            </section>
          ))}
        </>
      )}
      <small>
        {tr(
          "Учтены рост персонажа, экипировка и постоянные личные бонусы. Эффекты состава отряда, временные усиления и бонусы к отдельным атакам исключены.",
        )}
      </small>
    </aside>
  );
}
