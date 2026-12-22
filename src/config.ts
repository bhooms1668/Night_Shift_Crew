import dotenv from "dotenv";

dotenv.config();

export interface Config {
  geminiApiKey: string;
  omegaModel: string;
  firstByteTimeoutMs: number;
  demoWorkMs: number;
  nightItems: number;
  nightWorkMs: number;
}

export function loadConfig(): Config {
  const rawDemoMs = parseInt(process.env.DEMO_WORK_MS || "25000", 10);
  const demoWorkMs = rawDemoMs < 5000 ? 25000 : rawDemoMs;

  const nightItems = parseInt(process.env.NIGHT_ITEMS || "400", 10);
  const rawNightMs = parseInt(process.env.NIGHT_WORK_MS || "60000", 10);
  const nightWorkMs = rawNightMs < 5000 ? 60000 : rawNightMs;

  return {
    geminiApiKey: process.env.GEMINI_API_KEY || "",
    omegaModel: process.env.OMEGA_MODEL || "google:gemini-3.1-flash-lite",
    firstByteTimeoutMs: parseInt(process.env.OMEGA_MODEL_FIRST_BYTE_TIMEOUT_MS || "180000", 10),
    demoWorkMs,
    nightItems,
    nightWorkMs,
  };
}
