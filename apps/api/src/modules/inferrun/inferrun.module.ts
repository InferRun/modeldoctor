import {
  Controller,
  Get,
  Injectable,
  Module,
  NotFoundException,
  Param,
  Post,
  StreamableFile,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import { CurrentUser } from "../../common/decorators/current-user.decorator.js";
import { PrismaService } from "../../database/prisma.service.js";
import type { JwtPayload } from "../auth/jwt.strategy.js";
import { JwtAuthGuard } from "../auth/jwt-auth.guard.js";
import { inspectArchive, limit } from "./archive.js";

const select = { sha256: true, model: true, code: true, points: true, createdAt: true };
@Injectable()
export class ArchiveService {
  constructor(private readonly db: PrismaService) {}
  save(ownerId: string, content: Buffer) {
    const info = inspectArchive(content);
    return this.db.inferRunArchive.upsert({
      where: { ownerId_sha256: { ownerId, sha256: info.sha256 } },
      create: { ownerId, ...info, content: new Uint8Array(content) },
      update: { model: info.model },
      select,
    });
  }
  list(ownerId: string) {
    return this.db.inferRunArchive.findMany({
      where: { ownerId },
      orderBy: { createdAt: "desc" },
      take: 100,
      select,
    });
  }
  async get(ownerId: string, sha256: string) {
    const row = await this.db.inferRunArchive.findUnique({
      where: { ownerId_sha256: { ownerId, sha256 } },
      select: { content: true },
    });
    if (!row) throw new NotFoundException();
    return Buffer.from(row.content);
  }
}
@Controller("inferrun/archives")
@UseGuards(JwtAuthGuard)
class InferRunController {
  constructor(private readonly service: ArchiveService) {}
  @Post()
  @UseInterceptors(FileInterceptor("file", { limits: { fileSize: limit, files: 1, fields: 0 } }))
  upload(@CurrentUser() user: JwtPayload, @UploadedFile() file: { buffer: Buffer }) {
    return this.service.save(user.sub, file?.buffer);
  }
  @Get()
  list(@CurrentUser() user: JwtPayload) {
    return this.service.list(user.sub);
  }
  @Get(":sha256")
  async download(@CurrentUser() user: JwtPayload, @Param("sha256") sha256: string) {
    return new StreamableFile(await this.service.get(user.sub, sha256), {
      type: "application/zip",
      disposition: 'attachment; filename="result.zip"',
    });
  }
}
@Module({ controllers: [InferRunController], providers: [ArchiveService] })
export class InferRunModule {}
