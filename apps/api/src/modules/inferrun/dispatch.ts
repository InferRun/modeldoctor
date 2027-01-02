import { createHash, randomBytes, randomUUID } from "node:crypto";
import {
  BadRequestException,
  Body,
  type CanActivate,
  ConflictException,
  Controller,
  Delete,
  type ExecutionContext,
  Get,
  Header,
  Headers,
  Injectable,
  NotFoundException,
  Param,
  Post,
  UnauthorizedException,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import type { InferRunner, Prisma } from "@prisma/client";
import { z } from "zod";
import { CurrentUser } from "../../common/decorators/current-user.decorator.js";
import { Public } from "../../common/decorators/public.decorator.js";
import { PrismaService } from "../../database/prisma.service.js";
import type { JwtPayload } from "../auth/jwt.strategy.js";
import { JwtAuthGuard } from "../auth/jwt-auth.guard.js";
import { inspectArchive, limit } from "./archive.js";

const key = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,47}$/);
const agentView = { id: true, name: true, lastSeen: true, plans: true };
const taskView = {
  id: true,
  runnerId: true,
  plan: true,
  status: true,
  createdAt: true,
  expiresAt: true,
  sha256: true,
  code: true,
};
const leaseMs = 120000;
const hash = (s: string) => createHash("sha256").update(s).digest("hex");
function parse<T>(schema: z.ZodType<T>, value: unknown) {
  const result = schema.safeParse(value);
  if (!result.success) throw new BadRequestException();
  return result.data;
}
function identity(auth: string | undefined) {
  if (!auth?.match(/^Bearer ir_[a-f0-9]{64}$/)) throw new UnauthorizedException();
  return hash(auth.slice(7));
}
type Tx = Prisma.TransactionClient;
@Injectable()
export class Dispatch implements CanActivate {
  constructor(private readonly db: PrismaService) {}
  // Authenticate before buffering multipart bodies. Check again under lock to fence revocations.
  async canActivate(ctx: ExecutionContext) {
    const tokenHash = identity(ctx.switchToHttp().getRequest().headers.authorization);
    if (!(await this.db.inferRunner.findUnique({ where: { tokenHash }, select: { id: true } })))
      throw new UnauthorizedException();
    return true;
  }
  async locked<T>(
    where: { tokenHash: string } | { id: string; ownerId: string },
    fn: (tx: Tx, runner: InferRunner) => Promise<T>,
  ) {
    return this.db.$transaction(async (tx) => {
      const entry = await tx.inferRunner.findFirst({ where, select: { id: true } });
      if (!entry) throw new NotFoundException();
      await tx.$queryRaw`SELECT id FROM infer_runners WHERE id = ${entry.id} FOR UPDATE`;
      const runner = await tx.inferRunner.findFirst({
        where: { ...where, id: entry.id, NOT: { tokenHash: null } },
      });
      if (!runner) throw new NotFoundException();
      return fn(tx, runner);
    });
  }
}

@Controller("inferrun")
@UseGuards(JwtAuthGuard)
export class TaskController {
  constructor(
    private readonly db: PrismaService,
    private readonly dispatch: Dispatch,
  ) {}
  @Post("runners")
  @Header("Cache-Control", "no-store")
  async add(@CurrentUser() u: JwtPayload, @Body() body: unknown) {
    const { name } = parse(z.object({ name: key }).strict(), body);
    const token = "ir_" + randomBytes(32).toString("hex");
    const runner = await this.db.inferRunner.create({
      data: { name, tokenHash: hash(token), ownerId: u.sub },
      select: agentView,
    });
    return { ...runner, token };
  }
  @Get("dispatch")
  async list(@CurrentUser() u: JwtPayload) {
    const ownerId = u.sub;
    const now = new Date();
    const runners = await this.db.inferRunner.findMany({
      where: { ownerId, tokenHash: { not: null } },
      select: agentView,
      orderBy: { name: "asc" },
    });
    const tasks = await this.db.inferTask.findMany({
      where: { runner: { ownerId } },
      orderBy: { createdAt: "desc" },
      take: 100,
      select: taskView,
    });
    return {
      runners: runners.map((r) => ({
        ...r,
        online: !!r.lastSeen && now.getTime() - r.lastSeen.getTime() < leaseMs,
      })),
      tasks: tasks.map((t) =>
        t.status === "running" && t.expiresAt && t.expiresAt <= now
          ? { ...t, status: "expired" }
          : t,
      ),
    };
  }
  @Delete("runners/:id")
  revoke(@CurrentUser() u: JwtPayload, @Param("id") id: string) {
    return this.dispatch.locked({ id, ownerId: u.sub }, async (tx, r) => {
      await tx.inferTask.updateMany({
        where: { runnerId: r.id, status: { in: ["queued", "running"] } },
        data: { status: "cancelled" },
      });
      return tx.inferRunner.update({
        where: { id: r.id },
        data: { tokenHash: null, plans: [] },
        select: { id: true },
      });
    });
  }
  @Post("tasks")
  queue(@CurrentUser() u: JwtPayload, @Body() body: unknown) {
    const { runnerId, plan } = parse(
      z.object({ runnerId: z.string().uuid(), plan: key }).strict(),
      body,
    );
    return this.dispatch.locked({ id: runnerId, ownerId: u.sub }, async (tx, r) => {
      if (!r.plans.includes(plan) || !r.lastSeen || Date.now() - r.lastSeen.getTime() >= leaseMs)
        throw new ConflictException();
      return tx.inferTask.create({ data: { runnerId, plan }, select: taskView });
    });
  }
  @Delete("tasks/:id")
  async cancel(@CurrentUser() u: JwtPayload, @Param("id") id: string) {
    const changed = await this.db.inferTask.updateMany({
      where: { id, status: "queued", runner: { ownerId: u.sub } },
      data: { status: "cancelled" },
    });
    if (!changed.count) throw new ConflictException();
    return { id };
  }
}

