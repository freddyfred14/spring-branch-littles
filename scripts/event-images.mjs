// Makes an AI illustration for every upcoming event and weekly program that doesn't have an image yet,
// using OpenAI's image API, and records it in the data files.
// Usage: OPENAI_API_KEY=... node scripts/event-images.mjs
//   MAX_IMAGES=30           most images to make in one run (cost guard)
//   OPENAI_IMAGE_MODEL=...  image model (default: the newest one the account can use)
//   OPENAI_IMAGE_QUALITY=.. low | medium | high (default medium)
//   DRY_RUN=1               print the prompts without calling the API
//   REDO=1                  also remake existing AI illustrations for upcoming events and weekly programs
//                           (real photos and images with "imageLocked": true are never replaced)
import { readFileSync, writeFileSync, mkdirSync, existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { ROOT, today, addDays, AGES } from "../src/lib.mjs";
import { pickImageModel, generateImage } from "../src/openai.mjs";

const KEY = process.env.OPENAI_API_KEY;
const DRY = !!process.env.DRY_RUN;
const MAX = Number(process.env.MAX_IMAGES || 30);
let MODEL = process.env.OPENAI_IMAGE_MODEL || "";
const QUALITY = process.env.OPENAI_IMAGE_QUALITY || "medium";

if (!KEY && !DRY) {
  console.log("No OPENAI_API_KEY set, so no images were made. Add it as a repository secret to turn this on.");
  process.exit(0);
}

const REDO = !!process.env.REDO;
const RULES = "No text, no words, no signs, no logos, no brand names, no recognizable real people or real landmarks. Nothing scary.";

// Every image captures a real moment of joy, but the look varies so the site doesn't feel like one stock shoot.
const JOY = "Capture a moment of real joy: big genuine smiles and laughter, kids mid-action (jumping, dancing, reaching, giggling, pointing in wonder) and grown-ups laughing along with them. Lively and full of energy, never posed or stiff.";
const LOOKS = [
  "Bright, joyful lifestyle photograph, landscape 3:2, vivid true-to-life colors, lighting that fits the scene, shot like a family magazine cover.",
  "Candid documentary-style photograph, landscape 3:2, warm glowing light that fits the scene, a little motion in the frame.",
  "Close-up joyful photograph, landscape 3:2, shallow depth of field, rich colors, faces full of delight.",
  "Wide, festive photograph, landscape 3:2, a colorful scene bustling with happy families.",
  "Playful, high-energy snapshot, landscape 3:2, bold cheerful colors, caught mid-laugh.",
];
// Who's in the picture rotates, so every kind of Houston family shows up across the site. A prompt that already
// says who the people are keeps its own casting.
const CASTS = [
  "a Black mom and her two kids, with a Latino dad and his daughter nearby",
  "an East Asian dad and his toddler son, next to a white mom with twin girls",
  "a South Asian grandmother with her grandkids, and a Black dad with his son",
  "a Latina mom with a baby on her hip and her preschool daughter, beside a Middle Eastern family",
  "two moms with their multiracial son, and an East Asian family with a toddler",
  "a white dad with his daughter on his shoulders, next to a Black grandmother and her grandson",
  "a Middle Eastern mom in a hijab with her two boys, and a Latino family with a baby in a carrier",
  "a multiracial family with three kids, and a South Asian dad with his toddler",
  "a Black family with a newborn and a big sister, and a white mom with her son in a wheelchair",
  "two dads with their Latina daughter, and a Korean-American mom with her preschooler",
];
const NAMES_PEOPLE = /\b(black|white|latin[oa]|latinx|hispanic|asian|korean|chinese|japanese|vietnamese|filipin[oa]|indian|south asian|middle eastern|arab|hijab|multiracial|biracial|indigenous|caucasian)\b/i;
const pick = (list, id) => list[[...id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % list.length];

const config = JSON.parse(readFileSync(join(ROOT, "site.config.json"), "utf8"));
const now = today(config.timezone);
const files = {
  events: join(ROOT, "data/events.json"),
  recurring: join(ROOT, "data/recurring.json"),
  posts: join(ROOT, "data/posts.json"),
};
const data = Object.fromEntries(Object.entries(files).map(([k, f]) => [k, JSON.parse(readFileSync(f, "utf8"))]));

const firstSentence = (s) => s.split(/(?<=\.)\s/)[0].replace(/\.$/, "");
function scene(x) {
  if (x.imagePrompt) return x.imagePrompt;
  const ages = x.ages.map((a) => AGES[a].label.toLowerCase()).join(" and ");
  return `A scene of kids (${ages}) and their grown-ups enjoying "${x.title}" ${x.indoor ? "indoors" : "outdoors"}. ${x.description}`;
}
function prompt(x) {
  const s = scene(x);
  const cast = x.posts ? "" : NAMES_PEOPLE.test(s) ? "Show the people exactly as described." : `The people: ${pick(CASTS, x.id)}.`;
  return `${pick(LOOKS, x.id)} ${s} ${cast} ${JOY} ${RULES}`;
}

// Blog posts get a cover only when they have an imagePrompt (articles); quick reads stay text-only.
// With REDO, AI illustrations for upcoming listings are remade too; real photos and locked images never are.
const redoable = (x) => REDO && x.imageCredit === "AI illustration" && !x.imageLocked;
const todo = [
  ...data.events.filter((e) => e.kind === "event" && (e.endDate || e.date) >= now && e.date <= addDays(now, 60)).filter((x) => !x.image || redoable(x)),
  ...data.recurring.filter((x) => !x.image || redoable(x)),
  ...data.posts.filter((p) => p.imagePrompt && !p.image),
];
const folder = (x) => (data.posts.includes(x) ? "blog" : "events");

console.log(`${todo.length} item(s) need an image; making up to ${MAX}.`);
mkdirSync(join(ROOT, "public/img/events"), { recursive: true });
mkdirSync(join(ROOT, "public/img/blog"), { recursive: true });

if (!DRY && todo.length && !MODEL) {
  MODEL = await pickImageModel(KEY);
  if (!MODEL) {
    console.log("::error::This OpenAI account has no image models. At platform.openai.com, check Settings → Organization → General (verify your organization) and Limits.");
    process.exit(1);
  }
}
if (!DRY) console.log(`Using ${MODEL}.`);

let made = 0;
let failed = 0;
for (const x of todo.slice(0, MAX)) {
  const text = data.posts.includes(x) ? `${LOOKS[0]} ${scene(x)} ${JOY} ${RULES}` : prompt(x);
  if (DRY) {
    console.log(`\n${x.id}\n  ${text}`);
    continue;
  }
  try {
    const image = await generateImage(KEY, MODEL, text, { quality: QUALITY });
    // A new file name every time, so email apps and Buttondown, which keep their own copy of an image, show the new one.
    const path = `/img/${folder(x)}/${x.id}-${Date.now().toString(36)}.jpg`;
    writeFileSync(join(ROOT, "public", path), image);
    if (x.image && x.image !== path) for (const old of [x.image, x.image.replace(/(\.\w+)$/, "-800$1")]) rmSync(join(ROOT, "public", old), { force: true });
    x.image = path;
    x.imageAlt = `Illustration: ${firstSentence(scene(x))}`;
    x.imageCredit = "AI illustration";
    made++;
    console.log(`made ${path}`);
  } catch (err) {
    // A wrong model or account problem fails every request the same way: stop rather than repeat it 20 times.
    if (err.fatal && !made) {
      console.log(`::error::${err.message}`);
      process.exit(1);
    }
    failed++;
    console.log(`::warning::No image for ${x.id}: ${err.message}`);
  }
}

if (made) for (const [k, f] of Object.entries(files)) writeFileSync(f, `${JSON.stringify(data[k], null, 2)}\n`);
console.log(`Done: ${made} made, ${failed} failed, ${Math.max(0, todo.length - MAX)} left for next time.`);
// A bad key or model fails every request; make that run fail so GitHub emails the owner.
if (failed && !made) process.exit(1);
