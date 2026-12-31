import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { BadRequestException } from "@nestjs/common";
import { unzipSync } from "fflate";

export const limit = 16 * 1024 * 1024;
function digest(bytes: Uint8Array) {
  return createHash("sha256").update(bytes).digest("hex");
}
function check(ok: unknown): asserts ok {
  if (!ok) throw new BadRequestException("Invalid InferRun archive");
}
export function inspectArchive(bytes: Buffer) {
  try {
    check(bytes?.length && bytes.length <= limit);
    const names = new Set<string>();
    let total = 0;
    const files = unzipSync(bytes, {
      filter: ({ name, originalSize }) => {
        total += originalSize;
        check(
          /^[a-zA-Z0-9_-]+\.[a-zA-Z0-9]+$/.test(name) &&
            !names.has(name) &&
            names.size < 80 &&
            total <= limit * 4,
        );
        names.add(name);
        return true;
      },
    });
    function read(name: string) {
      const data = files[name];
      check(data && data.length <= 8000000);
      return JSON.parse(Buffer.from(data).toString("utf8"));
    }
    const manifest = read("manifest.json");
    check(Object.keys(manifest).length === names.size - 1);
    for (const name of names)
      if (name !== "manifest.json") {
        const value = files[name];
        check(value && manifest[name] === digest(value));
      }
    for (const name of ["points.csv", "report.html", "junit.xml"]) check(names.has(name));
    const result = read("result.json"),
      scope = read("scope.json");
    check(
      result.schema === "inferrun.result/v1" &&
        [0, 10, 20, 30].includes(result.code) &&
        scope.schema === "inferrun.compose/v1",
    );
    check(typeof scope.model === "string" && scope.model.length > 0 && scope.model.length <= 512);
    check(
      Array.isArray(scope.points) &&
        scope.points.length &&
        Array.isArray(result.points) &&
        scope.points.length === result.points.length,
    );
    if (result.code === 0) {
      check(names.has("assets.json"));
      if (scope.mode === "suite") {
        const probe = read("probe.json");
        check(probe.model === scope.model);
        if (scope.math)
          check(
            read("grading.json").length === scope.math &&
              probe.grading_sha === manifest["grading.json"],
          );
      }
    }
    const ids = new Set();
    for (const [i, p] of scope.points.entries()) {
      const r = result.points[i];
      check(
        typeof p.id === "string" && !ids.has(p.id) && Number.isSafeInteger(p.count) && p.count > 0,
      );
      ids.add(p.id);
      for (const [key, value] of Object.entries(p)) check(isDeepStrictEqual(r[key], value));
      if (!result.code) check(r.code === 0);
      if (r.code === 0) {
        const requests = read(`${p.id}-requests.json`);
        check(r.completed === p.count && Array.isArray(requests) && requests.length === p.count);
        if (scope.gate || p.gate)
          check(
            r.tpot_n >= 128 &&
              Number.isFinite(r.tpot_p95_ms) &&
              r.tpot_p95_ms >= 0 &&
              r.tpot_p95_ms <= 50,
          );
      }
    }
    return {
      sha256: digest(bytes),
      model: String(scope.model),
      code: Number(result.code),
      points: scope.points.length as number,
    };
  } catch {
    throw new BadRequestException("Invalid InferRun archive");
  }
}
