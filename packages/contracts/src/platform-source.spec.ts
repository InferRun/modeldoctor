import { describe, expect, it } from "vitest";
import { createPlatformSourceSchema, updateDiscoveredModelSchema } from "./platform-source.js";

describe("platform-source contracts", () => {
  it("createPlatformSourceSchema defaults kind to gpustack and strips trailing slash", () => {
    const r = createPlatformSourceSchema.parse({
      name: "prod",
      baseUrl: "http://gpustack.local/",
      apiKey: "gpustack_xxx",
    });
    expect(r.kind).toBe("gpustack");
    expect(r.baseUrl).toBe("http://gpustack.local");
  });

  it("rejects empty steps", () => {
    expect(updateDiscoveredModelSchema.safeParse({ steps: [] }).success).toBe(false);
  });

  it("rejects unknown step", () => {
    expect(updateDiscoveredModelSchema.safeParse({ steps: ["foo"] }).success).toBe(false);
  });
});
