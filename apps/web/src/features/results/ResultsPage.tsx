import { useQuery } from "@tanstack/react-query";
import { Download, FileArchive, RefreshCw, Upload } from "lucide-react";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api-client";
import { useAuthStore } from "@/stores/auth-store";
import { DispatchPanel } from "./DispatchPanel";

const path = "/api/inferrun/archives";
type Archive = { sha256: string; model: string; points: number; code: number; createdAt: string };
type Point = {
  id: string;
  task: string | null;
  phase: string | null;
  input: number | null;
  output: number | null;
  concurrency: number | null;
  rate: number | null;
  prefix: number | null;
  count: number;
  completed: number | null;
  throughput: number | null;
  ttft: number | null;
  tpot: number | null;
  code: number | null;
  reason: string | null;
};
type Detail = {
  points: Point[];
  mode: string | null;
  window: number | null;
  reason: string | null;
};
const fmt = (n: number | null) =>
  n == null ? "—" : n.toLocaleString(undefined, { maximumFractionDigits: 2 });

export function ResultsPage() {
  const { t } = useTranslation("common");
  const owner = useAuthStore((s) => s.user?.id);
  const [selected, setSelected] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const file = useRef<HTMLInputElement>(null);
  const list = useQuery({ queryKey: ["archives", owner], queryFn: () => api.get<Archive[]>(path) });
  const [extra, setExtra] = useState<Archive>();
  const recent = list.data ?? [];
  const items =
    extra && !recent.some((a) => a.sha256 === extra.sha256) ? [extra, ...recent] : recent;
  const active = items.find((r) => r.sha256 === selected) ?? items[0];
  const details = useQuery({
    queryKey: ["archive", owner, active?.sha256],
    enabled: !!active,
    queryFn: () => api.get<Detail>(`${path}/${active?.sha256}/metrics`),
  });
  const rows = details.data?.points ?? [];
  const max = Math.max(1, ...rows.map((r) => r.throughput ?? 0));
  const status = (code: number | null) =>
    code == null
      ? t("results.skipped")
      : code === 0
        ? t("results.passed")
        : code === 10
          ? t("results.gatefailed")
          : t("results.error");
  async function upload(f: File) {
    setBusy(true);
    setMessage("");
    try {
      if (f.size > 16 * 1024 * 1024) throw new Error();
      const body = new FormData();
      body.set("file", f);
      const saved = await api.upload<Archive[]>(path + "/import", body);
      await list.refetch();
      setSelected(saved.at(-1)?.sha256 ?? "");
      setMessage(
        t("results.verifiedandimported") +
          " · " +
          saved
            .map(
              (r, i) =>
                (saved.length === 2
                  ? i === 0
                    ? t("results.baseline")
                    : t("results.candidate")
                  : "") + r.sha256.slice(0, 10),
            )
            .join(" / "),
      );
    } catch {
      setMessage(t("results.importfailedChoosea"));
    } finally {
      setBusy(false);
    }
  }
  async function download() {
    try {
      const url = URL.createObjectURL(await api.download(path + "/" + active.sha256));
      const a = document.createElement("a");
      a.download = active.sha256 + ".zip";
      a.href = url;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
    } catch {
      setMessage(t("results.downloadfailed"));
    }
  }
  return (
    <main className="mx-auto w-full max-w-[1500px] space-y-5 p-5 md:p-8">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">{t("results.runnerresults")}</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {t("results.importaBenchmarkRunner")}
          </p>
        </div>
        <div className="flex gap-2">
          <Button
            variant="outline"
            onClick={() => list.refetch()}
            aria-label={t("results.refresh")}
          >
            <RefreshCw className="size-4" />
          </Button>
          <input
            hidden
            ref={file}
            type="file"
            accept=".zip"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void upload(f);
              e.target.value = "";
            }}
          />
          <Button disabled={busy} onClick={() => file.current?.click()}>
            <Upload className="size-4" />
            {busy ? t("results.verifying") : t("results.importZIP")}
          </Button>
        </div>
      </header>
      <DispatchPanel
        key={owner}
        owner={owner}
        onResult={async (sha) => {
          const response = await list.refetch();
          if (!response.data?.some((a) => a.sha256 === sha))
            setExtra(await api.get<Archive>(path + "/" + sha + "/metadata"));
          setSelected(sha);
        }}
      />
      {message && (
        <p role="status" className="text-sm">
          {message}
        </p>
      )}
      {list.isError || details.isError ? (
        <p role="alert">{t("results.unabletoloadresults")}</p>
      ) : list.isPending ? (
        <p>{t("results.loading")}</p>
      ) : !active ? (
        <section className="flex flex-col items-center gap-3 rounded-xl border border-dashed py-24">
          <FileArchive className="size-9 text-muted-foreground" />
          <h2>{t("results.noresultsyet")}</h2>
          <p className="text-sm text-muted-foreground">{t("results.runatestwith")}</p>
        </section>
      ) : (
        <div className="grid gap-5 xl:grid-cols-[260px_minmax(0,1fr)]">
          <aside className="max-h-[65vh] overflow-auto rounded-xl border">
            <h2 className="border-b p-4 text-sm font-medium">
              {t("results.recentimports")} · {items.length}
            </h2>
            {items.map((r) => (
              <button
                type="button"
                key={r.sha256}
                aria-pressed={active.sha256 === r.sha256}
                onClick={() => setSelected(r.sha256)}
                className="block w-full border-b p-4 text-left text-sm last:border-0 hover:bg-muted aria-pressed:bg-accent"
              >
                <strong className="block truncate">{r.model}</strong>
                <span className="my-1 block text-xs text-muted-foreground">
                  {new Date(r.createdAt).toLocaleString()}
                </span>
                <span className="font-mono text-xs">{r.sha256.slice(0, 10)}</span> ·{" "}
                {status(r.code)}
              </button>
            ))}
          </aside>
          <section className="min-w-0 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="break-all text-xl font-semibold">{active.model}</h2>
                <span className="text-sm text-muted-foreground">
                  {details.data?.mode} · {active.points} {t("results.points")} ·{" "}
                  {t("results.window")} {fmt(details.data?.window ?? null)}
                </span>
              </div>
              <Button variant="outline" onClick={download}>
                <Download className="size-4" />
                {t("results.downloadZIP")}
              </Button>
            </div>
            {details.isPending ? (
              <p>{t("results.loading")}</p>
            ) : (
              <>
                <div className="grid gap-3 sm:grid-cols-3">
                  {[
                    [t("results.outcome"), status(active.code)],
                    [
                      t("results.completedrequests"),
                      fmt(rows.reduce((n, r) => n + (r.completed ?? 0), 0)),
                    ],
                    [t("results.skippedpoints"), rows.filter((r) => r.code === null).length],
                  ].map(([k, v]) => (
                    <div key={k} className="rounded-xl border p-4">
                      <div className="text-xs text-muted-foreground">{k}</div>
                      <strong className="mt-2 block text-xl">{v}</strong>
                    </div>
                  ))}
                </div>
                {details.data?.reason && <p>{details.data.reason}</p>}
                <div className="overflow-auto rounded-xl border">
                  <table className="w-full whitespace-nowrap text-right text-sm tabular-nums">
                    <thead className="bg-muted text-xs text-muted-foreground">
                      <tr>
                        {[
                          t("results.point"),
                          t("results.inputoutput"),
                          "C / RPS",
                          t("results.doneplanned"),
                          "tok/s",
                          "TTFT P50 (ms)",
                          "TPOT P95 (ms)",
                          t("results.result"),
                        ].map((k) => (
                          <th key={k} className="px-3 py-3 font-medium">
                            {k}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((r) => (
                        <tr key={r.id} className="border-t hover:bg-muted/40">
                          <td className="p-3 text-left font-mono">
                            {r.id} {r.task} {r.phase}
                            {r.prefix != null ? ` · ${r.prefix}%` : ""}
                          </td>
                          <td className="p-3">
                            {fmt(r.input)} / {fmt(r.output)}
                          </td>
                          <td className="p-3">
                            {r.rate ? `${r.rate} RPS` : `C${fmt(r.concurrency)}`}
                          </td>
                          <td className="p-3">
                            {fmt(r.completed)} / {r.count}
                          </td>
                          <td className="min-w-24 p-3">
                            {fmt(r.throughput)}
                            <div
                              className="mt-1 h-1 rounded bg-primary"
                              style={{ width: `${(100 * (r.throughput ?? 0)) / max}%` }}
                            />
                          </td>
                          <td className="p-3">{fmt(r.ttft)}</td>
                          <td className="p-3">{fmt(r.tpot)}</td>
                          <td className={r.code ? "p-3 text-destructive" : "p-3"}>
                            {status(r.code)}
                            {r.code !== 0 && r.reason && (
                              <small className="block max-w-48 whitespace-normal">{r.reason}</small>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="text-xs text-muted-foreground">{t("results.inputandoutputshow")}</p>
              </>
            )}
          </section>
        </div>
      )}
    </main>
  );
}
