import { createHash } from "node:crypto";
import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { inspectArchive } from "./archive.js";

function fixture(count = 1, gate = false, extra: Record<string, Uint8Array> = {}) {
  const p = { id: "p01", count };
  const files: Record<string, Uint8Array> = {
    "result.json": strToU8(
      JSON.stringify({
        schema: "inferrun.result/v1",
        code: 0,
        points: [{ ...p, code: 0, completed: count }],
      }),
    ),
    "scope.json": strToU8(
      JSON.stringify({ schema: "inferrun.compose/v1", model: "ir", points: [p], gate }),
    ),
    "p01-requests.json": strToU8("[{}]"),
    "assets.json": strToU8("{}"),
    "points.csv": strToU8("a"),
    "report.html": strToU8("a"),
    "junit.xml": strToU8("a"),
    ...extra,
  };
  const manifest = Object.fromEntries(
    Object.entries(files).map(([key, value]) => [
      key,
      createHash("sha256").update(value).digest("hex"),
    ]),
  );
  return { ...files, "manifest.json": strToU8(JSON.stringify(manifest)) };
}
describe("InferRun ZIP", () => {
  it("identifies a complete archive by its bytes", () => {
    const bytes = Buffer.from(zipSync(fixture()));
    expect(inspectArchive(bytes)).toEqual({
      model: "ir",
      code: 0,
      points: 1,
      sha256: createHash("sha256").update(bytes).digest("hex"),
    });
  });
  it("rejects unsafe paths, tampering, incomplete records and missing gate evidence", () => {
    for (const files of [
      fixture(1, false, { "../x": strToU8("a") }),
      { ...fixture(), "points.csv": strToU8("changed") },
      fixture(2),
      fixture(1, true),
    ])
      expect(() => inspectArchive(Buffer.from(zipSync(files)))).toThrow("Invalid InferRun archive");
  });
});

import { randomUUID } from "node:crypto";
import { ConfigService } from "@nestjs/config";
import { PrismaService } from "../../database/prisma.service.js";
import { ArchiveService } from "./inferrun.module.js";

it("stores one copy per owner and preserves the original ZIP across connections", async () => {
  const owner = randomUUID();
  const first = new PrismaService(new ConfigService());
  const second = new PrismaService(new ConfigService());
  const bytes = Buffer.from(zipSync(fixture()));
  try {
    await first.user.create({
      data: { id: owner, email: `${owner}@example.invalid`, passwordHash: "disabled" },
    });
    const service = new ArchiveService(first);
    const { sha256 } = await service.save(owner, bytes);
    await service.save(owner, bytes);
    await first.$disconnect();
    const reconnected = new ArchiveService(second);
    expect(await reconnected.list(owner)).toHaveLength(1);
    expect(await reconnected.get(owner, sha256)).toEqual(bytes);
    await expect(reconnected.get(randomUUID(), sha256)).rejects.toThrow();
  } finally {
    await second.user.deleteMany({ where: { id: owner } });
    await Promise.all([first.$disconnect(), second.$disconnect()]);
  }
});

import { ConfigModule } from "@nestjs/config";
import { JwtService } from "@nestjs/jwt";
import { PassportModule } from "@nestjs/passport";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { DatabaseModule } from "../../database/database.module.js";
import { JwtStrategy } from "../auth/jwt.strategy.js";
import { InferRunModule } from "./inferrun.module.js";

