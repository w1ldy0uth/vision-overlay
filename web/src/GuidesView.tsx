import { useViewFilters } from "./useViewFilters";
import { tr, uiLocale } from "./i18n.mjs";
import { useMemo } from "react";
import { ItemIcon } from "./InventoryViews";
import { guideAvatarId, guideCharacters, guideHref, matchesGuideElements, travelerGuideId, type GuideCatalog } from "./character-guides";
import { CharacterGuideContent } from "./CharacterGuideContent";
import { CharacterElementFilters } from "./CharacterGrid";

export function GuidesView({ profile, catalog, selectedId, catalogError }: {
  profile: string;
  catalog: GuideCatalog;
  selectedId?: string;
  catalogError: boolean;
}) {
  const [{search, selectedElements}, update] = useViewFilters(profile + (selectedId ? ".guide" : ".guides"),
    {search:"",selectedElements:[] as string[]});
  const characters = useMemo(() => guideCharacters(catalog), [catalog]);
  if (!catalog.avatarMetadata) {
    return <div className="empty">{catalogError ? tr("Справочник персонажей недоступен.") : tr("Загружаем список персонажей…")}</div>;
  }

  if (selectedId) {
    const character = characters.find(entry => entry.id === guideAvatarId(selectedId));
    return <div className="guide-detail">
      <a className="guide-back" href="#guides">{tr("← Все персонажи")}</a>
      {character ? <article className="panel guide-card">
        <CharacterGuideContent avatarId={character.id} catalog={catalog} heading={character} />
      </article> : <div className="empty">{tr("Персонаж не найден.")}</div>}
    </div>;
  }

  const query = search.trim().toLocaleLowerCase(uiLocale);
  const visible = characters.filter(({ id, name }) =>
    matchesGuideElements(id, catalog, selectedElements) &&
    (name.toLocaleLowerCase(uiLocale).includes(query) ||
      (id === travelerGuideId && tr("путешественница").includes(query))));
  return <section className="panel guide-list" aria-label={tr("Гайды по персонажам")}>
    <div className="guide-list-filters">
      <input type="search" aria-label={tr("Поиск персонажа")} placeholder={tr("Поиск по имени")} value={search}
        onChange={event => update({search:event.target.value})} />
      <CharacterElementFilters selected={selectedElements} onChange={selectedElements => update({selectedElements})} />
    </div>
    {visible.length ? <ul className="guide-roster">
      {visible.map(({ id, name, icon }) => <li key={id}>
        <a href={guideHref(id)}>
          <ItemIcon icon={icon} fallback={name.slice(0, 1)} />
          <span>{name}</span>
        </a>
      </li>)}
    </ul> : <div className="empty">{tr("Персонажи не найдены.")}</div>}
  </section>;
}
