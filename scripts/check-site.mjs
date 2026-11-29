/**
 * The check run before every push to main (`npm run check:push`, from .githooks/pre-push), since a push to main is
 * a live deploy. The site is plain HTML with no build, so there is nothing to type-check; instead it makes sure the
 * deploy cannot break the site: wrangler.jsonc reads, every local link, picture, script and stylesheet in every page
 * points at a file that is really here (and not one .assetsignore keeps off the site), every page in sitemap.xml
 * exists, and no file is over Cloudflare's 25 MiB limit for one asset. No packages needed.
 * Standard: ~/.claude/standards/pre-push-check.md.
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";

const root = resolve(dirname(new URL(import.meta.url).pathname), "..");
const problems = [];

let config;
try {
  config = JSON.parse(readFileSync(join(root, "wrangler.jsonc"), "utf8").replace(/^\s*\/\/.*$/gm, ""));
} catch (e) { problems.push(`wrangler.jsonc does not read: ${e.message}`); }
const site = resolve(root, config?.assets?.directory ?? ".");

const ignored = new Set(readFileSync(join(root, ".assetsignore"), "utf8").split("\n").map(l => l.trim()).filter(Boolean));
const served = rel => !rel.split("/").some(part => ignored.has(part)) && !ignored.has(rel);

const files = [];
(function walk(dir) {
  for (const name of readdirSync(dir)) {
    if (name === ".git" || name === "node_modules") continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path); else files.push(relative(site, path).split(sep).join("/"));
  }
})(site);
const live = files.filter(served);

for (const rel of live) {
  const size = statSync(join(site, rel)).size;
  if (size > 25 * 1024 * 1024) problems.push(`${rel} is ${(size / 1048576).toFixed(1)} MiB; Cloudflare serves at most 25 MiB per file`);
}

/* What the site answers for a path, as Cloudflare's auto-trailing-slash handling does. */
const answers = path => {
  const clean = path.replace(/\/+$/, "");
  const options = clean === "" ? ["index.html"] : [clean, `${clean}.html`, `${clean}/index.html`];
  return options.some(o => live.includes(o));
};

const local = url => url && !/^(?:[a-z][a-z0-9+.-]*:|\/\/|#|\{|\$)/i.test(url);
for (const page of live.filter(f => f.endsWith(".html"))) {
  const html = readFileSync(join(site, page), "utf8").replace(/<!--[\s\S]*?-->/g, "");
  const urls = [...html.matchAll(/\s(?:href|src|poster)\s*=\s*["']([^"']*)["']/gi)].map(m => m[1]);
  for (const m of html.matchAll(/\ssrcset\s*=\s*["']([^"']*)["']/gi)) urls.push(...m[1].split(",").map(s => s.trim().split(/\s+/)[0]));
  for (const raw of urls) {
    if (!local(raw)) continue;
    const path = decodeURI(raw.split(/[?#]/)[0]);
    if (!path) continue;
    const target = path.startsWith("/") ? path.slice(1) : relative(site, resolve(site, dirname(page), path)).split(sep).join("/");
    if (!answers(target)) problems.push(`${page} links to ${raw}, which is not on the site`);
  }
}

if (existsSync(join(site, "sitemap.xml"))) {
  for (const [, loc] of readFileSync(join(site, "sitemap.xml"), "utf8").matchAll(/<loc>\s*([^<]+?)\s*<\/loc>/g)) {
    const path = new URL(loc).pathname.slice(1);
    if (!answers(path)) problems.push(`sitemap.xml lists ${loc}, which is not on the site`);
  }
}

if (problems.length) {
  console.error(`check-site: ${problems.length} problem${problems.length > 1 ? "s" : ""}:\n  ${problems.join("\n  ")}`);
  process.exit(1);
}
console.log(`check-site: ${live.length} files, ${live.filter(f => f.endsWith(".html")).length} pages, every link and picture found.`);
