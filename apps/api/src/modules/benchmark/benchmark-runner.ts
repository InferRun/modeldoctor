import type { BuildCommandResult, ToolName } from "@modeldoctor/tool-adapters";

export interface BenchmarkRunInput {
  runId: string;
  tool: ToolName;
  buildResult: BuildCommandResult;
  image: string;
  /** Resume a previously-checkpointed run (tau3). Forwarded to the Job as
   *  MD_RESUME=1 alongside MD_CHECKPOINT_DIR so the runner loads existing
   *  progress instead of starting fresh. */
  resume?: boolean;
}

export type BenchmarkRunHandle = string;
export abstract class BenchmarkRunner {
  abstract start(ctx: BenchmarkRunInput): Promise<{ handle: string }>;
  abstract cancel(handle: string): Promise<void>;
  abstract deleteRun(runId: string): Promise<void>;
}
