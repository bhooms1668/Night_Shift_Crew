import dotenv from "dotenv";

dotenv.config();

export interface Config {
  geminiApiKey: string;
  omegaModel: string;
  firstByteTimeoutMs: number;
  demoWorkMs: number;
}

export function loadConfig(): Config {
  const rawDemoMs = parseInt(process.env.DEMO_WORK_MS || "25000", 10);
  const demoWorkMs = rawDemoMs < 5000 ? 25000 : rawDemoMs;

  return {
    geminiApiKey: process.env.GEMINI_API_KEY || "",
    omegaModel: process.env.OMEGA_MODEL || "google:gemini-3.1-flash-lite",
    firstByteTimeoutMs: parseInt(process.env.OMEGA_MODEL_FIRST_BYTE_TIMEOUT_MS || "180000", 10),
    demoWorkMs,
  };
}
