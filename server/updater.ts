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
    // Follow the branch this copy tracks. Once that branch has been merged into main (or if it
    // was deleted, or there is none), follow main, so old installs move onto the release branch.
    const tracked = await git(["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"]).catch(() => null);
    const fetchInto = async (ref: string, local: string) => {
      const [remote, ...rest] = ref.split("/");
      await git(["fetch", "--quiet", remote, `+refs/heads/${rest.join("/")}:${local}`], 60_000);
      return git(["rev-parse", local]);
    };
    const mainSha = await fetchInto("origin/main", "refs/swiftlist/main").catch(() => null);
    let trackedSha: string | null = null;
    if (tracked && tracked !== "origin/main") trackedSha = await fetchInto(tracked, "refs/swiftlist/tracked").catch(() => null);
    let target: string | null = null;
    if (trackedSha) {
      const merged = mainSha
        ? await git(["merge-base", "--is-ancestor", trackedSha, mainSha]).then(() => true, () => false)
        : false;
      target = merged ? mainSha : trackedSha;
      info.upstream = merged ? "origin/main" : tracked;
    } else if (mainSha) {
      target = mainSha;
      info.upstream = "origin/main";
    }
    if (!target) throw new Error("Couldn't fetch the main branch from GitHub.");
    // The launcher (scripts/run.mjs) fast-forwards to this ref when an update is requested.
    await git(["update-ref", "refs/swiftlist/target", target]);
    info.behind = Number(await git(["rev-list", "--count", `HEAD..${target}`]));
    if (info.behind > 0) {
      const log = await git(["log", "--format=%h%x09%s", "--no-merges", "-20", `HEAD..${target}`]);
      info.commits = log.split("\n").filter(Boolean).map((l) => {
        const [sha, ...s] = l.split("\t");
        return { sha, subject: s.join("\t") };
      });
    }
    const ahead = Number(await git(["rev-list", "--count", `${target}..HEAD`]));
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
