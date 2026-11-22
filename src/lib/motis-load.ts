/**
 * Soft load signal for MOTIS fan-out.
 * When hot: fewer plan pages, skip empty-board peeks, shorter patience.
 */

import {
  MAX_DAY_PAGES,
  MAX_NEAR_PAGES,
} from "@/lib/transit/plan-pages";

const WINDOW_MS = 30_000;
const HOT_ACTIVE = 18;
const HOT_429 = 4;

let active = 0;
let hits429: number[] = [];

function prune429(now: number) {
  const start = now - WINDOW_MS;
  hits429 = hits429.filter((at) => at > start);
}

export function beginMotisWork(): () => void {
  active += 1;
  let closed = false;
  return () => {
    if (closed) return;
    closed = true;
    active = Math.max(0, active - 1);
  };
}

export function noteMotis429() {
  const now = Date.now();
  prune429(now);
  hits429.push(now);
}

export function motisLoadSnapshot() {
  prune429(Date.now());
  return { active, recent429: hits429.length };
}

export function isMotisHot() {
  prune429(Date.now());
  return active >= HOT_ACTIVE || hits429.length >= HOT_429;
}

export function planPageBudget(allDay: boolean) {
  if (!isMotisHot()) {
    return allDay ? MAX_DAY_PAGES : MAX_NEAR_PAGES;
  }
  return allDay ? 3 : 2;
}

/** Overall wall time for one /api/plan execution. */
export function planTimeoutMs() {
  return isMotisHot() ? 8_000 : 14_000;
}

/** Allow empty-board stoptimes peeks only when the board is calm. */
export function allowMotisPeeks() {
  return !isMotisHot();
}

/** Test helper. */
export function resetMotisLoadForTests() {
  active = 0;
  hits429 = [];
}
