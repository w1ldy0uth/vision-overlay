import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { get, type ProfileData } from "./api";
import { allocateGoals } from "./allocation.mjs";
import { language, uiLocale } from "./i18n.mjs";
import { plannerGoalsUrl, plannerPresetStorageKey } from "./planner-presets";

export const MAX_TRACKED_RESOURCES = 5;
export const PLANNER_SELECTION_CHANGED = "vision:planner-selection";
const trackedKey = (profile: string, preset: string) => `vo.planner.hud.${profile}.${preset}`;

function subscribe(notify: () => void) {
  window.addEventListener(PLANNER_SELECTION_CHANGED, notify);
  window.addEventListener("storage", notify);
  return () => {
    window.removeEventListener(PLANNER_SELECTION_CHANGED, notify);
    window.removeEventListener("storage", notify);
  };
}

export function useTrackedResources(profile: string, preset: string) {
  const key = trackedKey(profile, preset);
  const stored = useSyncExternalStore(subscribe, () => localStorage.getItem(key));
  return useMemo(() => {
    try {
      const parsed: unknown = JSON.parse(stored ?? "[]");
      if (!Array.isArray(parsed)) return [];
      return Array.from(new Set(parsed.filter(id => Number.isSafeInteger(id) && id > 0)))
        .slice(0, MAX_TRACKED_RESOURCES) as number[];
    } catch {
      return [];
    }
  }, [stored]);
}

export function removePresetTracking(profile: string, deleted: string, promoted?: string) {
  localStorage.removeItem(trackedKey(profile, deleted));
  if (promoted) {
    const key = trackedKey(profile, promoted);
    const tracked = localStorage.getItem(key);
    if (tracked) localStorage.setItem(trackedKey(profile, "default"), tracked);
    localStorage.removeItem(key);
  }
  window.dispatchEvent(new Event(PLANNER_SELECTION_CHANGED));
}

export function setTrackedResources(profile: string, preset: string, ids: number[]) {
  localStorage.setItem(trackedKey(profile, preset), JSON.stringify(ids.slice(0, MAX_TRACKED_RESOURCES)));
  window.dispatchEvent(new Event(PLANNER_SELECTION_CHANGED));
}

type HudWebView = { postMessage(message: unknown): void };
const nativeView = () => (window as Window & { chrome?: { webview?: HudWebView } }).chrome?.webview;
const iconBitmaps = new Map<string, { promise: Promise<string | undefined>; pixels?: string }>();

function iconBitmap(icon: string, version: string) {
  const url = `/icons/${encodeURIComponent(icon)}${version === "bundled" ? "" : `?v=${encodeURIComponent(version)}`}`;
  const cached = iconBitmaps.get(url);
  if (cached) return cached;
  const image = new Image();
  image.src = url;
  const bitmap: { promise: Promise<string | undefined>; pixels?: string } = {
    promise: image.decode().then(() => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 32;
    const context = canvas.getContext("2d");
    if (!context) return undefined;
    const scale = 32 / Math.max(image.naturalWidth, image.naturalHeight);
    const width = image.naturalWidth * scale;
    const height = image.naturalHeight * scale;
    context.drawImage(image, (32 - width) / 2, (32 - height) / 2, width, height);
    bitmap.pixels = btoa(String.fromCharCode(...context.getImageData(0, 0, 32, 32).data));
    return bitmap.pixels;
  }).catch(() => {
    iconBitmaps.delete(url);
    return undefined;
    }),
  };
  if (iconBitmaps.size >= 128) iconBitmaps.clear();
  iconBitmaps.set(url, bitmap);
  return bitmap;
}

type HudRow = { label: string; count: string; icon?: string };
const noRows: HudRow[] = [];

export function useResourceHud({
  profile, selectedData, liveTick, goalsTick, catalog, catalogVersion,
}: {
  profile: string;
  selectedData: ProfileData | null;
  liveTick: number;
  goalsTick: number;
  catalog: any;
  catalogVersion: string;
}) {
  const preset = useSyncExternalStore(subscribe, () => localStorage.getItem(plannerPresetStorageKey(profile)) ?? "default");
  const ids = useTrackedResources(profile, preset);
  const scope = `${profile}/${preset}`;
  const enabled = Boolean(profile && ids.length && nativeView());
  const [gameData, setGameData] = useState<ProfileData | null>(null);
  const [loaded, setLoaded] = useState<{ scope: string; goals: any[] } | null>(null);
  const selectedIsGame = selectedData?.profile_id === profile;

  useEffect(() => {
    if (!enabled || selectedIsGame) return;
    const controller = new AbortController();
    get<ProfileData>(`/api/v1/profiles/${profile}`, controller.signal)
      .then(data => { if (!controller.signal.aborted) setGameData(data); })
      .catch(() => { if (!controller.signal.aborted) setGameData(null); });
    return () => controller.abort();
  }, [enabled, selectedIsGame, profile, liveTick]);

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    get<{ goals: any[] }>(plannerGoalsUrl(profile, preset), controller.signal)
      .then(({ goals }) => { if (!controller.signal.aborted) setLoaded({ scope, goals }); })
      .catch(() => { if (!controller.signal.aborted) setLoaded(null); });
    return () => controller.abort();
  }, [enabled, profile, preset, scope, goalsTick]);

  const data = selectedIsGame ? selectedData : gameData?.profile_id === profile ? gameData : null;
  const rows = useMemo(() => {
    if (!enabled || !data || !catalogVersion || loaded?.scope !== scope) return noRows;
    const { materials } = allocateGoals(loaded.goals, catalog, data);
    return ids.flatMap(id => {
      const material = materials.find(row => row.id === id);
      if (!material) return [];
      const owned = material.owned?.toLocaleString(uiLocale) ?? "?";
      const crafted = material.crafted.toLocaleString(uiLocale);
      const total = material.count.toLocaleString(uiLocale);
      return [{
        label: catalog.names[id] ?? String(id),
        count: `${owned} + ${crafted} / ${total}`,
        icon: catalog.items?.[id]?.icon,
      }];
    });
  }, [enabled, data, catalog, catalogVersion, ids, loaded, scope]);
  const payload = JSON.stringify(rows);

  useEffect(() => {
    const view = nativeView();
    if (!view) return;
    const entries: HudRow[] = JSON.parse(payload);
    const icons = entries.map(row => row.icon ? iconBitmap(row.icon, catalogVersion) : undefined);
    let current = true;
    const publish = (rows: HudRow[]) => view.postMessage({ type: "resource-hud", rows, language });
    const resolved = () => entries.map(({ label, count }, index) => ({ label, count, icon: icons[index]?.pixels }));
    publish(resolved());
    for (const icon of icons) {
      if (icon && !icon.pixels) {
        void icon.promise.then(pixels => { if (current && pixels) publish(resolved()); });
      }
    }
    return () => { current = false; };
  }, [payload, catalogVersion]);
}
