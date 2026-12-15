// Checks every link and image in an issue before it goes out: the links in the email itself, plus each event's
// own organizer page that the email's event pages point to. Writes reports/newsletter-links.md.
//   node scripts/check-newsletter-links.mjs --date 2026-12-14
import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { ROOT, loadAll } from "../src/lib.mjs";
import { buildIssue, toHtml, loadDraft } from "../src/newsletter.mjs";

const args = process.argv.slice(2);
const date = args[args.indexOf("--date") + 1];
const data = loadAll();
const issue = buildIssue(data, date);
const html = toHtml(issue, data.config);

const found = new Map();
const add = (url, where) => {
  if (/^https?:\/\//.test(url) && !found.has(url)) found.set(url, where);
};
for (const [, url] of html.matchAll(/href="([^"]+)"/g)) add(url.replace(/&amp;/g, "&"), "link in the email");
for (const [, url] of html.matchAll(/src="([^"]+)"/g)) add(url.replace(/&amp;/g, "&"), "image in the email");
// The email's event cards open our event pages; those send people on to the organizer.
for (const id of loadDraft(date).picks || []) {
  const e = data.events.find((x) => x.id === id);
  if (e?.url) add(e.url, `organizer page for ${e.title}`);
}

// Some sites refuse requests that don't look like a browser.
const BROWSER = "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";
async function check(url) {
  try {
    const res = await fetch(url, { redirect: "follow", headers: { "User-Agent": BROWSER, Accept: "text/html,image/*,*/*" }, signal: AbortSignal.timeout(25000) });
    if (res.status < 400) return { status: res.status, verdict: "OK" };
    return { status: res.status, verdict: [401, 403, 406, 429].includes(res.status) ? "BLOCKS ROBOTS (open it yourself)" : "BROKEN" };
  } catch (err) {
    return { status: "–", verdict: `BROKEN (${err.cause?.code || err.message})` };
  }
}

const rows = [];
for (const [url, where] of found) rows.push({ url, where, ...(await check(url)) });
const broken = rows.filter((r) => r.verdict.startsWith("BROKEN"));
const md = `# Link check: newsletter for ${date}

${rows.length} links and images checked: **${rows.filter((r) => r.verdict === "OK").length} OK**, **${broken.length} broken**, ${rows.filter((r) => r.verdict.startsWith("BLOCKS")).length} that block automated checks.

| Result | Status | What | Link |
|---|---|---|---|
${rows.map((r) => `| ${r.verdict} | ${r.status} | ${r.where} | ${r.url} |`).join("\n")}
`;
mkdirSync(join(ROOT, "reports"), { recursive: true });
writeFileSync(join(ROOT, "reports/newsletter-links.md"), md);
console.log(md);
process.exit(broken.length ? 1 : 0);
