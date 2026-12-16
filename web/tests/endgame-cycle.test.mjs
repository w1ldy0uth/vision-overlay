import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { selectEndgameCycle } from "../src/endgame-cycle.mjs";
import { serverOffsets } from "../src/server-clock.mjs";

const schedules = JSON.parse(readFileSync(new URL("../public/endgame/schedules.json", import.meta.url)));

test("the Theater advances at the regional reset boundary", () => {
  for (const offset of Object.values(serverOffsets)) {
    const reset = Date.parse(`2026-12-01T04:00:00${offset}`);
    const old = selectEndgameCycle(schedules.theater, offset, reset - 1);
    const next = selectEndgameCycle(schedules.theater, offset, reset);
    assert.equal(old.current.schedule_id, 31);
    assert.equal(old.nextBoundary, reset);
    assert.equal(next.current.schedule_id, 32);
    assert.equal(next.starts, reset);
  }
});

test("a missing future cycle never reuses expired data", () => {
  const offset = serverOffsets.os_euro;
  const cycle = schedules.abyss.at(-1);
  const end = Date.parse(cycle.ends_server_time_inclusive.replace(" ", "T") + offset) + 1000;
  assert.equal(selectEndgameCycle(schedules.abyss, offset, end - 1).current, cycle);
  assert.equal(selectEndgameCycle(schedules.abyss, offset, end).current, null);
  const theaterStart = Date.parse(`2026-12-01T04:00:00${offset}`);
  const future = selectEndgameCycle(schedules.theater.slice(1), offset, theaterStart - 1);
  assert.equal(future.current, null);
  assert.equal(future.nextBoundary, theaterStart);
});

test("the December Abyss starts at each server's reset", () => {
  for (const offset of Object.values(serverOffsets)) {
    const reset = Date.parse(`2026-12-16T04:00:00${offset}`);
    const old = selectEndgameCycle(schedules.abyss, offset, reset - 1);
    const next = selectEndgameCycle(schedules.abyss, offset, reset);
    assert.equal(old.current.schedule_id, 125);
    assert.equal(old.nextBoundary, reset);
    assert.equal(next.current.schedule_id, 126);
    assert.equal(next.starts, reset);
    assert.deepEqual(next.current.floors.map(floor => floor.floor), [9, 10, 11, 12]);
  }
});
