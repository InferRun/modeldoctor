import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { expect, test } from "@playwright/test";
import { registerAndLogin } from "../helpers/auth";
import { resetTestDb } from "../helpers/db";

const { zipSync } = createRequire(resolve("apps/api/package.json"))("fflate");

test("import a Runner ZIP, reopen metrics and download the original evidence", async ({ page }) => {
  resetTestDb();
  await registerAndLogin(page);
  const input = page.locator("input[type=file]");
  const upload = (buffer: Buffer) =>
    input.setInputFiles({ name: "result.zip", mimeType: "application/zip", buffer });
  await upload(Buffer.from("invalid"));
  await expect(page.getByText(/Import failed|导入失败/)).toBeVisible();
  const point = { id: "p01", count: 1, c: 1, input: 1024, output: 512 };
  const json = (obj: unknown) => Buffer.from(JSON.stringify(obj));
  const files = {
    "scope.json": json({ schema: "inferrun.compose/v1", model: "demo", points: [point] }),
    "result.json": json({
      schema: "inferrun.result/v1",
      code: 0,
      points: [{ ...point, code: 0, completed: 1, output_tok_s: 42.5 }],
    }),
    "assets.json": json({}),
    "p01-requests.json": json([{}]),
    "points.csv": Buffer.from("id\np01"),
    "report.html": Buffer.from("<h1>Evidence</h1>"),
    "junit.xml": Buffer.from("<testsuite/>"),
  };
  const manifest = Object.fromEntries(
    Object.entries(files).map(([name, b]) => [name, createHash("sha256").update(b).digest("hex")]),
  );
  const bytes = Buffer.from(zipSync({ ...files, "manifest.json": json(manifest) }));
  await upload(bytes);
  await expect(page.locator("tbody")).toContainText("42.5");
  await page.reload();
  await expect(page.locator("tbody")).toContainText("p01");
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: /Download ZIP|下载原包/ }).click(),
  ]);
  expect(readFileSync(await download.path())).toEqual(bytes);
});
