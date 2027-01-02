import { describe, expect, it } from "vitest";
import { nextScheduleAt } from "./schedule.js";

describe("nextScheduleAt", () => {
  const from = new Date("2026-09-22T00:00:00Z");
  it("off -> null", () => expect(nextScheduleAt("off", from)).toBeNull());
  it("daily -> +24h", () =>
    expect(nextScheduleAt("daily", from)?.toISOString()).toBe("2026-09-23T00:00:00.000Z"));
  it("weekly -> +7d", () =>
    expect(nextScheduleAt("weekly", from)?.toISOString()).toBe("2026-09-29T00:00:00.000Z"));
});
