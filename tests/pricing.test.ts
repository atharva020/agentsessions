// Prices read back from ccusage's own table (real pinned binary, offline).
import { describe, expect, it } from "vitest";
import { modelPrices } from "@/lib/usage/pricing";
import { contextCost } from "@/lib/usage/types";

describe("model prices", () => {
  it("reads per-million prices from ccusage and flags unknown models", async () => {
    const prices = await modelPrices(["claude-sonnet-4-6", "mystery-local-7b"]);
    expect(prices["claude-sonnet-4-6"]).toEqual({
      input: expect.closeTo(3, 6),
      output: expect.closeTo(15, 6),
      cacheRead: expect.closeTo(0.3, 6),
      cacheWrite: expect.closeTo(3.75, 6),
    });
    expect(prices["mystery-local-7b"]).toBeNull();
  }, 60_000);

  it("returns nothing it couldn't look up when ccusage is missing", async () => {
    expect(await modelPrices(["some-new-model"], null)).toEqual({});
  });

  it("estimates the cost of re-sending context", () => {
    const price = { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 };
    expect(contextCost(200_000, price, true)).toBeCloseTo(0.06, 9); // warm: cache read
    expect(contextCost(200_000, price, false)).toBeCloseTo(0.75, 9); // cold: cache write
    // Models without a cache-write price pay plain input when cold.
    expect(contextCost(1_000_000, { ...price, cacheWrite: 0 }, false)).toBe(3);
  });
});
