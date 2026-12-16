export const lifetime = 30 * 60 * 1000;
const prefix = "vo.filters.v1.";

// Only restore the fields the current view knows how to render.
export function readFilters(key, defaults, now = Date.now()) {
  try {
    const saved = JSON.parse(localStorage.getItem(prefix + key) ?? "null");
    if (!saved) return defaults;
    if (!Number.isFinite(saved.until) || saved.until <= now || saved.until > now + lifetime) {
      localStorage.removeItem(prefix + key);
      return defaults;
    }
    const result = {...defaults};
    for (const [field, initial] of Object.entries(defaults)) {
      const value = saved.filters?.[field];
      if (Array.isArray(initial)
          ? Array.isArray(value) && value.every(item => typeof item === "string")
          : typeof value === typeof initial) result[field] = value;
    }
    return result;
  } catch { return defaults; }
}

export function saveFilters(key, filters, now = Date.now()) {
  try { localStorage.setItem(prefix + key, JSON.stringify({until: now + lifetime, filters})); }
  catch { /* Storage can be disabled or full. Keep the current view interactive. */ }
}

export function expireFilters(now = Date.now()) {
  try {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith(prefix)) readFilters(key.slice(prefix.length), {}, now);
    }
  } catch { /* Optional local cache. */ }
}
