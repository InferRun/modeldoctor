import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import { reportStorageKeys } from "@modeldoctor/contracts";
import { byTool, type ToolName } from "@modeldoctor/tool-adapters";
import { Inject, Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { z } from "zod";
import type { Env } from "../../../config/env.schema.js";
import { PrismaService } from "../../../database/prisma.service.js";
import { NotifyService } from "../../notifications/notify.service.js";
import { BenchmarkRepository } from "../benchmark.repository.js";
import { BenchmarkService } from "../benchmark.service.js";
import type { BenchmarkRunInput, BenchmarkRunner } from "../benchmark-runner.js";
import { SseHub } from "../sse/sse-hub.service.js";
import { ReportLoader } from "../storage/report-loader.js";
import { REPORT_STORAGE, type ReportStorage } from "../storage/report-storage.js";

export class ComposeRunner implements BenchmarkRunner {
  // The service persists the handle and submitted status together. No plaintext job queue.
  async start(input: BenchmarkRunInput) {
    return { handle: `compose:${randomUUID()}${input.resume ? ":resume" : ""}` };
  }
  // Cancellation/deletion is observed on the next worker heartbeat.
  async cancel(_handle: string) {}
  async deleteRun(_id: string) {}
}
const update = z.object({
  id: z.string(),
  handle: z.string(),
  lines: z.array(z.string()).max(100).default([]),
  exit: z.number().int().optional(),
});
const grace = 60000;

/** Single API replica. Private Compose network only, never published via the web listener. */
@Injectable()
export class WorkerGateway {
  private server?: Server;
  private timer?: NodeJS.Timeout;
  private readonly seen = new Map<string, number>();
  private readonly log = new Logger(WorkerGateway.name);
  private readonly finishing = new Set<string>();
  private readonly boot = Date.now();
  constructor(
    private readonly config: ConfigService<Env, true>,
    private readonly db: PrismaService,
    private readonly repo: BenchmarkRepository,
    private readonly service: BenchmarkService,
    private readonly reports: ReportLoader,
    @Inject(REPORT_STORAGE) private readonly storage: ReportStorage,
    private readonly sse: SseHub,
    private readonly notify: NotifyService,
  ) {}
  async onModuleInit() {
    if (this.config.get("BENCHMARK_DRIVER", { infer: true }) !== "compose") return;
    const token = this.config.getOrThrow("COMPOSE_WORKER_TOKEN", { infer: true });
    const server = createServer(async (req, res) => {
      if (req.method !== "POST" || req.headers.authorization !== `Bearer ${token}`) {
        res.writeHead(403).end();
        return;
      }
      try {
        let body = "";
        req.setEncoding("utf8");
        for await (const chunk of req) {
          body += chunk;
          if (body.length > 262144) {
            res.writeHead(413).end();
            return;
          }
        }
        const data = JSON.parse(body);
        const result =
          req.url === "/claim"
            ? await this.claim(z.string().parse(data.tool))
            : req.url === "/update"
              ? await this.heartbeat(update.parse(data))
              : null;
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify(result));
      } catch (err) {
        this.log.warn(`Worker request failed: ${(err as Error).name}`);
        res.writeHead(500).end();
      }
    });
    this.server = server;
    await new Promise<void>((ok, fail) => {
      server.once("error", fail);
      server.listen(3002, "0.0.0.0", ok);
    });
    this.timer = setInterval(
      () => void this.reconcile().catch(() => this.log.warn("Worker reconciliation failed")),
      10000,
    );
  }
  onModuleDestroy() {
    clearInterval(this.timer);
    this.server?.close();
  }
  async claim(tool: string) {
    if (!this.config.get("COMPOSE_TOOLS", { infer: true }).split(",").includes(tool))
      throw new Error("Tool disabled");
    const row = await this.db.benchmark.findFirst({
      where: { tool, status: "submitted", driverHandle: { startsWith: "compose:" } },
      orderBy: { createdAt: "asc" },
    });
    if (!row?.driverHandle) return null;
    const { id, driverHandle: handle } = row;
    const claimed = await this.db.benchmark.updateMany({
      where: { id, status: "submitted", driverHandle: handle },
      data: { status: "running", startedAt: new Date() },
    });
    if (!claimed.count) return null;
    this.seen.set(handle, Date.now());
    try {
      const current = await this.repo.findById(id);
      if (current?.status !== "running" || current.driverHandle !== handle) return null;
      const plan = await this.service.prepareCommand(current);
      const checkpoint = byTool(tool as ToolName).checkpointDir;
      const env = {
        ...plan.env,
        ...plan.secretEnv,
        MD_BENCHMARK_ID: id,
        MD_ARGV: JSON.stringify(plan.argv),
        MD_OUTPUT_FILES: JSON.stringify(plan.outputFiles),
        ...(checkpoint
          ? { MD_CHECKPOINT_DIR: checkpoint, MD_RESUME: handle.endsWith(":resume") ? "1" : "0" }
          : {}),
      };
      return { id, handle, env, files: plan.inputFiles ?? {} };
    } catch {
      await this.fail(id, handle, "Failed to prepare worker command");
      return null;
    }
  }
  async heartbeat(msg: z.infer<typeof update>) {
    const { id, handle, lines, exit } = msg;
    const row = await this.db.benchmark.findFirst({
      where: { id, status: "running", driverHandle: handle },
      select: { tool: true },
    });
    if (!row || !handle.startsWith("compose:")) return { stop: true };
    this.seen.set(handle, Date.now());
    const adapter = byTool(row.tool as ToolName);
    let progress: number | undefined;
    for (const line of lines) {
      let evt: ReturnType<typeof adapter.parseProgress> = null;
      try {
        evt = adapter.parseProgress(line);
      } catch {
        this.log.debug("Unrecognized progress line");
      }
      evt ??= { kind: "log" as const, level: "info" as const, line };
      this.sse.publish(id, evt);
      if (evt.kind === "progress") progress = evt.pct;
    }
    if (progress !== undefined) await this.repo.updateGuarded(id, ["running"], { progress });
    if (exit !== undefined) await this.finish(id, handle, exit);
    return { stop: false };
  }
  private async fail(id: string, handle: string, reason: string) {
    const row = await this.repo.updateGuarded(id, ["running"], {
      status: "failed",
      statusMessage: reason,
      completedAt: new Date(),
    });
    this.seen.delete(handle);
    this.sse.close(id);
    if (row?.userId)
      await this.notify.emit({
        eventType: "benchmark.failed",
        userId: row.userId,
        connectionId: row.connectionId ?? undefined,
        payload: { benchmarkId: id, name: row.name, status: "failed", reason },
      });
  }
  private async finish(id: string, handle: string, exit?: number) {
    if (this.finishing.has(handle)) return;
    this.finishing.add(handle);
    try {
      const key = reportStorageKeys(id).result;
      if (exit === undefined && (await this.storage.exists(key)))
        exit = (await this.storage.readJson<{ exitCode: number }>(key)).exitCode;
      if (exit === 0) await this.reports.tryLoad(id);
      else
        await this.fail(
          id,
          handle,
          exit === undefined ? "Worker heartbeat lost" : `Runner exited ${exit}`,
        );
      this.seen.delete(handle);
    } finally {
      this.finishing.delete(handle);
    }
  }
  async reconcile() {
    const rows = await this.db.benchmark.findMany({
      where: { status: "running", driverHandle: { startsWith: "compose:" } },
      select: { id: true, driverHandle: true, startedAt: true },
    });
    const active = new Set(rows.map((row) => row.driverHandle));
    for (const key of this.seen.keys()) if (!active.has(key)) this.seen.delete(key);
    for (const row of rows) {
      const handle = row.driverHandle;
      if (
        handle &&
        Date.now() -
          Math.max(this.boot, this.seen.get(handle) ?? 0, row.startedAt?.getTime() ?? 0) >
          grace
      )
        await this.finish(row.id, handle);
    }
  }
}
