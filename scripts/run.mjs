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

{
  const [major, minor] = process.versions.node.split(".").map(Number);
  if (major < 22 || (major === 22 && minor < 12)) {
    console.warn(
      `🦊 Swiftlist needs Node.js 22.12 or newer and this is ${process.version}, which no longer gets security fixes. ` +
        "Install the current LTS from https://nodejs.org and start Swiftlist again.",
    );
  }
}

function log(msg) {
  const line = `[${new Date().toISOString()}] ${msg}`;
  console.log(`🦊 ${msg}`);
  fs.appendFileSync(logFile, line + "\n");
}

function run(cmd, args) {
  log(`$ ${cmd} ${args.join(" ")}`);
  // A big maxBuffer: compiling better-sqlite3 from source on Linux prints a lot, and hitting
  // the default 1 MB limit would kill npm halfway and look like a failed update.
  const r = spawnSync(cmd, args, {
    cwd: root, encoding: "utf8", shell: isWin && cmd === "npm", windowsHide: true, maxBuffer: 256 * 1024 * 1024,
  });
  if (r.stdout) fs.appendFileSync(logFile, r.stdout);
  if (r.stderr) fs.appendFileSync(logFile, r.stderr);
  if (r.status !== 0) {
    const lines = `${r.stdout ?? ""}\n${r.stderr ?? ""}`.split("\n").map((l) => l.trim()).filter(Boolean);
    const detail = lines.filter((l) => /error|fatal|conflict/i.test(l)).pop() ?? lines.pop() ?? "";
    throw new Error(`"${cmd} ${args.join(" ")}" failed${detail ? `: ${detail.slice(0, 300)}` : ""}`);
  }
  return (r.stdout ?? "").trim();
}

const stampFile = path.join(root, "dist", ".build-stamp");

/** The commit this folder is on, or null when it isn't a git clone. */
function currentHead() {
  const r = spawnSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8", windowsHide: true });
  return r.status === 0 ? r.stdout.trim() : null;
}

const build = () => {
  // --include=dev: the build needs Vite and TypeScript even when NODE_ENV=production is set
  // (for example in a systemd unit), which would otherwise make npm skip them.
  run("npm", ["install", "--include=dev", "--no-audit", "--no-fund"]);
  run("npm", ["run", "build"]);
  // Remember which commit dist/ was built from, so a manual `git pull` triggers a rebuild.
  fs.writeFileSync(stampFile, currentHead() ?? "unknown");
};

function needsBuild() {
  if (!fs.existsSync(path.join(root, "dist/server/index.js")) || !fs.existsSync(path.join(root, "dist/web/index.html"))) {
    return "First start: building Swiftlist…";
  }
  const head = currentHead();
  if (!head) return null;
  let built = null;
  try { built = fs.readFileSync(stampFile, "utf8").trim(); } catch { /* built before stamps existed */ }
  if (built !== head) return `New code found (${head.slice(0, 7)}): rebuilding Swiftlist…`;
  return null;
}

function update() {
  const from = run("git", ["rev-parse", "HEAD"]);
  const status = { state: "ok", from, to: from, finishedAt: 0 };
  try {
    // npm may have rewritten the lockfile locally; take the published one.
    run("git", ["checkout", "--", "package-lock.json"]);
    // The server already worked out which remote branch to follow and fetched it into this ref.
    run("git", ["merge", "--ff-only", "refs/swiftlist/target"]);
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

// `node scripts/run.mjs --build-only` builds if needed and exits (used by the Linux installer).
if (process.argv.includes("--build-only")) {
  const why = needsBuild();
  if (!why) {
    console.log("🦊 Swiftlist is already built.");
    process.exit(0);
  }
  log(why);
  try {
    build();
    log("Build finished.");
    process.exit(0);
  } catch (e) {
    log(`Build failed: ${e.message}`);
    process.exit(1);
  }
}

let crashes = [];

function start() {
  const why = needsBuild();
  if (why) {
    log(why);
    try {
      build();
    } catch (e) {
      log(`Build failed: ${e.message}`);
      if (!fs.existsSync(path.join(root, "dist/server/index.js"))) process.exit(1);
      log("Starting the previous build instead.");
    }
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