it("imports via multipart, enforces JWT ownership and returns a ZIP attachment", async () => {
  const secret = randomUUID();
  const module = await Test.createTestingModule({
    imports: [
      ConfigModule.forRoot({
        isGlobal: true,
        ignoreEnvFile: true,
        load: [() => ({ JWT_ACCESS_SECRET: secret })],
      }),
      PassportModule,
      DatabaseModule,
      InferRunModule,
    ],
    providers: [JwtStrategy],
  }).compile();
  const app = module.createNestApplication();
  app.setGlobalPrefix("api");
  await app.init();
  const db = app.get(PrismaService);
  const id = randomUUID();
  const bearer = (sub: string) => `Bearer ${new JwtService({ secret }).sign({ sub })}`;
  const api = request(app.getHttpServer());
  const path = "/api/inferrun/archives";
  try {
    await db.user.create({
      data: { id, email: `${id}@example.invalid`, passwordHash: "disabled" },
    });
    await api.get(path).expect(401);
    const bytes = Buffer.from(zipSync(fixture()));
    const base = "/api/inferrun";
    const owner = bearer(id);
    const runner = await api
      .post(base + "/runners")
      .set("Authorization", owner)
      .send({ name: "lab" })
      .expect(201);
    const runnerId = runner.body.id;
    const token = "Bearer " + runner.body.token;
    const poll = () =>
      api
        .post(base + "/agent/poll")
        .set("Authorization", token)
        .send({ plans: ["demo"] });
    const queue = () =>
      api
        .post(base + "/tasks")
        .set("Authorization", owner)
        .send({ runnerId, plan: "demo" })
        .expect(201);
    await api
      .post(base + "/agent/poll")
      .send({ plans: ["demo"] })
      .expect(401);
    await poll().expect(201);
    await api
      .post(base + "/tasks")
      .set("Authorization", bearer(randomUUID()))
      .send({ runnerId, plan: "demo" })
      .expect(404);
    await api
      .post(base + "/tasks")
      .set("Authorization", owner)
      .send({ runnerId, plan: "unlisted" })
      .expect(409);
    const firstJob = await queue();
    const queued = await queue();
    const pulls = await Promise.all([poll().expect(201), poll().expect(201)]);
    const claims = pulls.map((p) => p.body.task).filter(Boolean);
    expect(claims).toHaveLength(1);
    const claim = claims[0];
    expect(claim.id).toEqual(firstJob.body.id);
    const agent = base + "/agent/" + claim.id;
    const headers = { Authorization: token, "x-run-lease": claim.lease };
    await api
      .post(agent + "/heartbeat")
      .set({ ...headers, "x-run-lease": randomUUID() })
      .expect(404);
    await api
      .post(agent + "/heartbeat")
      .set(headers)
      .expect(201);
    await api
      .delete(base + "/tasks/" + claim.id)
      .set("Authorization", owner)
      .expect(409);
    await api
      .delete(base + "/tasks/" + queued.body.id)
      .set("Authorization", owner)
      .expect(200);
    await api
      .post(agent + "/result")
      .set(headers)
      .attach("file", Buffer.from("invalid"), "result.zip")
      .expect(400);
    for (let i = 0; i < 2; i++) {
      const done = await api
        .post(agent + "/result")
        .set(headers)
        .attach("file", bytes, "result.zip")
        .expect(201);
      expect(done.body).toMatchObject({
        status: "completed",
        code: 0,
        sha256: inspectArchive(bytes).sha256,
      });
    }
    expect(await db.inferRunArchive.count({ where: { ownerId: id } })).toBe(1);
    const expired = await queue();
    const old = (await poll()).body.task;
    await db.inferTask.update({ where: { id: expired.body.id }, data: { expiresAt: new Date(0) } });
    await api
      .post(base + "/agent/" + old.id + "/result")
      .set({ Authorization: token, "x-run-lease": old.lease })
      .attach("file", bytes, "result.zip")
      .expect(409);
    expect((await poll()).body.task).toBeNull();
    const snapshot = await api
      .get(base + "/dispatch")
      .set("Authorization", owner)
      .expect(200);
    expect(snapshot.body.tasks.map((t: { status: string }) => t.status)).toContain("expired");
    expect(JSON.stringify(snapshot.body)).not.toContain(old.lease);
    await api
      .delete(base + "/runners/" + runnerId)
      .set("Authorization", owner)
      .expect(200);
    await poll().expect(401);
    const res = await api
      .post(path)
      .set("Authorization", bearer(id))
      .attach("file", bytes, "result.zip")
      .expect(201);
    expect(res.body.sha256).toBe(inspectArchive(bytes).sha256);
    const pair = Buffer.from(
      zipSync({
        "request.json": strToU8("{}"),
        "summary.json": strToU8("{}"),
        "baseline.zip": bytes,
        "candidate.zip": bytes,
      }),
    );
    const imported = await api
      .post(path + "/import")
      .set("Authorization", bearer(id))
      .attach("file", pair, "pair.zip")
      .expect(201);
    expect(imported.body.map((r: { sha256: string }) => r.sha256)).toEqual([
      res.body.sha256,
      res.body.sha256,
    ]);
    await api
      .get(path + "/" + res.body.sha256 + "/metrics")
      .set("Authorization", bearer(randomUUID()))
      .expect(404);
    const detail = await api
      .get(path + "/" + res.body.sha256 + "/metrics")
      .set("Authorization", bearer(id))
      .expect(200);
    expect(detail.body.points[0]).toMatchObject({ id: "p01", completed: 1, code: 0 });
    const item = `${path}/${res.body.sha256}`;
    await api.get(item).set("Authorization", bearer(randomUUID())).expect(404);
    await api
      .get(item)
      .set("Authorization", bearer(id))
      .expect("Content-Type", /application\/zip/)
      .expect("Content-Disposition", /attachment/)
      .expect(200);
    await api
      .post(path)
      .set("Authorization", bearer(id))
      .attach("file", Buffer.from("invalid"), "bad.zip")
      .expect(400);
  } finally {
    await db.user.deleteMany({ where: { id } });
    await app.close();
  }
});
