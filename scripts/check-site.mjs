/**
 * The check run before every push to main (`npm run check:push`, from .githooks/pre-push), since a push to main is
 * a live deploy. The site is plain HTML with no build, so there is nothing to type-check; instead it makes sure the
 * deploy cannot break the site: wrangler.jsonc reads, every local link, picture, script and stylesheet in every page
 * points at a file that is really here (and not one .assetsignore keeps off the site), every page in sitemap.xml
 * exists, no file is over Cloudflare's 25 MiB limit for one asset, and every script is allowed by the
 * Content-Security-Policy recorded in security-headers.json. No packages needed.
 * Standard: ~/.claude/standards/pre-push-check.md.
 */
import { createHash } from "node:crypto";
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

/* Every inline script must be allowed by the Content-Security-Policy set on Render (security-headers.json), or the
   browser blocks it on the live site. Script tags with a src are checked by origin; JSON-LD is never run. */
const policy = JSON.parse(readFileSync(join(root, "security-headers.json"), "utf8"))["/*"]["Content-Security-Policy"];
const allowed = new Set((/script-src([^;]*)/.exec(policy)?.[1] ?? "").trim().split(/\s+/));
for (const page of live.filter(f => f.endsWith(".html"))) {
  const html = readFileSync(join(site, page), "utf8");
  for (const [, attrs, body] of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
    const src = /\bsrc\s*=\s*["']([^"']+)["']/i.exec(attrs)?.[1];
    if (src) {
      if (/^https?:\/\//i.test(src) && !allowed.has(new URL(src).origin)) problems.push(`${page} loads a script from ${new URL(src).origin}, which security-headers.json's script-src doesn't allow`);
      continue;
    }
    if (/type\s*=\s*["']?application\/ld\+json/i.test(attrs)) continue;
    const hash = `'sha256-${createHash("sha256").update(body, "utf8").digest("base64")}'`;
    if (!allowed.has(hash)) problems.push(`${page} has an inline script the Content-Security-Policy doesn't allow: add ${hash} to security-headers.json and to the header on Render`);
  }
  if (/<[a-z][^<>]*?\son[a-z]+\s*=/i.test(html.replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, ""))) problems.push(`${page} has an inline onclick-style handler, which the Content-Security-Policy blocks`);
}

/* Dextr's accessibility options (Anton, 15 Dec 2026, ~/.claude/standards/accessibility-options.md): every page loads
   the shared script, and every page has the Accessibility switch that shows its button. */
for (const page of live.filter(f => f.endsWith(".html"))) {
  const html = readFileSync(join(site, page), "utf8").replace(/<!--[\s\S]*?-->/g, "");
  if (!html.includes('src="https://www.dextr.studio/dextr-access.js"')) problems.push(`${page} doesn't load https://www.dextr.studio/dextr-access.js`);
  if (!/<button\b[^>]*\bdata-dextr-access-switch\b/.test(html)) problems.push(`${page} has no Accessibility switch (a button with data-dextr-access-switch)`);
}

if (problems.length) {
  console.error(`check-site: ${problems.length} problem${problems.length > 1 ? "s" : ""}:\n  ${problems.join("\n  ")}`);
  process.exit(1);
}
console.log(`check-site: ${live.length} files, ${live.filter(f => f.endsWith(".html")).length} pages, every link and picture found.`);
