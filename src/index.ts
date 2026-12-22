import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { runQueue, readSavedCheckpoint } from "./runner.js";
import { WorkItem, readEffects } from "./workflow.js";
import { loadConfig } from "./config.js";

const STATE_DIR = "state";
const RUN_META_FILE = join(STATE_DIR, "run-meta.json");

const DEFAULT_ITEMS: WorkItem[] = [
  { id: "item-1", title: "Refactor database connection pool" },
  { id: "item-2", title: "Implement rate limiting middleware" },
  { id: "item-3", title: "Add OpenAPI documentation endpoints" },
  { id: "item-4", title: "Upgrade dependency packages" },
  { id: "item-5", title: "Fix token expiration bug in auth" },
];

const DEMO_ITEMS: WorkItem[] = Array.from({ length: 10 }, (_, i) => ({
  id: `demo-item-${i + 1}`,
  title: `Batch processing task number ${i + 1}`,
}));

async function main() {
  const command = process.argv[2] || "start";
  const config = loadConfig();

  if (command === "status") {
    console.log("=== Omega Queue Workflow Status ===");
    if (existsSync(RUN_META_FILE)) {
      try {
        const meta = JSON.parse(readFileSync(RUN_META_FILE, "utf8"));
        console.log(`Active / Last Run ID: ${meta.runId}`);
      } catch {}
    } else {
      console.log("No run recorded yet.");
    }

    const checkpoint = readSavedCheckpoint();
    if (checkpoint) {
      console.log(`Completed Item IDs: ${JSON.stringify(checkpoint.completedItemIds || [])}`);
      console.log(`Completed Steps Count: ${checkpoint.completedStepsCount || 0}`);
      if (checkpoint.checkpoint) {
        console.log(`Last Checkpoint Phase: ${checkpoint.checkpoint.phase}, Superstep: ${checkpoint.checkpoint.superstep}`);
        console.log(`Next Nodes: ${JSON.stringify(checkpoint.checkpoint.nextNodeIds || [])}`);
      }
    } else {
      console.log("No saved checkpoint state found.");
    }

    const effects = readEffects();
    console.log(`Total recorded side effects: ${effects.length}`);
    return;
  }

  if (command === "demo") {
    console.log("Starting demo run (10 items, full DEMO_WORK_MS duration)...");
    await runQueue(DEMO_ITEMS, { stateDir: STATE_DIR, runsDir: "runs", demoMode: true });
    return;
  }

  if (command === "night") {
    const nightItemsCount = config.nightItems;
    console.log(`Starting night run (${nightItemsCount} items, NIGHT_WORK_MS duration)...`);
    const NIGHT_ITEMS: WorkItem[] = Array.from({ length: nightItemsCount }, (_, i) => ({
      id: `night-item-${i + 1}`,
      title: `Nightly background queue task number ${i + 1}`,
    }));
    await runQueue(NIGHT_ITEMS, { stateDir: STATE_DIR, runsDir: "runs", nightMode: true });
    return;
  }

  // Default start command
  console.log("Starting default work queue run (5 items)...");
  await runQueue(DEFAULT_ITEMS, { stateDir: STATE_DIR, runsDir: "runs", demoMode: false });
}

main().catch((err) => {
  console.error("Workflow error:", err);
  process.exit(1);
});
