import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { SDKControlGetUsageResponse } from "@anthropic-ai/claude-agent-sdk";
import { planUsage } from "./plan.ts";

const response = (rest: Partial<SDKControlGetUsageResponse>) =>
  ({
    session: {} as SDKControlGetUsageResponse["session"],
    subscription_type: "max",
    rate_limits_available: true,
    rate_limits: null,
    behaviors: null,
    ...rest,
  }) as SDKControlGetUsageResponse;

describe("planUsage", () => {
  it("lists the windows that have a reading, in the order the plan's limits apply", () => {
    const usage = planUsage(
      response({
        rate_limits: {
          five_hour: { utilization: 41.6, resets_at: "2026-12-12T15:10:00Z" },
          seven_day: { utilization: 18, resets_at: "2026-12-14T09:00:00Z" },
          seven_day_opus: { utilization: null, resets_at: null },
          seven_day_sonnet: null,
          model_scoped: [{ display_name: "Fable", utilization: 61, resets_at: "2026-12-14T09:00:00Z" }],
        },
      }),
    );
    assert.deepEqual(usage, {
      plan: "Max",
      limits: [
        { id: "five_hour", label: "5-hour limit", percent: 42, resetsAt: "2026-12-12T15:10:00Z" },
        { id: "seven_day", label: "Weekly", percent: 18, resetsAt: "2026-12-14T09:00:00Z" },
        { id: "model:Fable", label: "Weekly · Fable", percent: 61, resetsAt: "2026-12-14T09:00:00Z" },
      ],
    });
  });

  it("has nothing to show where plan limits don't apply", () => {
    assert.equal(planUsage(response({ subscription_type: null, rate_limits_available: false })), null);
    assert.equal(planUsage(response({ rate_limits: null })), null);
  });

  it("says whether usage goes on with credits", () => {
    const extra_usage = { is_enabled: true, monthly_limit: 5000, used_credits: 1250, utilization: 25 };
    const usage = planUsage(response({ rate_limits: { extra_usage } }));
    assert.deepEqual(usage?.credits, { on: true, percent: 25 });
  });
});
