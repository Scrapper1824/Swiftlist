import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "./config.js";

/** Exit code that tells scripts/run.mjs to pull, rebuild and restart. Keep in sync with run.mjs. */
export const UPDATE_EXIT_CODE = 75;

function findRoot(): string {
  let dir = path.dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 5; i++) {
    if (fs.existsSync(path.join(dir, "package.json"))) return dir;
    dir = path.dirname(dir);
  }
  return process.cwd();
}
export const appRoot = findRoot();

function git(args: string[], timeout = 30_000): Promise<string> {
  return new Promise((resolve, reject) =>
    execFile("git", args, { cwd: appRoot, timeout, windowsHide: true }, (err, stdout, stderr) =>
      err ? reject(new Error((stderr || err.message).trim())) : resolve(stdout.trim()),
    ),
  );
}

export type Version = { sha: string | null; shortSha: string | null; date: string | null; branch: string | null };

let versionCache: Version | null = null;
export async function getVersion(): Promise<Version> {
  if (versionCache) return versionCache;
  try {
    const [sha, date, branch] = await Promise.all([
      git(["rev-parse", "HEAD"]), git(["log", "-1", "--format=%cI"]), git(["rev-parse", "--abbrev-ref", "HEAD"]),
    ]);
    versionCache = { sha, shortSha: sha.slice(0, 7), date, branch };
  } catch {
    versionCache = { sha: null, shortSha: null, date: null, branch: null };
  }
  return versionCache;
}

export type UpdateInfo = {
  current: Version;
  upstream: string | null;
  behind: number;
  commits: { sha: string; subject: string }[];
  checkedAt: number;
  canUpdate: boolean;
  reason: string | null;
  lastUpdate: { state: "ok" | "failed"; from: string; to: string; error?: string; finishedAt: number } | null;
};

let checkCache: UpdateInfo | null = null;
const CHECK_TTL = 10 * 60_000;

function lastUpdate(): UpdateInfo["lastUpdate"] {
  try {
    return JSON.parse(fs.readFileSync(path.join(config.dataDir, "update-status.json"), "utf8"));
  } catch {
    return null;
  }
}

export async function checkForUpdates(force = false): Promise<UpdateInfo> {
  if (!force && checkCache && Date.now() - checkCache.checkedAt < CHECK_TTL) {
    return { ...checkCache, lastUpdate: lastUpdate() };
  }
  const current = await getVersion();
  const info: UpdateInfo = {
    current, upstream: null, behind: 0, commits: [], checkedAt: Date.now(), canUpdate: false, reason: null, lastUpdate: lastUpdate(),
  };
  if (!current.sha) {
    info.reason = "Updates need Swiftlist to be installed with git clone.";
    return (checkCache = info);
  }
  try {
    // Follow the branch this copy tracks; if it has none (or it was deleted after merging), follow main.
    const tracked = await git(["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"]).catch(() => null);
    const candidates = [tracked, "origin/main"].filter((x, i, a): x is string => !!x && a.indexOf(x) === i);
    let fetched: string | null = null;
    let lastError: Error | null = null;
    for (const ref of candidates) {
      const [remote, ...rest] = ref.split("/");
      try {
        // Compare against FETCH_HEAD so this works in shallow and single-branch clones too.
        await git(["fetch", "--quiet", remote, rest.join("/")], 60_000);
        fetched = ref;
        break;
      } catch (e) {
        lastError = e as Error;
      }
    }
    if (!fetched) throw lastError ?? new Error("No remote branch to update from.");
    info.upstream = fetched;
    info.behind = Number(await git(["rev-list", "--count", "HEAD..FETCH_HEAD"]));
    if (info.behind > 0) {
      const log = await git(["log", "--format=%h%x09%s", "-20", "HEAD..FETCH_HEAD"]);
      info.commits = log.split("\n").filter(Boolean).map((l) => {
        const [sha, ...s] = l.split("\t");
        return { sha, subject: s.join("\t") };
      });
    }
    const ahead = Number(await git(["rev-list", "--count", "FETCH_HEAD..HEAD"]));
    // npm sometimes rewrites package-lock.json on install; the updater resets that file itself.
    const dirty = (await git(["status", "--porcelain", "--untracked-files=no"]))
      .split("\n").filter((l) => l.trim() && !l.endsWith("package-lock.json")).join("\n");
    if (info.behind > 0 && ahead > 0) info.reason = "This copy has its own commits, so it can't update itself automatically.";
    else if (dirty) info.reason = "Some Swiftlist files were changed on this computer, so it can't update itself safely.";
    else if (process.env.SWIFTLIST_LAUNCHER !== "1") info.reason = "Start Swiftlist with `npm start` to enable one-click updates.";
  } catch (e) {
    info.reason = `Couldn't reach GitHub to check for updates: ${(e as Error).message.split("\n")[0]}`;
  }
  info.canUpdate = info.behind > 0 && !info.reason;
  return (checkCache = info);
}
