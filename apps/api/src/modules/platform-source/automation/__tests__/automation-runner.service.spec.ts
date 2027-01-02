import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  startPostgres,
  type TestDatabase,
} from "../../../../../test/helpers/postgres-container.js";
import type { PrismaService } from "../../../../database/prisma.service.js";
import { AutomationRunnerService } from "../automation-runner.service.js";

let db: TestDatabase;
let prisma: PrismaClient;
let userId: string;
let otherUserId: string;
let sourceId: string;
let connId: string;
let modelId: string;
let revId: string;
let evaluationId: string;

const deps = {
  connections: { getOwnedDecrypted: vi.fn(async () => ({ id: "c" })) },
  diagnostics: { run: vi.fn(async () => ({ diagnosticsRunId: "d1", success: true, results: [] })) },
  runs: { create: vi.fn(), cancel: vi.fn(async () => {}) },
  notify: { emit: vi.fn(async () => {}) },
  sync: { setReadyListener: vi.fn(), setCancelRunsListener: vi.fn() },
};

function svc() {
  return new AutomationRunnerService(
    prisma as unknown as PrismaService,
    deps.connections as never,
    deps.diagnostics as never,
    deps.runs as never,
    deps.notify as never,
    deps.sync as never,
  );
}

const summary = (tps: number) => ({
  tool: "guidellm",
  data: { outputTokensPerSecond: { mean: tps }, ttft: { p95: 100 }, itl: { p95: 20 } },
});

async function tickUntilDone(s: AutomationRunnerService, runId: string, max = 10) {
  for (let i = 0; i < max; i++) {
    await prisma.automationRun.updateMany({ where: { id: runId }, data: { lockedUntil: null } });
    await s.tick();
    const r = await prisma.automationRun.findUniqueOrThrow({ where: { id: runId } });
    if (r.status === "completed" || r.status === "cancelled") return r;
  }
  throw new Error("run did not finish");
}

beforeAll(async () => {
  db = await startPostgres();
  prisma = new PrismaClient({ datasources: { db: { url: db.url } } });
  const u = await prisma.user.create({
    data: { email: `auto-${Date.now()}@t`, passwordHash: "x", roles: [] },
  });
  userId = u.id;
  otherUserId = (
    await prisma.user.create({
      data: { email: `auto-other-${Date.now()}@t`, passwordHash: "x", roles: [] },
    })
  ).id;
  const ev = await prisma.evaluation.create({
    data: { userId, name: "smoke", samples: [], totalSamples: 0 },
  });
  evaluationId = ev.id;
}, 120_000);

afterAll(async () => {
  await prisma.$disconnect();
  await db.teardown();
});

beforeEach(async () => {
  vi.clearAllMocks();
  await prisma.platformSource.deleteMany({});
  const s = await prisma.platformSource.create({
    data: { userId, name: "gs", baseUrl: "http://gs", apiKeyCipher: "x" },
  });
  sourceId = s.id;
  // platformSource.deleteMany cascades away the previous DiscoveredModel row
  // but the Connection it pointed at (onDelete: SetNull, not Cascade) — plus
  // its EvaluationRun history (onDelete: Restrict on endpointAId) — survives
  // across tests. A fixed name "c" would collide with the prior test's row
  // on the (user_id, name) unique constraint, so give each test its own.
  const c = await prisma.connection.create({
    data: {
      userId,
      name: `c-${Date.now()}-${Math.random()}`,
      baseUrl: "http://gs/v1",
      apiKeyCipher: "",
      model: "qwen",
      category: "chat",
    },
  });
  connId = c.id;
  const dm = await prisma.discoveredModel.create({
    data: {
      sourceId,
      externalId: "7",
      name: "qwen",
      categories: ["llm"],
      status: "active",
      routeName: "qwen",
      connectionId: connId,
      automationEnabled: true,
      evaluationId,
      gateConfig: { passRateMin: 0.9 },
    },
  });
  modelId = dm.id;
  const rev = await prisma.deploymentRevision.create({
    data: { discoveredModelId: modelId, fingerprint: "f1", snapshot: {}, readyAt: new Date() },
  });
  revId = rev.id;
  await prisma.discoveredModel.update({
    where: { id: modelId },
    data: { currentRevisionId: revId },
  });
  deps.runs.create.mockImplementation(async () => {
    const r = await prisma.evaluationRun.create({
      data: {
        userId,
        evaluationId,
        evaluationVersion: 1,
        evaluationSnapshot: {},
        endpointAId: connId,
        gateConfig: { passRateMin: 0.9 },
        status: "COMPLETED",
        gateResult: "PASSED",
        totalSamples: 0,
      },
    });
    return r;
  });
});

