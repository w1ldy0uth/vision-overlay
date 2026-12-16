import { useState } from "react";
import { expireFilters, readFilters, saveFilters } from "./view-filters.mjs";

expireFilters();

export function useViewFilters<T extends Record<string, string | boolean | string[]>>(key: string, defaults: T) {
  const load = () => ({key, filters: readFilters(key, defaults) as T});
  const [state, setState] = useState(load);
  // App stays mounted while its inventory, character tab or active profile changes.
  if (state.key !== key) setState(load());
  function update(patch: Partial<T>) {
    const filters = {...state.filters, ...patch};
    saveFilters(key, filters);
    setState({key, filters});
  }
  return [state.filters, update] as const;
}
