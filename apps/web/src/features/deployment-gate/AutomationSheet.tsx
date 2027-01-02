import {
  AUTOMATION_STEPS,
  type AutomationSchedule,
  type AutomationStep,
  type DiscoveredModelPublic,
} from "@modeldoctor/contracts";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { FormActions } from "@/components/common/form-actions";
import { FormSection } from "@/components/common/form-section";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Sheet, SheetContent, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import { useEvaluations } from "@/features/quality-gate/queries";
import { useUpdateDiscoveredModel } from "./queries";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  model: DiscoveredModelPublic;
}

export function AutomationSheet({ open, onOpenChange, model }: Props) {
  const { t } = useTranslation("deployment-gate");
  const { t: tCommon } = useTranslation("common");
  const update = useUpdateDiscoveredModel(model.id);
  const evaluations = useEvaluations();

  const [enabled, setEnabled] = useState(model.automationEnabled);
  const [steps, setSteps] = useState<AutomationStep[]>(model.steps);
  const [evaluationId, setEvaluationId] = useState(model.evaluationId ?? "");
  const [passRateMin, setPassRateMin] = useState(model.gateConfig?.passRateMin ?? 0.9);
  const [schedule, setSchedule] = useState<AutomationSchedule>(model.schedule);

  useEffect(() => {
    if (!open) return;
    setEnabled(model.automationEnabled);
    setSteps(model.steps);
    setEvaluationId(model.evaluationId ?? "");
    setPassRateMin(model.gateConfig?.passRateMin ?? 0.9);
    setSchedule(model.schedule);
  }, [open, model]);

  function toggleStep(s: AutomationStep, on: boolean) {
    setSteps((prev) =>
      on
        ? AUTOMATION_STEPS.filter((x) => x === s || prev.includes(x))
        : prev.filter((x) => x !== s),
    );
  }

  async function save() {
    try {
      await update.mutateAsync({
        automationEnabled: enabled,
        steps,
        evaluationId: evaluationId || null,
        gateConfig: steps.includes("quality_gate") ? { passRateMin } : null,
        schedule,
      });
      toast.success(t("automation.saved"));
      onOpenChange(false);
    } catch (e) {
      toast.error((e as Error).message || tCommon("errors.unknown"));
    }
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="w-[520px] sm:max-w-[520px] overflow-y-auto">
        <SheetHeader>
          <SheetTitle>{t("automation.title")}</SheetTitle>
        </SheetHeader>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <div className="mt-6 space-y-6">
            <div className="flex items-center justify-between">
              <Label>{t("automation.enabled")}</Label>
              <Switch checked={enabled} onCheckedChange={setEnabled} />
            </div>
            <FormSection title={t("automation.steps")}>
              {AUTOMATION_STEPS.map((s) => (
                <div key={s} className="flex items-center gap-2">
                  <Checkbox
                    id={`step-${s}`}
                    checked={steps.includes(s)}
                    onCheckedChange={(v) => toggleStep(s, v === true)}
                  />
                  <Label htmlFor={`step-${s}`}>{t(`detail.steps.${s}`)}</Label>
                </div>
              ))}
            </FormSection>
            {steps.includes("quality_gate") && (
              <FormSection title={t("automation.evaluation")}>
                <Select value={evaluationId} onValueChange={setEvaluationId}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {(evaluations.data ?? []).map((e) => (
                      <SelectItem key={e.id} value={e.id}>
                        {e.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Label>{t("automation.passRateMin")}</Label>
                <Input
                  type="number"
                  min={0}
                  max={1}
                  step={0.05}
                  value={passRateMin}
                  onChange={(e) => setPassRateMin(Number(e.target.value))}
                />
              </FormSection>
            )}
            <Label>{t("automation.schedule")}</Label>
            <Select value={schedule} onValueChange={(v) => setSchedule(v as AutomationSchedule)}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(["off", "daily", "weekly"] as const).map((s) => (
                  <SelectItem key={s} value={s}>
                    {t(`automation.scheduleOptions.${s}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <SheetFooter className="pt-6">
            <FormActions
              onCancel={() => onOpenChange(false)}
              cancelLabel={tCommon("actions.cancel")}
              submitLabel={tCommon("actions.save")}
              pending={update.isPending}
              disabled={steps.length === 0}
            />
          </SheetFooter>
        </form>
      </SheetContent>
    </Sheet>
  );
}
