import { createReadStream } from "node:fs";
import { readFile, realpath } from "node:fs/promises";
import { resolve, sep } from "node:path";
import type { ReportStorage } from "./report-storage.js";

/** Same key layout as the Python LocalWriter. This volume is read-only on the API. */
export class LocalReportStorage implements ReportStorage {
  constructor(private readonly root: string) {}
  private async path(key: string) {
    const base = await realpath(this.root);
    const file = resolve(base, key);
    if (!file.startsWith(base + sep) || (await realpath(file)) !== file)
      throw new Error("Invalid report path");
    return file;
  }
  async exists(key: string) {
    try {
      await this.path(key);
      return true;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return false;
      throw e;
    }
  }
  async readBytes(key: string) {
    return readFile(await this.path(key));
  }
  async readText(key: string) {
    return (await this.readBytes(key)).toString("utf8");
  }
  async readJson<T>(key: string): Promise<T> {
    return JSON.parse(await this.readText(key));
  }
  async readStream(key: string) {
    return createReadStream(await this.path(key));
  }
}
