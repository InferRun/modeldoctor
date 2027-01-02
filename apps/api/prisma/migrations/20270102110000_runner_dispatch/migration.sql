-- CreateEnum
CREATE TYPE "InferTaskStatus" AS ENUM ('queued', 'running', 'completed', 'failed', 'cancelled', 'expired');

-- CreateTable
CREATE TABLE "infer_runners" (
    "id" TEXT NOT NULL,
    "owner_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "token_hash" TEXT,
    "plans" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "last_seen" TIMESTAMPTZ(3),

    CONSTRAINT "infer_runners_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "infer_tasks" (
    "id" TEXT NOT NULL,
    "runner_id" TEXT NOT NULL,
    "plan" TEXT NOT NULL,
    "status" "InferTaskStatus" NOT NULL DEFAULT 'queued',
    "lease" TEXT,
    "expires_at" TIMESTAMPTZ(3),
    "sha256" TEXT,
    "code" INTEGER,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "infer_tasks_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "infer_runners_token_hash_key" ON "infer_runners"("token_hash");

-- CreateIndex
CREATE INDEX "infer_runners_owner_id_idx" ON "infer_runners"("owner_id");

-- CreateIndex
CREATE INDEX "infer_tasks_runner_id_status_created_at_idx" ON "infer_tasks"("runner_id", "status", "created_at");

-- AddForeignKey
ALTER TABLE "infer_runners" ADD CONSTRAINT "infer_runners_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "infer_tasks" ADD CONSTRAINT "infer_tasks_runner_id_fkey" FOREIGN KEY ("runner_id") REFERENCES "infer_runners"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE UNIQUE INDEX infer_one_active_lease ON infer_tasks (runner_id) WHERE status = 'running';
