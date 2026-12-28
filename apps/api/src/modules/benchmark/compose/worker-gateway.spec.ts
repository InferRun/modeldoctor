import { mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { validateEnv } from "../../../config/env.schema.js";
import { LocalReportStorage } from "../storage/local-report-storage.js";
import { WorkerGateway } from "./worker-gateway.js";

const row = { id: "run", driverHandle: "compose:attempt", status: "running", tool: "vegeta" };
function fixture() {
  const db = {
    benchmark: {
      findFirst: vi.fn().mockResolvedValue(row),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      findMany: vi.fn().mockResolvedValue([row]),
    },
  };
  const repo = { findById: vi.fn().mockResolvedValue(row), updateGuarded: vi.fn() };
  const service = {
    prepareCommand: vi.fn().mockResolvedValue({
      argv: ["vegeta"],
      outputFiles: {},
      inputFiles: { "request.json": "{}" },
    }),
  };
  const reports = { tryLoad: vi.fn() };
  const storage = { exists: vi.fn().mockResolvedValue(false), readJson: vi.fn() };
  const sse = { publish: vi.fn(), close: vi.fn() };
  const gateway = new WorkerGateway(
    { get: () => "vegeta" } as never,
    db as never,
    repo as never,
    service as never,
    reports as never,
    storage as never,
    sse as never,
    {} as never,
  );
  return { gateway, db, repo, service, reports, storage, sse };
}

describe("Compose", () => {
  it("requires a worker secret, not S3 or a kubeconfig for local reports", () => {
    const base = {
      DATABASE_URL: "postgresql://localhost/db",
      BENCHMARK_DRIVER: "compose",
      MD_OUTPUT_DIR: "/reports",
      S3_ENDPOINT: "",
      JWT_ACCESS_SECRET: "x".repeat(32),
      ALERTMANAGER_WEBHOOK_SECRET: "y".repeat(32),
      CONNECTION_API_KEY_ENCRYPTION_KEY: Buffer.alloc(32).toString("base64"),
    };
    expect(() => validateEnv(base)).toThrow("COMPOSE_WORKER_TOKEN");
    const env = validateEnv({ ...base, COMPOSE_WORKER_TOKEN: "x".repeat(32) });
    expect(env.S3_ENDPOINT).toBeUndefined();
    expect(() => validateEnv({ ...base, BENCHMARK_DRIVER: "k8s" })).toThrow("RUNNER_IMAGE");
  });
  it("reads local reports but rejects paths outside the volume", async () => {
    const dir = await mkdtemp(join(tmpdir(), "reports-"));
    try {
      const storage = new LocalReportStorage(dir);
      await writeFile(join(dir, "data"), '{"ok":true}');
      await symlink(join(dir, "data"), join(dir, "link"));
      expect(await storage.readJson("data")).toEqual({ ok: true });
      expect(await storage.exists("missing")).toBe(false);
      await expect(storage.readBytes("../x")).rejects.toThrow("Invalid report path");
      await expect(storage.readBytes("link")).rejects.toThrow("Invalid report path");
    } finally {
      await rm(dir, { recursive: true });
    }
  });
  it("claims once with compare-and-set before resolving credentials", async () => {
    const { gateway, db, service } = fixture();
    await expect(gateway.claim("guidellm")).rejects.toThrow("disabled");
    db.benchmark.updateMany.mockResolvedValueOnce({ count: 0 });
    expect(await gateway.claim("vegeta")).toBeNull();
    expect(service.prepareCommand).not.toHaveBeenCalled();
    expect(await gateway.claim("vegeta")).toMatchObject({
      handle: row.driverHandle,
      env: { MD_BENCHMARK_ID: row.id },
      files: { "request.json": "{}" },
    });
    expect(db.benchmark.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: row.id, status: "submitted", driverHandle: row.driverHandle },
      }),
    );
  });
  it("stops canceled work and ignores late completion", async () => {
    const { gateway, db, reports } = fixture();
    db.benchmark.findFirst.mockResolvedValue(null);
    expect(
      await gateway.heartbeat({ id: row.id, handle: row.driverHandle, lines: [], exit: 0 }),
    ).toEqual({ stop: true });
    expect(reports.tryLoad).not.toHaveBeenCalled();
  });
  it("forwards logs, loads successful reports and guards failures", async () => {
    const { gateway, reports, sse, repo } = fixture();
    const msg = { id: row.id, handle: row.driverHandle, lines: ["example"] };
    await gateway.heartbeat({ ...msg, exit: 0 });
    expect(sse.publish).toHaveBeenCalledWith(row.id, expect.objectContaining({ line: "example" }));
    expect(reports.tryLoad).toHaveBeenCalledWith(row.id);
    await gateway.heartbeat({ ...msg, exit: 1 });
    expect(repo.updateGuarded).toHaveBeenCalledWith(
      row.id,
      ["running"],
      expect.objectContaining({ status: "failed" }),
    );
  });
  it("allows restart grace then recovers a completed report without repeating work", async () => {
    vi.useFakeTimers();
    try {
      const { gateway, storage, reports, repo } = fixture();
      await gateway.reconcile();
      expect(storage.exists).not.toHaveBeenCalled();
      vi.advanceTimersByTime(61000);
      storage.exists.mockResolvedValueOnce(true);
      storage.readJson.mockResolvedValue({ exitCode: 0 });
      await gateway.reconcile();
      expect(reports.tryLoad).toHaveBeenCalledWith(row.id);
      await gateway.reconcile();
      expect(repo.updateGuarded).toHaveBeenCalledWith(
        row.id,
        ["running"],
        expect.objectContaining({ status: "failed" }),
      );
    } finally {
      vi.useRealTimers();
    }
  });
});
