import { language, uiLocale } from "./i18n.mjs";
import { characterElement } from "./characters.mjs";
export const travelerGuideId = 10000005;
const travelerVariantId = 10000007;
const mannequins = [10000117, 10000118];
const alternateTravelers = [10000134, 10000135];
const excludedAvatars = new Set([travelerVariantId, ...mannequins, ...alternateTravelers]);

export type GuideCatalog = {
  avatarMetadata?: Record<string, { useType?: string | null; skillDepotId?: number; skillDepotIds?: number[] }>;
  avatarNames: Record<string, string>;
  avatarIcons: Record<string, string>;
  originalWishNames?: { avatarNames: Record<string, string>; names: Record<string, string> };
  guideSetNames?: Record<string, string>;
  names: Record<string, string>;
  items: Record<string, { icon?: string; rarity?: number; weaponType?: string; equipType?: string }>;
  skillDepots?: Record<string, { skills: number[]; energySkill?: number }>;
  skillMetadata?: Record<string, { element?: string }>;
  characterDetails?: { skills?: Record<string, { icon?: string; name?: string; description?: string }> };
  equipmentDetails?: {
    sets?: Record<string, { name?: string }>;
    relicSets?: Record<string, string | number>;
  };
};

export function guideCharacters(catalog: GuideCatalog) {
  return Object.entries(catalog.avatarMetadata ?? {})
    .map(([key, meta]) => ({ id: Number(key), useType: meta.useType }))
    .filter(({ id, useType }) => useType === "AVATAR_FORMAL" &&
      id > 0 && id < 10000900 && !excludedAvatars.has(id) && catalog.avatarNames[id])
    .map(({ id }) => ({ id, name: catalog.avatarNames[id], icon: catalog.avatarIcons[id] }))
    .sort((a, b) => a.name.localeCompare(b.name, uiLocale));
}

export function guideAvatarId(id: string | number) {
  return Number(id) === travelerVariantId ? travelerGuideId : Number(id);
}

export function matchesGuideElements(id: number, catalog: GuideCatalog, selected: string[]) {
  if (!selected.length) return true;
  const matchesDepot = (depot?: number) => {
    const element = characterElement({avatar_id: id, skill_depot_id: depot}, catalog);
    return element !== null && selected.includes(element);
  };
  return id === travelerGuideId && catalog.avatarMetadata?.[id]?.skillDepotIds?.length
    ? catalog.avatarMetadata[id].skillDepotIds.some(matchesDepot)
    : matchesDepot();
}

export function guideHref(id: string | number) {
  return `#guides/${guideAvatarId(id)}`;
}

// File names start with a stable avatar ID. Both Travelers share one guide.
const guideFiles = import.meta.glob<string>(["./data/character-guides/*.md", "./data/character-guides/en/*.md"], {
  query: "?raw",
  import: "default",
});
const guides = new Map(Object.entries(guideFiles).map(([path, load]) => {
  const [directory, file] = path.split("/").slice(-2);
  const locale = directory === "en" ? "en" : "ru";
  return [`${locale}:${file.split("-")[0]}`, load] as const;
}));

export function guideLoader(id: string | number, locale: "ru" | "en" = language === "en" ? "en" : "ru") {
  return guides.get(`${locale}:${guideAvatarId(id)}`);
}
