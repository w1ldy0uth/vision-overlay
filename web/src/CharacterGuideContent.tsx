import { useEffect, useMemo, useState } from "react";
import { guideLoader, type GuideCatalog } from "./character-guides";
import { guideBlocks } from "./guide-markdown.mjs";
import { language, tr, uiLocale } from "./i18n.mjs";
import { GuideRecommendations, guideReferences } from "./GuideRecommendations";
import { ItemIcon } from "./InventoryViews";

const inlinePattern = /\*\*(.+?)\*\*|\[([^\]]+)\]\((https:\/\/[^\s()]+)\)/g;
const replaceDashes = (text: string) => text.replace(/\s+—\s+/g, ": ");

function inline(text: string) {
  const nodes = [];
  let offset = 0;
  for (const match of text.matchAll(inlinePattern)) {
    nodes.push(replaceDashes(text.slice(offset, match.index)));
    nodes.push(match[1]
      ? <strong key={match.index}>{replaceDashes(match[1])}</strong>
      : <a key={match.index} href={match[3]} target="_blank" rel="noopener noreferrer">{replaceDashes(match[2])}</a>);
    offset = match.index + match[0].length;
  }
  nodes.push(replaceDashes(text.slice(offset)));
  return nodes;
}

export function CharacterGuideContent({ avatarId, catalog, heading }: {
  avatarId: number;
  catalog: GuideCatalog;
  heading?: { name: string; icon?: string };
}) {
  const load = guideLoader(avatarId);
  const [guide, setGuide] = useState<{loader: typeof load; source?: string}>();
  useEffect(() => {
    if (!load) return;
    let current = true;
    load().then(source => { if (current) setGuide({loader: load, source}); })
      .catch(() => { if (current) setGuide({loader: load}); });
    return () => { current = false; };
  }, [load]);

  const references = useMemo(() => guideReferences(catalog), [catalog]);
  const source = guide?.loader === load ? guide?.source : undefined;
  const updated = source?.match(/^<!-- updated: (\d{4}-\d{2}-\d{2}) -->\r?$/m)?.[1];
  const date = updated && <time className="muted guide-updated" dateTime={updated}>
    {tr("Последнее обновление: {0}", new Intl.DateTimeFormat(uiLocale, {
      dateStyle: "long", timeZone: "UTC",
    }).format(new Date(updated)))}
  </time>;
  return <>
    {heading ? <header className="guide-card-header">
      <ItemIcon icon={heading.icon} fallback={heading.name.slice(0, 1)} />
      <div><h2>{heading.name}</h2>{date}</div>
    </header> : date}
    {!load ? <p className="muted">{tr("Гайд ещё не заполнен")}</p> :
      guide?.loader !== load ? <p role="status">{tr("Загружаем гайд…")}</p> :
      source === undefined ? <p role="alert">{tr("Не удалось загрузить гайд.")}</p> :
      <div className="guide-content" lang={language}>
        {guideBlocks(source).map((block, index) => {
          if (block.kind === "heading") {
            const Heading = block.level === 2 ? "h3" : block.level === 3 ? "h4" : "h5";
            return <Heading key={index}>{block.text}</Heading>;
          }
          if (block.kind === "paragraph") return <p key={index}>{inline(block.text)}</p>;
          return <GuideRecommendations key={index} section={block.section} element={block.subheading}
            items={block.items} ordered={block.ordered} avatarId={avatarId} catalog={catalog}
            references={references} inline={inline} />;
        })}
      </div>}
  </>;
}

export function CharacterGuideDisclosure({ avatarId, catalog }: { avatarId: number; catalog: GuideCatalog }) {
  const [opened, setOpened] = useState(false);
  if (!guideLoader(avatarId)) return null;
  return <details className="guide-disclosure" onToggle={event => {
    if (event.currentTarget.open) setOpened(true);
  }}>
    <summary>{tr("Гайд по персонажу")}</summary>
    {opened && <CharacterGuideContent avatarId={avatarId} catalog={catalog} />}
  </details>;
}
