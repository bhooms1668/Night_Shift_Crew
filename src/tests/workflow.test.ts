import test from "node:test";
import assert from "node:assert";
import { existsSync, rmSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createQueueTools, buildItemWorkflow, readEffects } from "../workflow.js";
import { saveCheckpointAtomic, readSavedCheckpoint, robustRename, RunLogger, runQueue } from "../runner.js";
import {
  AgentWorkflowRunner,
  OmegaRuntime,
  ProviderRegistry,
  ToolRegistry,
  FileWorkflowRunStore,
} from "@future-agi/omega-core";

const TEST_STATE = "state-test-tmp";
const TEST_RUNS = "runs-test-tmp";

function cleanupTestDirs() {
  if (existsSync(TEST_STATE)) rmSync(TEST_STATE, { recursive: true, force: true });
  if (existsSync(TEST_RUNS)) rmSync(TEST_RUNS, { recursive: true, force: true });
}

test("atomic checkpoint save and read roundtrip in temp dir", () => {
  cleanupTestDirs();
  mkdirSync(TEST_STATE, { recursive: true });

  const testData = {
    runId: "run-test-123",
    completedItemIds: ["item-1"],
    checkpoint: { phase: "after_superstep", superstep: 2, nextNodeIds: ["work"] },
  };

  saveCheckpointAtomic(testData, TEST_STATE);
  const loaded = readSavedCheckpoint(TEST_STATE);
  assert.deepStrictEqual(loaded, testData);
  cleanupTestDirs();
});

test("queue tools idempotency in temp dir", () => {
  cleanupTestDirs();
  mkdirSync(TEST_STATE, { recursive: true });
  
  const [pickTool] = createQueueTools(false, TEST_STATE, "run-1");
  const res1 = pickTool.execute({ id: "item-x", title: "Test Item" });
  assert.strictEqual(res1.status, "picked");

  const effects1 = readEffects(TEST_STATE);
  const pickEffects1 = effects1.filter((e) => e.op === "pick" && e.uniqueKey === "run-1:item-x");
  assert.strictEqual(pickEffects1.length, 1);

  pickTool.execute({ id: "item-x", title: "Test Item" });
  const effects2 = readEffects(TEST_STATE);
  const pickEffects2 = effects2.filter((e) => e.op === "pick" && e.uniqueKey === "run-1:item-x");
  assert.strictEqual(pickEffects2.length, 1);
  cleanupTestDirs();
});

test("Windows robust rename retry", () => {
  cleanupTestDirs();
  mkdirSync(TEST_STATE, { recursive: true });

  const src = join(TEST_STATE, "test-src.txt");
  const dest = join(TEST_STATE, "test-dest.txt");
  writeFileSync(src, "hello windows rename");
  
  robustRename(src, dest, 3, 10);
  assert.strictEqual(existsSync(src), false);
  assert.strictEqual(existsSync(dest), true);
  assert.strictEqual(readFileSync(dest, "utf8"), "hello windows rename");
  cleanupTestDirs();
});

test("RunLogger appends to temp run log and includes IST time", () => {
  cleanupTestDirs();
  mkdirSync(TEST_RUNS, { recursive: true });

  const runId = "run-test-logger-xyz";
  const logger = new RunLogger(runId, TEST_RUNS);
  logger.logStep({ id: "item-1", title: "Test" }, "pick", "completed");
  logger.logResume(2, "work", 1, 1);

  const logPath = join(TEST_RUNS, `${runId}.log`);
  const jsonlPath = join(TEST_RUNS, `${runId}.jsonl`);

  assert.strictEqual(existsSync(logPath), true);
  assert.strictEqual(existsSync(jsonlPath), true);

  const logContent = readFileSync(logPath, "utf8");
  assert.ok(logContent.includes("IST"), "Log should contain IST local time");
  assert.ok(logContent.includes("RESUME EVENT"), "Log should contain resume event");
  cleanupTestDirs();
});

test("simulation of crash after work step and resume does not run work again", async () => {
  cleanupTestDirs();
  mkdirSync(TEST_STATE, { recursive: true });

  const tools = new ToolRegistry();
  for (const toolDef of createQueueTools(false, TEST_STATE, "crash-run")) {
    tools.register(toolDef);
  }
  const journalStore = new FileWorkflowRunStore(join(TEST_STATE, "workflow-runs.sqlite"));
  const runtime = new OmegaRuntime({ tools, providers: new ProviderRegistry(), journal: journalStore });

  const item = { id: "crash-item", title: "Crash Test" };
  const prefixedItem = { ...item, id: `crash-run-${item.id}` };
  const workflow = buildItemWorkflow(prefixedItem);

  let capturedCheckpoint: any = null;
  const runner1 = new AgentWorkflowRunner({
    runtime,
    journal: journalStore,
    onEvent: (event) => {
      if (event.kind === "workflow.checkpointed") {
        capturedCheckpoint = event.checkpoint;
      }
    },
  });

  await runner1.run(workflow, { input: { id: prefixedItem.id, title: prefixedItem.title } });
  assert.ok(capturedCheckpoint, "Should have captured checkpoint");

  rmSync(join(TEST_STATE, "effects.jsonl"), { force: true });

  const runner2 = new AgentWorkflowRunner({
    runtime,
    journal: journalStore,
  });

  await runner2.resume(workflow, { input: { id: prefixedItem.id, title: prefixedItem.title } }, { checkpoint: capturedCheckpoint });

  const effectsAfter = readEffects(TEST_STATE);
  const workCountAfter = effectsAfter.filter((e) => e.op === "work" && e.uniqueKey === "crash-run:crash-item").length;
  assert.strictEqual(workCountAfter, 0, "Completed tool step should not be re-run when resumed with journal");
  cleanupTestDirs();
});

test("demoMode work duration uses DEMO_WORK_MS", async () => {
  cleanupTestDirs();
  mkdirSync(TEST_STATE, { recursive: true });
  mkdirSync(TEST_RUNS, { recursive: true });

  process.env.DEMO_WORK_MS = "100";
  const start = Date.now();
  await runQueue([{ id: "demo-t1", title: "Demo Test Item" }], {
    stateDir: TEST_STATE,
    runsDir: TEST_RUNS,
    demoMode: true,
  });
  const duration = Date.now() - start;
  assert.ok(duration >= 50, `Demo work item should take at least 50ms, took ${duration}ms`);
  cleanupTestDirs();
});
