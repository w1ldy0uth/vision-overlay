/** @param {string} value @param {string} offset */
function timestamp(value, offset) {
  return Date.parse(value.replace(" ", "T") + offset);
}

/**
 * @template {{starts_server_time: string, ends_server_time_inclusive: string}} T
 * @param {T[]} cycles
 * @param {string} offset
 * @param {number} now
 */
export function selectEndgameCycle(cycles, offset, now) {
  for (const cycle of cycles) {
    const starts = timestamp(cycle.starts_server_time, offset);
    const ends = timestamp(cycle.ends_server_time_inclusive, offset) + 1000;
    if (now < starts) return { current: null, starts: NaN, ends: NaN, nextBoundary: starts };
    if (now < ends) return { current: cycle, starts, ends, nextBoundary: ends };
  }
  return { current: null, starts: NaN, ends: NaN, nextBoundary: null };
}
