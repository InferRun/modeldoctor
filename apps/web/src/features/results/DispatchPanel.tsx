import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { api } from "@/lib/api-client";

type Runner = { id: string; name: string; online: boolean; plans: string[] };
type Task = {
  id: string;
  runnerId: string;
  plan: string;
  status: "queued" | "running" | "expired" | "completed" | "cancelled" | "failed";
  code: number | null;
  createdAt: string;
  sha256: string | null;
};
const base = "/api/inferrun";
export function DispatchPanel({
  owner,
  onResult,
}: {
  owner?: string;
  onResult: (sha: string) => Promise<void>;
}) {
  const { t } = useTranslation("common");
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [token, setToken] = useState("");
  const [chosen, setChosen] = useState("");
  const [revoke, setRevoke] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const query = useQuery({
    queryKey: ["dispatch", owner],
    queryFn: () => api.get<{ runners: Runner[]; tasks: Task[] }>(base + "/dispatch"),
    enabled: open && !!owner,
    refetchInterval: 5000,
  });
  const runners = query.data?.runners ?? [];
  const plans = runners
    .filter((r) => r.online)
    .flatMap((r) =>
      r.plans.map((plan) => ({
        key: r.id + "/" + plan,
        runnerId: r.id,
        plan,
        label: r.name + " · " + r.id.slice(0, 6) + " / " + plan,
      })),
    );
  const selected = plans.find((v) => v.key === chosen);
  async function act(fn: () => Promise<unknown>) {
    setBusy(true);
    setError(false);
    try {
      await fn();
      await query.refetch();
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="rounded-xl border p-4">
      <Button
        variant="outline"
        aria-expanded={open}
        onClick={() => {
          setOpen(!open);
          setToken("");
          setRevoke("");
        }}
      >
        {t("dispatch.title")}
      </Button>
      {open && (
        <div className="mt-4 space-y-4">
          <p className="text-sm text-muted-foreground">{t("dispatch.hint")}</p>
          <form
            className="flex flex-wrap gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (!busy && !token)
                void act(async () => {
                  const result = await api.post<{ token: string }>(base + "/runners", { name });
                  setToken(result.token);
                  setName("");
                });
            }}
          >
            <Input
              required
              pattern={"[A-Za-z0-9][A-Za-z0-9_\\-]{0,47}"}
              className="max-w-xs"
              value={name}
              placeholder={t("dispatch.name")}
              aria-label={t("dispatch.name")}
              onChange={(e) => setName(e.target.value)}
            />
            <Button type="submit" variant="outline" disabled={busy || !!token || !name}>
              {t("dispatch.register")}
            </Button>
          </form>
          {token && (
            <div className="space-y-2 rounded-md bg-muted p-3 text-sm">
              <p>{t("dispatch.once")}</p>
              <Input
                type="text"
                autoComplete="off"
                spellCheck={false}
                aria-label="INFERRUN_RUNNER_TOKEN"
                readOnly
                value={token}
                onFocus={(e) => e.target.select()}
              />
              <Button variant="outline" onClick={() => setToken("")}>
                {t("dispatch.saved")}
              </Button>
            </div>
          )}
          {runners.map((r) => (
            <div key={r.id} className="flex flex-wrap items-center gap-3 text-sm">
              <strong>{r.name}</strong>
              <code>{r.id.slice(0, 6)}</code>
              <span>{r.online ? t("dispatch.online") : t("dispatch.offline")}</span>
              <Button
                variant="ghost"
                size="sm"
                disabled={busy}
                onClick={() => {
                  if (revoke === r.id) {
                    void act(async () => {
                      await api.del(base + "/runners/" + r.id);
                      setRevoke("");
                      setToken("");
                    });
                  } else setRevoke(r.id);
                }}
              >
                {revoke === r.id ? t("dispatch.confirm") : t("dispatch.revoke")}
              </Button>
              {revoke === r.id && (
                <Button variant="ghost" size="sm" onClick={() => setRevoke("")}>
                  {t("dispatch.keep")}
                </Button>
              )}
            </div>
          ))}
          <div className="flex flex-wrap gap-2">
            <Select value={selected?.key ?? ""} onValueChange={setChosen}>
              <SelectTrigger className="w-80 max-w-full" aria-label={t("dispatch.select")}>
                <SelectValue placeholder={t("dispatch.select")} />
              </SelectTrigger>
              <SelectContent>
                {plans.map((p) => (
                  <SelectItem key={p.key} value={p.key}>
                    {p.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            <Button
              disabled={busy || !selected}
              onClick={() => {
                if (selected)
                  void act(async () => {
                    await api.post(base + "/tasks", {
                      runnerId: selected.runnerId,
                      plan: selected.plan,
                    });
                    setChosen("");
                  });
              }}
            >
              {t("dispatch.queue")}
            </Button>
          </div>
          {(error || query.isError) && <p role="alert">{t("dispatch.error")}</p>}
          <div className="max-h-72 overflow-y-auto">
            {query.data?.tasks.map((job) => (
              <div key={job.id} className="flex flex-wrap items-center gap-3 border-t py-2 text-sm">
                <time>{new Date(job.createdAt).toLocaleString()}</time>
                <code>{job.id.slice(0, 8)}</code>
                <span>
                  {runners.find((r) => r.id === job.runnerId)?.name ?? job.runnerId.slice(0, 6)} /{" "}
                  {job.plan}
                </span>
                <strong>{t(`dispatch.${job.status}`)}</strong>
                {job.status === "queued" && (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={busy}
                    onClick={() => act(() => api.del(base + "/tasks/" + job.id))}
                  >
                    {t("dispatch.cancel")}
                  </Button>
                )}
                {job.sha256 && (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={busy}
                    onClick={() => act(() => onResult(job.sha256 as string))}
                  >
                    {t("dispatch.view")} · {job.code}
                  </Button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
