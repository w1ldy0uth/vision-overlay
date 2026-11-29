import { useEffect, useState } from "react";
import { localizeGameData, uiLocale } from "./i18n.mjs";
import { serverOffsets as regionOffsets } from "./server-clock.mjs";
import { selectEndgameCycle } from "./endgame-cycle.mjs";

export type CycleSchedule = {
  schema_version: 1;
  schedule_id: number;
  starts_server_time: string;
  ends_server_time_inclusive: string;
};

export type CycleProgress = {
  schedule_id: number;
  starts_unix_s: number;
  ends_unix_s: number;
};

type Region = keyof typeof regionOffsets;
const dateTime = new Intl.DateTimeFormat(uiLocale, { dateStyle: "medium", timeStyle: "short" });

export function useEndgameCycle<C extends CycleSchedule, P extends CycleProgress>(
  mode: "abyss" | "theater" | "onslaught", profileRegion: string | undefined, progress: P | undefined,
) {
  const [schedule, setSchedule] = useState<{ mode: string; revision: number; cycles: C[] }>();
  const [loading, setLoading] = useState(true);
  const [manualRegion, setManualRegion] = useState<Region>("os_euro");
  const [now, setNow] = useState(Date.now);
  const hasProfileRegion = !!profileRegion && Object.hasOwn(regionOffsets, profileRegion);
  const region = hasProfileRegion ? profileRegion as Region : manualRegion;

  useEffect(() => {
    const request = new AbortController();
    let running = false;
    async function refresh() {
      if (running) return;
      running = true;
      try {
        const response = await fetch("/endgame/schedules.json", { signal: request.signal, cache: "no-store" });
        if (!response.ok) return;
        const payload = await response.json();
        const revision = payload.revision;
        if (!request.signal.aborted && payload.schema_version === 1 &&
            Number.isSafeInteger(revision) && Array.isArray(payload[mode])) {
          setSchedule(previous => previous?.mode === mode && previous.revision >= revision ? previous : {
            mode, revision, cycles: localizeGameData(payload[mode] as C[]),
          });
          setNow(Date.now());
        }
      } catch {
        // Keep displaying the latest validated schedules already received.
      } finally {
        running = false;
        if (!request.signal.aborted) setLoading(false);
      }
    }
    void refresh();
    const timer = window.setInterval(refresh, 60_000);
    window.addEventListener("focus", refresh);
    return () => {
      request.abort();
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
    };
  }, [mode]);

  const { current, starts, ends, nextBoundary } = selectEndgameCycle(
    schedule?.mode === mode ? schedule.cycles : [], regionOffsets[region], now,
  );
  useEffect(() => {
    if (nextBoundary === null) return;
    let timer: number;
    const advance = () => {
      const remaining = nextBoundary - Date.now();
      if (remaining <= 0) setNow(Date.now());
      else timer = window.setTimeout(advance, Math.min(remaining, 86_400_000));
    };
    advance();
    return () => window.clearTimeout(timer);
  }, [nextBoundary]);

  const result = current && hasProfileRegion && progress?.schedule_id === current.schedule_id
    && progress.starts_unix_s * 1000 === starts && (progress.ends_unix_s + 1) * 1000 === ends
    ? progress : undefined;
  return {
    current, result, hasProfileRegion, region, loading, starts, ends,
    endsLabel: current ? dateTime.format(ends) : "",
    setRegion: (value: string) => {
      if (Object.hasOwn(regionOffsets, value)) setManualRegion(value as Region);
    },
  };
}
