BEGIN;
-- Remove performance history. Retain the independent quality gate, diagnostics and InferRun archives.
DELETE FROM "notification_deliveries" WHERE event_type IN ('benchmark.completed','benchmark.failed','automation.regressed')
 OR (event_type LIKE 'automation.%' AND payload->>'benchmarkId' IS NOT NULL);
DELETE FROM "notification_subscriptions" WHERE event_type IN ('benchmark.completed','benchmark.failed','automation.regressed');
DELETE FROM "automation_runs" WHERE benchmark_id IS NOT NULL OR current_step IN ('benchmark','compare')
 OR verdict='regressed' OR summary ? 'regression' OR summary ? 'baselineEstablished';
-- Legacy schedules ran only performance tests. Never redirect them to quality jobs.
UPDATE "discovered_models" SET schedule='off', next_scheduled_at=NULL;
UPDATE "discovered_models" SET automation_enabled=false, steps=ARRAY[]::text[]
 WHERE steps=ARRAY['benchmark']::text[];
UPDATE "discovered_models" SET steps=array_remove(steps,'benchmark') WHERE 'benchmark'=ANY(steps);
-- DropForeignKey
ALTER TABLE "connections" DROP CONSTRAINT "connections_evaluation_profile_id_fkey";

-- DropForeignKey
ALTER TABLE "benchmarks" DROP CONSTRAINT "benchmarks_user_id_fkey";

-- DropForeignKey
ALTER TABLE "benchmarks" DROP CONSTRAINT "benchmarks_connection_id_fkey";

-- DropForeignKey
ALTER TABLE "benchmarks" DROP CONSTRAINT "benchmarks_template_id_fkey";

-- DropForeignKey
ALTER TABLE "benchmarks" DROP CONSTRAINT "benchmarks_parent_benchmark_id_fkey";

-- DropForeignKey
ALTER TABLE "benchmarks" DROP CONSTRAINT "benchmarks_baseline_id_fkey";

-- DropForeignKey
ALTER TABLE "benchmark_templates" DROP CONSTRAINT "benchmark_templates_created_by_fkey";

-- DropForeignKey
ALTER TABLE "baselines" DROP CONSTRAINT "baselines_user_id_fkey";

-- DropForeignKey
ALTER TABLE "baselines" DROP CONSTRAINT "baselines_benchmark_id_fkey";

-- DropForeignKey
ALTER TABLE "baselines" DROP CONSTRAINT "baselines_template_id_fkey";

-- DropForeignKey
ALTER TABLE "evaluation_profiles" DROP CONSTRAINT "evaluation_profiles_created_by_fkey";

-- DropForeignKey
ALTER TABLE "saved_compares" DROP CONSTRAINT "saved_compares_user_id_fkey";

-- AlterTable
ALTER TABLE "connections" DROP COLUMN "evaluation_profile_id";

-- AlterTable
ALTER TABLE "discovered_models" DROP COLUMN "baseline_id",
DROP COLUMN "benchmark_template_id",
DROP COLUMN "regression_thresholds",
ALTER COLUMN "steps" SET DEFAULT ARRAY['diagnostics', 'quality_gate']::TEXT[];

-- AlterTable
ALTER TABLE "automation_runs" DROP COLUMN "benchmark_id";

-- DropTable
DROP TABLE "benchmarks";

-- DropTable
DROP TABLE "benchmark_templates";

-- DropTable
DROP TABLE "baselines";

-- DropTable
DROP TABLE "evaluation_profiles";

-- DropTable
DROP TABLE "saved_compares";

COMMIT;
