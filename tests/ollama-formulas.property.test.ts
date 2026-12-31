import assert from "node:assert/strict";
import { gen, property } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/node";
import type { Cycle, Model, Plan, VendorPriceData } from "../src/types";
import { makeFormulas } from "../src/vendors/ollama/formulas";
import { peak } from "../src/vendors/ollama/peak";

// Synthetic positive prices and token counts, not pinned live catalog entries.
const amount = gen.int({ min: 1, max: 1000 });
const input = gen.tuple(amount, amount, amount, amount, amount, amount, amount, amount, gen.bool());

function close(actual: number | null, expected: number) {
  assert.ok(actual !== null && Number.isFinite(actual), `expected a finite value, got ${actual}`);
  assert.ok(Math.abs(actual - expected) <= Math.abs(expected) * 1e-12 + 1e-12,
    `expected ${expected}, got ${actual}`);
}

propTest("Ollama monthly-credit parity holds across tiers and billing cycles", { maxRuns: 100 },
  property(input, ([inputRate, cachedRate, outputRate, fresh, cached, output, pool, monthly, annual]) => {
    const rates = { input: inputRate / 100, cached: cachedRate / 100, output: outputRate / 100 };
    const base: Model = { id: "synthetic", name: "Synthetic", provider: null, tier: null,
      contextWindow: null, creditPerM: rates, apiPrice: rates, pattern: { input: fresh, cached, output }, note: null };
    const plan: Plan = { id: "synthetic", name: "Synthetic", kind: "monthly", priceMonthly: monthly,
      priceQuarterlyMonthly: null, priceYearlyMonthly: annual ? monthly * 0.8 : null,
      credits5h: null, creditsWeekly: null, creditsMonthly: pool, notes: null, sourceUrl: "" };
    const data: VendorPriceData = { vendorId: "ollama", sourceUrls: [], plans: [plan], models: [base], peak };
    const formulas = makeFormulas(data, peak, base.id);
    // Independent integer cents oracle for the documented identity mapping.
    const expectedCredits = (inputRate * fresh + cachedRate * cached + outputRate * output) / 100_000_000;
    assert.equal(formulas.monthlyCredits(plan), pool);
    close(formulas.creditsPerRequest(base), expectedCredits);
    const cycles: Cycle[] = ["monthly", "yearly", "quarterly"];
    for (const [tier, factor] of [["peak", 1], ["off-peak", 0.5]] as const) {
      const model: Model = { ...base, tier };
      close(formulas.creditsPerRequest(model), expectedCredits);
      close(formulas.requestsPerMonth(model, plan), pool / (expectedCredits * factor));
      for (const cycle of cycles) {
        const price = cycle === "monthly" ? monthly : cycle === "yearly" && annual ? monthly * 0.8 : null;
        assert.equal(formulas.planPriceMonth(plan, cycle), price);
        if (price === null) {
          assert.equal(formulas.requestCostUsd(model, plan, cycle), null);
          assert.equal(formulas.fieldPriceUsd(model, "input", plan, cycle), null);
          assert.equal(formulas.planValue(plan, cycle), null);
          continue;
        }
        close(formulas.planValue(plan, cycle), pool / price);
        const cost = formulas.requestCostUsd(model, plan, cycle);
        close(cost, expectedCredits * factor * price / pool);
        close(cost! * formulas.requestsPerMonth(model, plan)!, price);
        for (const field of ["input", "cached", "output"] as const) {
          close(formulas.fieldPriceUsd(model, field, plan, cycle), rates[field] * factor * price / pool);
        }
      }
    }
  }).example([[200, 30, 400, 850, 49_000, 163, 60, 20, true]])
    .example([[1, 1, 1, 1, 1, 1, 300, 100, false]]),
);
