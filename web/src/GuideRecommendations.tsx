import type { ReactNode } from "react";
import { guideCharacters, guideHref, guideLoader, type GuideCatalog } from "./character-guides";
import { guideArtifactNames, guideNameKey, guideRecommendation } from "./guide-markdown.mjs";
import { ItemIcon } from "./InventoryViews";
import { TooltipButton } from "./TooltipButton";
import { tr } from "./i18n.mjs";

const avatarAliases: Record<string, number> = {
  каэдэхаракадзуха: 10000047, кукисинобу: 10000065, сангономиякокоми: 10000054,
  камисатоаяка: 10000002, райденсегун: 10000052, аратакиитто: 10000057,
  рейзор: 10000020, кудзесара: 10000056, сиканоинхэйдзо: 10000059,
  камисатоаято: 10000066, юмемидзукимидзуки: 10000109,
};
const elements: Record<string, string> = {
  Анемо: "Wind", Гео: "Rock", Электро: "Electric", Дендро: "Grass",
  Гидро: "Water", Пиро: "Fire", Крио: "Ice",
  Anemo: "Wind", Geo: "Rock", Electro: "Electric", Dendro: "Grass",
  Hydro: "Water", Pyro: "Fire", Cryo: "Ice",
};
const sections: Record<string, string> = {
  Таланты: "talents", Оружие: "weapons", Артефакты: "artifacts", Отряды: "teams",
  Talents: "talents", Weapons: "weapons", Artifacts: "artifacts", Teams: "teams",
};

export function guideReferences(catalog: GuideCatalog) {
  const setIcons = new Map<string, string>();
  for (const [id, set] of Object.entries(catalog.equipmentDetails?.relicSets ?? {})) {
    const item = catalog.items[id];
    if (item?.equipType === "EQUIP_BRACER" && item.icon) setIcons.set(String(set), item.icon);
  }
  const avatars = Object.fromEntries(guideCharacters(catalog).flatMap(({id, name}) =>
    [name, catalog.originalWishNames?.avatarNames[id]].flatMap(label => label ? [[guideNameKey(label), id]] : [])));
  avatars[guideNameKey("Путешественник")] = avatars[guideNameKey("Traveler")] = 10000005;
  const weapons = new Map(Object.entries(catalog.names)
    .filter(([id]) => catalog.items[id]?.weaponType && catalog.items[id]?.icon)
    .flatMap(([id, name]) => [name, catalog.originalWishNames?.names[id]]
      .flatMap(label => label ? [[guideNameKey(label), catalog.items[id]] as const] : [])));
  const artifacts = new Map(Object.entries(catalog.equipmentDetails?.sets ?? {}).flatMap(([id, set]) => {
    return [set.name, catalog.guideSetNames?.[id]]
      .flatMap(name => name ? [[guideNameKey(name), setIcons.get(id)] as const] : []);
  }));
  return { avatars: {...avatars, ...avatarAliases}, weapons, artifacts };
}

function talent(avatarId: number, type: string, element: string, catalog: GuideCatalog) {
  const avatar = catalog.avatarMetadata?.[avatarId];
  const depots = catalog.skillDepots;
  if (!avatar || !depots) return;
  const depot = element
    ? avatar.skillDepotIds?.map(id => depots[id]).find(candidate =>
      candidate?.energySkill != null && catalog.skillMetadata?.[candidate.energySkill]?.element === elements[element])
    : depots[avatar.skillDepotId ?? 0];
  const id = type === "Взрыв стихии" || type === "Elemental Burst" ? depot?.energySkill :
    depot?.skills[type === "Обычная атака" || type === "Normal Attack" ? 0 : 1];
  return id ? catalog.characterDetails?.skills?.[id] : undefined;
}

export function GuideRecommendations({section, element, items, ordered, avatarId, catalog, references, inline}: {
  section: string;
  element: string;
  items: string[];
  ordered: boolean;
  avatarId: number;
  catalog: GuideCatalog;
  references: ReturnType<typeof guideReferences>;
  inline: (text: string) => ReactNode;
}) {
  const List = ordered ? "ol" : "ul";
  const kind = sections[section];
  const cards = ["weapons", "artifacts", "teams"].includes(kind);
  return <List className={cards ? "guide-recommendation-grid" : undefined}>{items.map((text, index) => {
    const recommendation = guideRecommendation(text);
    if (!recommendation) return <li key={index}>{inline(text)}</li>;
    const { title, description } = recommendation;
    if (kind === "talents") {
      const entry = talent(avatarId, title, element, catalog);
      return <li key={index}>
        <strong>{title}</strong>
        {entry && <TooltipButton entry={entry} ariaLabel={entry.name ?? title} className="guide-talent-icon">
          <ItemIcon icon={entry.icon} />
        </TooltipButton>}
        {": "}{inline(description)}
      </li>;
    }
    if (kind === "teams") {
      const names = title.split(" · ");
      return <li key={index} className="guide-team-card">
        <div className="guide-team-members">{names.map((name, i) => {
          const id = references.avatars[guideNameKey(name.split(" (")[0])];
          const member = <>
            <ItemIcon icon={catalog.avatarIcons[id]} fallback={name.slice(0, 1)} />
            <span>{name}</span>
          </>;
          return id && guideLoader(id)
            ? <a className="guide-team-member" key={i} href={guideHref(id)}>{member}</a>
            : <div className="guide-team-member" key={i}>{member}</div>;
        })}</div>
        <TooltipButton entry={{name: title}} className="guide-team-help" ariaLabel={tr("Описание отряда: {0}", title)}
          content={<p>{inline(description)}</p>}>?</TooltipButton>
      </li>;
    }
    if (kind === "weapons" || kind === "artifacts") {
      const weapon = kind === "weapons" ? references.weapons.get(guideNameKey(
        title.replace(/\([^)]*\)|\bR[1-5]\b/gi, ""),
      )) : undefined;
      const icons = kind === "artifacts"
        ? [...new Set(guideArtifactNames(title).map(name => references.artifacts.get(guideNameKey(name))))]
        : [weapon?.icon];
      return <li key={index}>
        <TooltipButton entry={{name: title}} className="guide-equipment-card" content={<p>{inline(description)}</p>}>
          <span className="guide-equipment-icons">{icons.map((icon, i) =>
            <ItemIcon key={i} icon={icon} rarity={weapon?.rarity} />)}</span>
          <strong>{title}</strong>
        </TooltipButton>
      </li>;
    }
    return <li key={index}>{inline(text)}</li>;
  })}</List>;
}
