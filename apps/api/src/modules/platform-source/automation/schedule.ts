const DAY_MS = 86400000;

import type { AutomationSchedule } from "@modeldoctor/contracts";
export function nextScheduleAt(schedule: AutomationSchedule, from: Date): Date | null {
  if (schedule === "daily") return new Date(from.getTime() + DAY_MS);
  if (schedule === "weekly") return new Date(from.getTime() + 7 * DAY_MS);
  return null;
}
