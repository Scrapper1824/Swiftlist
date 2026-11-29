#!/usr/bin/env node
// Swiftlist launcher: runs the server, restarts it if it crashes, and performs
// one-click updates (git pull → npm install → npm run build → restart) when the
// admin asks for one. It has no dependencies, so it keeps working while
// node_modules is being reinstalled.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const UPDATE_EXIT_CODE = 75; // keep in sync with server/updater.ts
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
process.chdir(root);
if (fs.existsSync(".env")) process.loadEnvFile(".env");
const dataDir = path.resolve(process.env.DATA_DIR ?? "./data");
fs.mkdirSync(dataDir, { recursive: true });
const logFile = path.join(dataDir, "update.log");
const isWin = process.platform === "win32";

function log(msg) {
  const line = `[${new Date().toISOString()}] ${msg}`;
  console.log(`🦊 ${msg}`);
  fs.appendFileSync(logFile, line + "\n");
}

function run(cmd, args) {
  log(`$ ${cmd} ${args.join(" ")}`);
  const r = spawnSync(cmd, args, { cwd: root, encoding: "utf8", shell: isWin && cmd === "npm", windowsHide: true });
  if (r.stdout) fs.appendFileSync(logFile, r.stdout);
  if (r.stderr) fs.appendFileSync(logFile, r.stderr);
  if (r.status !== 0) {
    const lines = `${r.stdout ?? ""}\n${r.stderr ?? ""}`.split("\n").map((l) => l.trim()).filter(Boolean);
    const detail = lines.filter((l) => /error|fatal|conflict/i.test(l)).pop() ?? lines.pop() ?? "";
    throw new Error(`"${cmd} ${args.join(" ")}" failed${detail ? `: ${detail.slice(0, 300)}` : ""}`);
  }
  return (r.stdout ?? "").trim();
}

const build = () => {
  run("npm", ["install", "--no-audit", "--no-fund"]);
  run("npm", ["run", "build"]);
};

function update() {
  const from = run("git", ["rev-parse", "HEAD"]);
  const status = { state: "ok", from, to: from, finishedAt: 0 };
  try {
    // The server already worked out which remote branch to follow and fetched it.
    run("git", ["merge", "--ff-only", "FETCH_HEAD"]);
    status.to = run("git", ["rev-parse", "HEAD"]);
    build();
    log(`Updated ${from.slice(0, 7)} → ${status.to.slice(0, 7)}`);
  } catch (e) {
    status.state = "failed";
    status.error = e.message;
    log(`Update failed: ${e.message}. Going back to ${from.slice(0, 7)}.`);
    try {
      run("git", ["reset", "--hard", from]);
      build();
    } catch (e2) {
      log(`Rollback rebuild failed: ${e2.message}`);
    }
  }
  status.finishedAt = Date.now();
  fs.writeFileSync(path.join(dataDir, "update-status.json"), JSON.stringify(status));
}

let crashes = [];

function start() {
  if (!fs.existsSync(path.join(root, "dist/server/index.js"))) {
    log("First start: building Swiftlist…");
    build();
  }
  const child = spawn(process.execPath, ["dist/server/index.js"], {
    cwd: root,
    stdio: "inherit",
    env: { ...process.env, SWIFTLIST_LAUNCHER: "1", NODE_ENV: process.env.NODE_ENV ?? "production" },
  });
  const forward = (sig) => () => child.kill(sig);
  const onInt = forward("SIGINT");
  const onTerm = forward("SIGTERM");
  process.on("SIGINT", onInt);
  process.on("SIGTERM", onTerm);

  child.on("exit", (code, signal) => {
    process.off("SIGINT", onInt);
    process.off("SIGTERM", onTerm);
    if (code === UPDATE_EXIT_CODE) {
      log("Updating Swiftlist…");
      update();
      return start();
    }
    if (code === 0 || signal === "SIGINT" || signal === "SIGTERM") process.exit(0);
    const now = Date.now();
    crashes = crashes.filter((t) => now - t < 60_000).concat(now);
    if (crashes.length >= 5) {
      log("Swiftlist crashed 5 times in a minute. Stopping. See the messages above.");
      process.exit(1);
    }
    log(`Swiftlist stopped unexpectedly (code ${code}). Restarting in 2 seconds…`);
    setTimeout(start, 2000);
  });
}

start();
