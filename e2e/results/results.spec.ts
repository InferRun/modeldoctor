// Registration returns a one-time credential. Never record browser artifacts for this suite.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { expect, test } from "@playwright/test";
import { registerAndLogin } from "../helpers/auth";
import { resetTestDb } from "../helpers/db";
test.use({ trace: "off", screenshot: "off", video: "off" });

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

test.describe("local plan dispatch", () => {
  test("register, advertise, queue, cancel and revoke", async ({ page }) => {
    resetTestDb();
    await registerAndLogin(page);
    const button = (name: RegExp) => page.getByRole("button", { name });
    await button(/Task dispatch|任务分发/).click();
    await page.getByLabel(/Runner name|执行器名称/).fill("example-runner");
    await button(/Register runner|登记执行器/).click();
    const token = await page.getByLabel("INFERRUN_RUNNER_TOKEN").inputValue();
    await button(/Saved, dismiss|已保存/).click();
    const poll = () =>
      page.request.post("/api/inferrun/agent/poll", {
        headers: { Authorization: "Bearer " + token },
        data: { plans: ["quick"] },
      });
    expect((await poll()).status()).toBe(201);
    await expect(page.getByText(/^(Online|在线)$/)).toBeVisible({ timeout: 12000 });
    await page.getByRole("combobox", { name: /Select an online|选择在线/ }).click();
    await page.getByRole("option", { name: /example-runner.*quick/ }).click();
    await button(/Queue task|加入队列/).click();
    await button(/Cancel queued task|取消排队/).click();
    await expect(page.getByText(/^(Cancelled|已取消)$/)).toBeVisible();
    expect((await (await poll()).json()).task).toBeNull();
    await button(/^(Revoke|撤销)$/).click();
    await button(/Confirm revocation|确认撤销/).click();
    await expect(page.getByText(/^(Online|在线)$/)).toHaveCount(0);
    expect((await poll()).status()).toBe(401);
  });
});
