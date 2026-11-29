/**
 * Makes .githooks/pre-push run for everyone who installs packages here (npm's and pnpm's `prepare`), on every branch
 * and worktree. It copies the hook into git's own hooks folder (the shared `.git/hooks`), which no checkout can lose
 * by switching to an older branch, and lets git use that folder. When Cursor's agent hooks hold `core.hooksPath` (a
 * dispatcher that calls an "original" hooks folder), it links `pre-push` into the dispatcher and points the
 * dispatcher's original at that same folder, so Cursor's own hooks keep running too. It does nothing on a build host
 * or where this is not a git checkout, and it never fails an install. Standard: ~/.claude/standards/pre-push-check.md.
 */
import { execFileSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";

const git = (...args) => execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
const host = ["RENDER", "CI", "WORKERS_CI", "CF_PAGES", "VERCEL", "NETLIFY"].some(k => process.env[k]);
if (!host && existsSync(".githooks/pre-push")) {
  try {
    const top = git("rev-parse", "--show-toplevel");
    const hooks = resolve(top, git("rev-parse", "--git-common-dir"), "hooks");
    const source = join(top, ".githooks/pre-push");
    const target = join(hooks, "pre-push");
    mkdirSync(hooks, { recursive: true });
    if (!existsSync(target) || !readFileSync(source).equals(readFileSync(target))) copyFileSync(source, target);
    chmodSync(target, 0o755);

    let current = "";
    try { current = git("config", "core.hooksPath"); } catch { /* not set: git already uses its own folder */ }
    const dir = current && (isAbsolute(current) ? current : resolve(top, current));
    if (dir && existsSync(join(dir, ".dispatcher")) && existsSync(join(dir, ".cursor-original-hooks-path"))) {
      /* Cursor's dispatcher: give it a pre-push and have it call git's own folder. */
      writeFileSync(join(dir, ".cursor-original-hooks-path"), hooks);
      if (!existsSync(join(dir, "pre-push"))) symlinkSync(".dispatcher", join(dir, "pre-push"));
    } else if (current && (current === ".githooks" || dir === resolve(top, ".githooks"))) {
      git("config", "--unset", "core.hooksPath");
    } else if (dir && dir !== hooks) {
      console.warn(`install-git-hooks: core.hooksPath is ${current}, so the pre-push check in ${hooks} will not run.`);
    }
  } catch { /* not a git checkout, git is missing or the folder is not ours to write: nothing to install */ }
}