@Controller("inferrun/agent")
@Public()
@UseGuards(Dispatch)
export class AgentController {
  constructor(private readonly dispatch: Dispatch) {}
  @Post("poll")
  @Header("Cache-Control", "no-store")
  poll(@Headers("authorization") auth: string, @Body() body: unknown) {
    const { plans } = parse(z.object({ plans: z.array(key).min(1).max(64) }).strict(), body);
    return this.dispatch.locked({ tokenHash: identity(auth) }, async (tx, r) => {
      const runnerId = r.id,
        now = new Date();
      await tx.inferRunner.update({ where: { id: runnerId }, data: { plans, lastSeen: now } });
      // Expired runs may still consume accelerators. Never replay them automatically.
      await tx.inferTask.updateMany({
        where: { runnerId, status: "running", expiresAt: { lte: now } },
        data: { status: "expired" },
      });
      if (await tx.inferTask.findFirst({ where: { runnerId, status: "running" } }))
        return { task: null };
      const next = await tx.inferTask.findFirst({
        where: { runnerId, status: "queued", plan: { in: plans } },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      });
      if (!next) return { task: null };
      const active = await tx.inferTask.updateMany({
        where: { id: next.id, status: "queued" },
        data: { status: "running", lease: randomUUID(), expiresAt: new Date(Date.now() + leaseMs) },
      });
      if (!active.count) return { task: null };
      return {
        task: await tx.inferTask.findUnique({
          where: { id: next.id },
          select: { id: true, plan: true, lease: true },
        }),
      };
    });
  }
  @Post(":id/heartbeat")
  heartbeat(
    @Headers("authorization") auth: string,
    @Param("id") id: string,
    @Headers("x-run-lease") lease: string,
  ) {
    return this.finish(auth, id, lease, "heartbeat");
  }
  @Post(":id/fail")
  failed(
    @Headers("authorization") auth: string,
    @Param("id") id: string,
    @Headers("x-run-lease") lease: string,
  ) {
    return this.finish(auth, id, lease, "failed");
  }
  @Post(":id/result")
  @UseInterceptors(FileInterceptor("file", { limits: { fileSize: limit, files: 1, fields: 0 } }))
  result(
    @Headers("authorization") auth: string,
    @Param("id") id: string,
    @Headers("x-run-lease") lease: string,
    @UploadedFile() file?: { buffer: Buffer },
  ) {
    if (!file?.buffer) throw new BadRequestException();
    return this.finish(auth, id, lease, "result", file.buffer);
  }
  private finish(
    auth: string,
    id: string,
    lease: string,
    action: "heartbeat" | "failed" | "result",
    content?: Buffer,
  ) {
    const claim = parse(z.string().uuid(), lease);
    const info = content ? inspectArchive(content) : null;
    return this.dispatch.locked({ tokenHash: identity(auth) }, async (tx, r) => {
      const task = await tx.inferTask.findFirst({
        where: { id, runnerId: r.id, lease: claim },
        select: taskView,
      });
      if (!task) throw new NotFoundException();
      if (task.status === "completed" && info?.sha256 === task.sha256) return task;
      if (task.status === "failed" && action === "failed") return task;
      if (task.status !== "running" || !task.expiresAt || task.expiresAt.getTime() <= Date.now())
        throw new ConflictException();
      await tx.inferRunner.update({ where: { id: r.id }, data: { lastSeen: new Date() } });
      if (info && content) {
        const ownerId = r.ownerId;
        await tx.inferRunArchive.upsert({
          where: { ownerId_sha256: { ownerId, sha256: info.sha256 } },
          create: { ownerId, ...info, content: new Uint8Array(content) },
          update: {},
        });
      }
      return tx.inferTask.update({
        where: { id },
        data:
          action === "heartbeat"
            ? { expiresAt: new Date(Date.now() + leaseMs) }
            : {
                status: info ? "completed" : "failed",
                sha256: info?.sha256,
                code: info?.code,
                expiresAt: null,
              },
        select: taskView,
      });
    });
  }
}
