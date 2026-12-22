import {
  AgentWorkflowRunner,
  OmegaRuntime,
  ProviderRegistry,
  ToolRegistry,
} from "@future-agi/omega-core";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync, appendFileSync } from "node:fs";
import { join } from "node:path";
import { createQueueTools, buildItemWorkflow, WorkItem, readEffects, getEffectsFile } from "./workflow.js";
import { loadConfig } from "./config.js";

export interface RunnerOptions {
  stateDir?: string;
  runsDir?: string;
  demoMode?: boolean;
  nightMode?: boolean;
}

export function getCheckpointFile(stateDir = "state") {
  return join(stateDir, "checkpoint.json");
}

export function getRunMetaFile(stateDir = "state") {
  return join(stateDir, "run-meta.json");
}

function ensureDirs(stateDir = "state", runsDir = "runs") {
  if (!existsSync(stateDir)) mkdirSync(stateDir, { recursive: true });
  if (!existsSync(runsDir)) mkdirSync(runsDir, { recursive: true });
}

export function robustRename(oldPath: string, newPath: string, retries = 5, delayMs = 50) {
  for (let i = 0; i < retries; i++) {
    try {
      renameSync(oldPath, newPath);
      return;
    } catch (err: any) {
      if ((err.code === "EPERM" || err.code === "EBUSY") && i < retries - 1) {
        const start = Date.now();
        while (Date.now() - start < delayMs) {}
      } else {
        throw err;
      }
    }
  }
}

export function saveCheckpointAtomic(checkpointData: any, stateDir = "state") {
  ensureDirs(stateDir);
  const checkpointFile = getCheckpointFile(stateDir);
  const tmpFile = `${checkpointFile}.tmp`;
  writeFileSync(tmpFile, JSON.stringify(checkpointData, null, 2), "utf8");
  robustRename(tmpFile, checkpointFile);
}

export function readSavedCheckpoint(stateDir = "state"): any | null {
  const checkpointFile = getCheckpointFile(stateDir);
  if (!existsSync(checkpointFile)) return null;
  try {
    return JSON.parse(readFileSync(checkpointFile, "utf8"));
  } catch {
    return null;
  }
}

export function getOrCreateRunId(stateDir = "state", runsDir = "runs", forceNew = false): string {
  ensureDirs(stateDir, runsDir);
  const runMetaFile = getRunMetaFile(stateDir);
  if (!forceNew && existsSync(runMetaFile)) {
    try {
      const meta = JSON.parse(readFileSync(runMetaFile, "utf8"));
      if (meta.runId) return meta.runId;
    } catch {}
  }
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  const runId = `run-${timestamp}-${Math.random().toString(36).substring(2, 7)}`;
  writeFileSync(runMetaFile, JSON.stringify({ runId }), "utf8");
  return runId;
}

export class RunLogger {
  private jsonlPath: string;
  private logPath: string;
  private runId: string;

  constructor(runId: string, runsDir = "runs") {
    ensureDirs("state", runsDir);
    this.runId = runId;
    this.jsonlPath = join(runsDir, `${runId}.jsonl`);
    this.logPath = join(runsDir, `${runId}.log`);
  }

  private formatTimes() {
    const now = new Date();
    const utc = now.toISOString();
    const istOptions: Intl.DateTimeFormatOptions = {
      timeZone: "Asia/Kolkata",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    };
    const ist = new Intl.DateTimeFormat("en-GB", istOptions).format(now).replace(",", "");
    return { utc, ist: `${ist} IST` };
  }

  logStep(item: WorkItem, stepName: string, status: string, details?: string) {
    const { utc, ist } = this.formatTimes();
    const entry = { timestampUtc: utc, timestampIst: ist, runId: this.runId, itemId: item.id, itemTitle: item.title, step: stepName, status, details };
    appendFileSync(this.jsonlPath, JSON.stringify(entry) + "\n", "utf8");
    
    const humanLine = `[${utc} | ${ist}] [run: ${this.runId}] Item ${item.id} (${item.title}) step '${stepName}' -> ${status}${details ? ` (${details})` : ""}\n`;
    appendFileSync(this.logPath, humanLine, "utf8");
    console.log(humanLine.trim());
  }

  logHeartbeat(doneCount: number, leftCount: number) {
    const { utc, ist } = this.formatTimes();
    const message = `HEARTBEAT: items done = ${doneCount}, items left = ${leftCount}`;
    const entry = { timestampUtc: utc, timestampIst: ist, runId: this.runId, event: "heartbeat", doneCount, leftCount };
    appendFileSync(this.jsonlPath, JSON.stringify(entry) + "\n", "utf8");

    const humanLine = `[${utc} | ${ist}] [run: ${this.runId}] ${message}\n`;
    appendFileSync(this.logPath, humanLine, "utf8");
    console.log(humanLine.trim());
  }

  logResume(resumedItemIndex: number, stepName: string, completedItemsCount: number, completedStepsCount: number) {
    const { utc, ist } = this.formatTimes();
    const message = `resumed run ${this.runId} at item ${resumedItemIndex} step ${stepName}, skipped ${completedItemsCount} completed items and ${completedStepsCount} completed steps`;
    const entry = { timestampUtc: utc, timestampIst: ist, runId: this.runId, event: "resume", message, completedItemsCount, completedStepsCount };
    appendFileSync(this.jsonlPath, JSON.stringify(entry) + "\n", "utf8");

    const humanLine = `[${utc} | ${ist}] [run: ${this.runId}] RESUME EVENT: ${message}\n`;
    appendFileSync(this.logPath, humanLine, "utf8");
    console.log(humanLine.trim());
  }
}

