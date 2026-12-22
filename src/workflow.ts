import {
  defineWorkflow,
  inputStep,
  outputStep,
  tool,
  toolStep,
} from "@future-agi/omega-core";
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { loadConfig } from "./config.js";

export interface WorkItem {
  id: string;
  title: string;
}

export function getEffectsFile(stateDir = "state") {
  return join(stateDir, "effects.jsonl");
}

function ensureStateDir(stateDir = "state") {
  if (!existsSync(stateDir)) {
    mkdirSync(stateDir, { recursive: true });
  }
}

function appendEffect(effect: object, stateDir = "state") {
  ensureStateDir(stateDir);
  appendFileSync(getEffectsFile(stateDir), JSON.stringify(effect) + "\n", "utf8");
}

export function readEffects(stateDir = "state"): any[] {
  const file = getEffectsFile(stateDir);
  if (!existsSync(file)) return [];
  const content = readFileSync(file, "utf8");
  return content
    .split("\n")
    .filter((line) => line.trim().length > 0)
    .map((line) => JSON.parse(line));
}

export function createQueueTools(demoMode = false, stateDir = "state", runId = "") {
  const config = loadConfig();

  const pickItem = tool({
    name: "pick_item",
    description: "Pick an item from the work queue.",
    inputSchema: { id: "string", title: "string" },
    execute: ({ id, title }) => {
      ensureStateDir(stateDir);
      const effects = readEffects(stateDir);
      const uniqueKey = `${runId}:${id}`;
      const alreadyPicked = effects.some((e) => e.op === "pick" && e.uniqueKey === uniqueKey);
      if (!alreadyPicked) {
        appendEffect({ system: "queue", op: "pick", id, uniqueKey, title, timestamp: new Date().toISOString() }, stateDir);
      }
      return { id, title, status: "picked" };
    },
  });

  const workItem = tool({
    name: "work_item",
    description: "Execute work placeholder on item.",
    inputSchema: { id: "string" },
    execute: async ({ id }) => {
      ensureStateDir(stateDir);
      const effects = readEffects(stateDir);
      const uniqueKey = `${runId}:${id}`;
      const alreadyWorked = effects.some((e) => e.op === "work" && e.uniqueKey === uniqueKey);
      if (!alreadyWorked) {
        const delayMs = demoMode ? config.demoWorkMs : 50;
        await new Promise((resolve) => setTimeout(resolve, delayMs));
        appendEffect({ system: "worker", op: "work", id, uniqueKey, timestamp: new Date().toISOString() }, stateDir);
      }
      return { id, status: "worked" };
    },
  });

  const verifyItem = tool({
    name: "verify_item",
    description: "Verify the completed work on item.",
    inputSchema: { id: "string" },
    execute: ({ id }) => {
      ensureStateDir(stateDir);
      const effects = readEffects(stateDir);
      const uniqueKey = `${runId}:${id}`;
      const alreadyVerified = effects.some((e) => e.op === "verify" && e.uniqueKey === uniqueKey);
      if (!alreadyVerified) {
        appendEffect({ system: "verifier", op: "verify", id, uniqueKey, timestamp: new Date().toISOString() }, stateDir);
      }
      return { id, verified: true };
    },
  });

  const recordItem = tool({
    name: "record_item",
    description: "Record item progress and completion.",
    inputSchema: { id: "string" },
    execute: ({ id }) => {
      ensureStateDir(stateDir);
      const effects = readEffects(stateDir);
      const uniqueKey = `${runId}:${id}`;
      const alreadyRecorded = effects.some((e) => e.op === "record" && e.uniqueKey === uniqueKey);
      if (!alreadyRecorded) {
        appendEffect({ system: "recorder", op: "record", id, uniqueKey, timestamp: new Date().toISOString() }, stateDir);
      }
      return { id, recorded: true };
    },
  });

  return [pickItem, workItem, verifyItem, recordItem];
}

export function buildItemWorkflow(item: WorkItem) {
  return defineWorkflow({
    id: `item-workflow-${item.id}`,
    name: `Workflow for item ${item.id}`,
    steps: [
      inputStep(),
      toolStep("pick", "pick_item", {
        arguments: { id: "{{input.id}}", title: "{{input.title}}" },
      }),
      toolStep("work", "work_item", {
        arguments: { id: "{{input.id}}" },
      }),
      toolStep("verify", "verify_item", {
        arguments: { id: "{{input.id}}" },
      }),
      toolStep("record", "record_item", {
        arguments: { id: "{{input.id}}" },
      }),
      outputStep("final", { inputFrom: "nodes.record.content" }),
    ],
  }).workflow;
}
