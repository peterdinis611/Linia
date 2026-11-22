import { afterEach, describe, expect, it } from "vitest";
import {
  beginMotisWork,
  isMotisHot,
  noteMotis429,
  planPageBudget,
  resetMotisLoadForTests,
} from "@/lib/motis-load";
import { MAX_DAY_PAGES, MAX_NEAR_PAGES } from "@/lib/transit/plan-pages";

describe("motis load budget", () => {
  afterEach(() => {
    resetMotisLoadForTests();
  });

  it("uses full page budgets when calm", () => {
    expect(planPageBudget(false)).toBe(MAX_NEAR_PAGES);
    expect(planPageBudget(true)).toBe(MAX_DAY_PAGES);
    expect(isMotisHot()).toBe(false);
  });

  it("tightens pages after a burst of 429s", () => {
    for (let i = 0; i < 4; i += 1) noteMotis429();
    expect(isMotisHot()).toBe(true);
    expect(planPageBudget(false)).toBe(2);
    expect(planPageBudget(true)).toBe(3);
  });

  it("tracks concurrent MOTIS work", () => {
    const ends = Array.from({ length: 18 }, () => beginMotisWork());
    expect(isMotisHot()).toBe(true);
    for (const end of ends) end();
    expect(isMotisHot()).toBe(false);
  });
});