export async function runQueue(items: WorkItem[], options: RunnerOptions = {}) {
  const stateDir = options.stateDir || "state";
  const runsDir = options.runsDir || "runs";
  const demoMode = options.demoMode || false;
  const nightMode = options.nightMode || false;

  ensureDirs(stateDir, runsDir);
  const config = loadConfig();

  if (demoMode) {
    console.log(`[DEMO MODE] Work duration per item configured to DEMO_WORK_MS = ${config.demoWorkMs} ms (${(config.demoWorkMs / 1000).toFixed(1)}s).`);
  } else if (nightMode) {
    console.log(`[NIGHT MODE] Work duration per item configured to NIGHT_WORK_MS = ${config.nightWorkMs} ms (${(config.nightWorkMs / 1000).toFixed(1)}s), total items: ${items.length}.`);
  }

  const saved = readSavedCheckpoint(stateDir);
  const hasExistingRun = saved && saved.completedItemIds && saved.completedItemIds.length < items.length;
  const runId = getOrCreateRunId(stateDir, runsDir, !hasExistingRun);
  const logger = new RunLogger(runId, runsDir);

  const tools = new ToolRegistry();
  for (const toolDef of createQueueTools(demoMode || nightMode, stateDir, runId)) {
    tools.register(toolDef);
  }

  const runtime = new OmegaRuntime({
    tools,
    providers: new ProviderRegistry(),
  });

  let startIndex = 0;
  let activeCheckpoint = saved?.checkpoint;
  const completedItemIds: string[] = saved?.completedItemIds || [];
  let completedStepsCount: number = saved?.completedStepsCount || 0;

  if (hasExistingRun) {
    startIndex = saved.completedItemIds.length;
    if (startIndex < items.length) {
      const nextItem = items[startIndex];
      const nextStep = activeCheckpoint?.nextNodeIds?.[0] || "pick";
      logger.logResume(startIndex + 1, nextStep, startIndex, completedStepsCount);
    }
  }

  // Heartbeat interval: every 5 minutes (300,000 ms)
  const heartbeatInterval = setInterval(() => {
    const done = completedItemIds.length;
    const left = items.length - done;
    logger.logHeartbeat(done, left);
  }, 300_000);

  try {
    for (let i = startIndex; i < items.length; i++) {
      const item = items[i];
      logger.logStep(item, "workflow", "started");

      const prefixedItem = { ...item, id: `${runId}-${item.id}` };
      const workflow = buildItemWorkflow(prefixedItem);
      const loggedSteps = new Set<string>();

      const runner = new AgentWorkflowRunner({
        runtime,
        onEvent: (event) => {
          if (event.kind === "workflow.checkpointed") {
            activeCheckpoint = event.checkpoint;
            const finishedSteps = activeCheckpoint?.completedNodeIds?.length || 0;
            saveCheckpointAtomic({
              runId,
              completedItemIds,
              completedStepsCount: completedStepsCount + finishedSteps,
              checkpoint: activeCheckpoint,
            }, stateDir);

            if (activeCheckpoint.completedNodeIds && activeCheckpoint.completedNodeIds.length > 0) {
              const latestStep = activeCheckpoint.completedNodeIds[activeCheckpoint.completedNodeIds.length - 1];
              if (latestStep && latestStep !== "input" && !loggedSteps.has(latestStep)) {
                loggedSteps.add(latestStep);
                logger.logStep(item, latestStep, "completed");
              }
            }
          }
        },
      });

      let result: any;
      if (activeCheckpoint && i === startIndex && saved?.runId === runId) {
        result = await runner.resume(workflow, { input: { id: prefixedItem.id, title: prefixedItem.title } }, { checkpoint: activeCheckpoint });
      } else {
        activeCheckpoint = undefined;
        result = await runner.run(workflow, { input: { id: prefixedItem.id, title: prefixedItem.title } });
      }

      if (result && result.status !== "succeeded") {
        const errDetails = result.error ? String(result.error) : `Workflow status was ${result.status}`;
        logger.logStep(item, "workflow", "failed", errDetails);
        throw new Error(`Workflow for item ${item.id} failed or did not succeed: ${errDetails}`);
      }

      if (result && result.steps) {
        for (const step of result.steps) {
          if (step.status === "failed" || step.status === "skipped") {
            const stepErr = step.error ? String(step.error) : `Step ${step.nodeId} status is ${step.status}`;
            logger.logStep(item, step.nodeId, "failed", stepErr);
            throw new Error(`Tool step ${step.nodeId} for item ${item.id} failed or was skipped: ${stepErr}`);
          }
        }
      }

      const effects = readEffects(stateDir);
      const uniqueKey = `${runId}:${prefixedItem.id}`;
      const hasWorkEffect = effects.some((e) => e.op === "work" && e.uniqueKey === uniqueKey);
      if (!hasWorkEffect) {
        const errMsg = `Missing required 'work' effect for item ${item.id} (key: ${uniqueKey}) in effects.jsonl`;
        logger.logStep(item, "work_check", "failed", errMsg);
        throw new Error(errMsg);
      }

      completedItemIds.push(item.id);
      completedStepsCount += 4;
      saveCheckpointAtomic({
        runId,
        completedItemIds,
        completedStepsCount,
        checkpoint: null,
      }, stateDir);
      activeCheckpoint = null;
      logger.logStep(item, "workflow", "succeeded");
    }

    console.log(`All ${items.length} items successfully processed under run ID ${runId}.`);
    return runId;
  } finally {
    clearInterval(heartbeatInterval);
  }
}
