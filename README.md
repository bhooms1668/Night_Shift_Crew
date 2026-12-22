# Omega Agent Team Crash-Safe Skeleton

A robust Node.js TypeScript (ESM) project for an Omega agent team workflow skeleton, featuring durable workflows, automatic disk checkpoints, crash recovery, idempotent step execution, and continuous run logging.

## Attribution of Omega Features

This project utilizes Omega's official `@future-agi/omega-core` library primitives (modeled after Cookbook recipes 39 and 41):
- **`defineWorkflow`**: Builds the graph of steps (`inputStep`, `toolStep`, `outputStep`).
- **`AgentWorkflowRunner`**: Executes workflows and streams checkpoint events via `onEvent`.
- **`runner.resume(...)`**: Restores state from the last saved checkpoint and continues execution from the correct superstep without re-running completed steps.

Custom code is used exclusively where Omega has no built-in wrapper:
- **Atomic File Renaming & Windows Retry**: `saveCheckpointAtomic` writes to `.tmp` files and performs robust retries on Windows `EPERM`/`EBUSY` file locking errors.
- **Continuous Run Logger**: Writes both structured JSONL events (`runs/<run-id>.jsonl`) and human-readable logs (`runs/<run-id>.log`), explicitly logging resume events.

---

## Setup

1. Install dependencies:
   ```bash
   npm install
   ```
2. Copy `.env.example` to `.env` and fill in your Gemini API key if running live models (keyless mock/placeholder execution runs successfully without one):
   ```bash
   cp .env.example .env
   ```

---

## How to Run

- **Full Run**:
  ```bash
  npm start
  ```
- **Demo Run (10 items, tuned duration)**:
  ```bash
  npm run demo
  ```
- **Status (inspect saved progress)**:
  ```bash
  npm run status
  ```
- **Test Suite**:
  ```bash
  npm test
  ```

---

## Pull-the-Plug Test Guide

To verify crash safety and resume durability:
1. Start a run or demo:
   ```bash
   npm start
   ```
2. While the workflow is running and processing items, kill the process mid-run (`Ctrl+C` or closing the terminal / killing the Node.js process).
3. Check status to see saved progress:
   ```bash
   npm run status
   ```
4. Restart the run:
   ```bash
   npm start
   ```
5. Observe in the console and in `runs/<run-id>.log` that it resumes from the exact last saved step, logs a clear resume event ("resumed at item N step..."), skips already completed items and steps, and continues to completion without re-executing finished actions.