describe("AutomationRunnerService", () => {
  it("enqueue is idempotent on triggerKey", async () => {
    const s = svc();
    const a = await s.enqueue({
      discoveredModelId: modelId,
      revisionId: revId,
      trigger: "revision",
      triggerKey: `revision:${revId}`,
    });
    const b = await s.enqueue({
      discoveredModelId: modelId,
      revisionId: revId,
      trigger: "revision",
      triggerKey: `revision:${revId}`,
    });
    expect(a).not.toBeNull();
    expect(b).toBeNull();
  });

  it("diagnostics and quality gate pass", async () => {
    const s = svc();
    const id = (await s.enqueue({
      discoveredModelId: modelId,
      revisionId: revId,
      trigger: "manual",
      triggerKey: "manual:1",
    }))!;
    const r = await tickUntilDone(s, id);
    expect(r.verdict).toBe("passed");
    expect(deps.diagnostics.run).toHaveBeenCalledWith(userId, expect.anything(), {
      connectionId: connId,
      probes: ["chat-text"],
    });
    expect(deps.runs.create).toHaveBeenCalledWith(userId, {
      evaluationId,
      endpointAId: connId,
      gateConfig: { passRateMin: 0.9 },
    });
    expect(deps.notify.emit).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: "automation.passed", userId, connectionId: connId }),
    );
  });

  it("diagnostics failure stops pipeline with failed verdict", async () => {
    deps.diagnostics.run.mockResolvedValueOnce({
      diagnosticsRunId: "d2",
      success: false,
      results: [],
    });
    const s = svc();
    const id = (await s.enqueue({
      discoveredModelId: modelId,
      revisionId: revId,
      trigger: "manual",
      triggerKey: "manual:2",
    }))!;
    const r = await tickUntilDone(s, id);
    expect(r.verdict).toBe("failed");
    expect(deps.runs.create).not.toHaveBeenCalled();
    expect(deps.notify.emit).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: "automation.failed" }),
    );
  });

  it("new revision supersedes running run of same model", async () => {
    const s = svc();
    const old = (await s.enqueue({
      discoveredModelId: modelId,
      revisionId: revId,
      trigger: "manual",
      triggerKey: "manual:5",
    }))!;
    await prisma.automationRun.update({
      where: { id: old },
      data: { status: "running", currentStep: "quality_gate", evaluationRunId: "bx" },
    });
    const rev2 = await prisma.deploymentRevision.create({
      data: { discoveredModelId: modelId, fingerprint: "f2", snapshot: {}, readyAt: new Date() },
    });
    await s.enqueue({
      discoveredModelId: modelId,
      revisionId: rev2.id,
      trigger: "revision",
      triggerKey: `revision:${rev2.id}`,
    });
    const r = await prisma.automationRun.findUniqueOrThrow({ where: { id: old } });
    expect(r).toMatchObject({ status: "cancelled", verdict: "superseded" });
    expect(deps.runs.cancel).toHaveBeenCalledWith(userId, "bx");
  });

  it("only one running run per source", async () => {
    const s = svc();
    const dm2 = await prisma.discoveredModel.create({
      data: {
        sourceId,
        externalId: "8",
        name: "m2",
        status: "active",
        connectionId: null,
        automationEnabled: true,
        steps: ["diagnostics"],
      },
    });
    const rev2 = await prisma.deploymentRevision.create({
      data: { discoveredModelId: dm2.id, fingerprint: "g", snapshot: {} },
    });
    await s.enqueue({
      discoveredModelId: modelId,
      revisionId: revId,
      trigger: "manual",
      triggerKey: "manual:6",
    });
    await s.enqueue({
      discoveredModelId: dm2.id,
      revisionId: rev2.id,
      trigger: "manual",
      triggerKey: "manual:7",
    });
    deps.runs.create.mockImplementationOnce(async () =>
      prisma.evaluationRun.create({
        data: {
          userId,
          evaluationId,
          evaluationVersion: 1,
          evaluationSnapshot: {},
          endpointAId: connId,
          gateConfig: {},
          status: "RUNNING",
          totalSamples: 0,
        },
      }),
    );
    await s.tick();
    await s.tick();
    expect(await prisma.automationRun.count({ where: { sourceId, status: "running" } })).toBe(1);
  });

  it("scanSchedules enqueues due models and advances nextScheduledAt", async () => {
    const now = new Date("2026-09-22T00:00:00Z");
    await prisma.discoveredModel.update({
      where: { id: modelId },
      data: { schedule: "daily", nextScheduledAt: new Date("2026-09-21T23:59:00Z") },
    });
    const n = await svc().scanSchedules(now);
    expect(n).toBe(1);
    const dm = await prisma.discoveredModel.findUniqueOrThrow({ where: { id: modelId } });
    expect(dm.nextScheduledAt?.toISOString()).toBe("2026-09-23T00:00:00.000Z");
    expect(
      await prisma.automationRun.count({
        where: { discoveredModelId: modelId, trigger: "schedule" },
      }),
    ).toBe(1);
  });

  it("quality gate evaluation run FAILED yields error verdict", async () => {
    deps.runs.create.mockImplementationOnce(async () =>
      prisma.evaluationRun.create({
        data: {
          userId,
          evaluationId,
          evaluationVersion: 1,
          evaluationSnapshot: {},
          endpointAId: connId,
          gateConfig: {},
          status: "FAILED",
          totalSamples: 0,
        },
      }),
    );
    const s = svc();
    const id = (await s.enqueue({
      discoveredModelId: modelId,
      revisionId: revId,
      trigger: "manual",
      triggerKey: "manual:qgfail",
    }))!;
    const r = await tickUntilDone(s, id);
    expect(r.verdict).toBe("error");
  });

  it("quality gate WARNING passes with the warning recorded", async () => {
    deps.runs.create.mockImplementationOnce(async () =>
      prisma.evaluationRun.create({
        data: {
          userId,
          evaluationId,
          evaluationVersion: 1,
          evaluationSnapshot: {},
          endpointAId: connId,
          gateConfig: {},
          status: "COMPLETED",
          gateResult: "WARNING",
          totalSamples: 0,
        },
      }),
    );
    const s = svc();
    const id = (await s.enqueue({
      discoveredModelId: modelId,
      revisionId: revId,
      trigger: "manual",
      triggerKey: "manual:warn",
    }))!;
    const r = await tickUntilDone(s, id);
    expect(r.verdict).toBe("passed");
    expect((r.summary as { gateWarning?: boolean }).gateWarning).toBe(true);
  });

  it("scanSchedules skips models whose platform source is disabled", async () => {
    const now = new Date("2026-09-22T00:00:00Z");
    await prisma.discoveredModel.update({
      where: { id: modelId },
      data: { schedule: "daily", nextScheduledAt: new Date("2026-09-21T23:59:00Z") },
    });
    await prisma.platformSource.update({ where: { id: sourceId }, data: { enabled: false } });

    expect(await svc().scanSchedules(now)).toBe(0);
    expect(await prisma.automationRun.count({ where: { discoveredModelId: modelId } })).toBe(0);

    // Re-enabling the source resumes the schedule.
    await prisma.platformSource.update({ where: { id: sourceId }, data: { enabled: true } });
    expect(await svc().scanSchedules(now)).toBe(1);
  });

  it("promotePending leaves pending runs pending while the source is disabled", async () => {
    const s = svc();
    const id = (await s.enqueue({
      discoveredModelId: modelId,
      revisionId: revId,
      trigger: "manual",
      triggerKey: "manual:srcoff",
    }))!;
    await prisma.platformSource.update({ where: { id: sourceId }, data: { enabled: false } });

    await s.tick();

    expect((await prisma.automationRun.findUniqueOrThrow({ where: { id } })).status).toBe(
      "pending",
    );
    expect(deps.diagnostics.run).not.toHaveBeenCalled();
  });

  // --- Minor 7: cancel() must not overwrite a run that just completed ---

  it("cancel() leaves a run that completes inside its read-then-write window alone", async () => {
    const s = svc();
    const id = (await s.enqueue({
      discoveredModelId: modelId,
      revisionId: revId,
      trigger: "manual",
      triggerKey: "manual:cancelrace",
    }))!;
    await prisma.automationRun.update({
      where: { id },
      data: { status: "running", currentStep: "quality_gate", evaluationRunId: "bx" },
    });

    // Patch the delegate directly (vi.spyOn(...).mockRestore() leaves a Prisma
    // delegate method undefined for later tests) so the row completes in the
    // window between cancel()'s read and its write.
    const delegate = prisma.automationRun as unknown as Record<string, unknown>;
    const real = prisma.automationRun.findUnique.bind(prisma.automationRun);
    delegate.findUnique = async (args: unknown) => {
      const row = await real(args as never);
      // The run finishes (and fires its automation.passed notification) here.
      await prisma.automationRun.update({
        where: { id },
        data: { status: "completed", verdict: "passed", finishedAt: new Date() },
      });
      delegate.findUnique = real;
      return row;
    };

    try {
      await s.cancel(id, "superseded");
    } finally {
      delegate.findUnique = real;
    }

    const after = await prisma.automationRun.findUniqueOrThrow({ where: { id } });
    expect(after.status).toBe("completed");
    expect(after.verdict).toBe("passed");
    // …and its already-finished child job was not cancelled behind its back.
    expect(deps.runs.cancel).not.toHaveBeenCalled();
  });

  // --- Important 2: sync's removed-model cancellation goes through cancel() ---

  it("registers a cancel-runs listener that cancels the run and its child quality run", async () => {
    const s = svc();
    s.onModuleInit();
    const listener = deps.sync.setCancelRunsListener.mock.calls[0]?.[0] as (
      discoveredModelId: string,
      reason: string,
    ) => Promise<void>;
    expect(listener).toBeTypeOf("function");

    const id = (await s.enqueue({
      discoveredModelId: modelId,
      revisionId: revId,
      trigger: "manual",
      triggerKey: "manual:removed",
    }))!;
    await prisma.automationRun.update({
      where: { id },
      data: { status: "running", currentStep: "quality_gate", evaluationRunId: "b-removed" },
    });

    await listener(modelId, "model removed from GPUStack");

    const after = await prisma.automationRun.findUniqueOrThrow({ where: { id } });
    expect(after.status).toBe("cancelled");
    expect((after.summary as { reason?: string }).reason).toBe("model removed from GPUStack");
    // The whole point: the child GPU job is cancelled, which a raw
    // updateMany inside SourceSyncService could never do.
    expect(deps.runs.cancel).toHaveBeenCalledWith(userId, "b-removed");
  });

  it("a step throwing finishes the run with error and frees the source's running slot", async () => {
    deps.diagnostics.run.mockImplementationOnce(async () => {
      throw new Error("k8s exploded");
    });
    const s = svc();
    const id = (await s.enqueue({
      discoveredModelId: modelId,
      revisionId: revId,
      trigger: "manual",
      triggerKey: "manual:throw",
    }))!;
    const r = await tickUntilDone(s, id);
    expect(r.verdict).toBe("error");
    expect(await prisma.automationRun.count({ where: { sourceId, status: "running" } })).toBe(0);
  });
});
