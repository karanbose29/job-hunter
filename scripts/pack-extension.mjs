// Builds the Chrome Web Store upload from extension/: dist/job-hunter-extension-<version>.zip.
//   npm run pack:extension
//
// The store build differs from the folder you load unpacked in four ways:
// - no "key" in manifest.json: the store gives the item its own id, so the dev key is left out;
// - no localhost access, and no "Local Dev" choice in the panel's settings;
// - icons/icon-128.png is the logo drawn at 96 px inside 16 px of transparent padding, as the
//   store asks (the unpacked icon fills the square);
// - nothing but the files the extension uses (no README).
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { zipSync } from "fflate";
import sharp from "sharp";

const SRC = "extension";
const OUT = "dist";
// --beta: a copy for beta testers to load unpacked before the store approves the item. It keeps the
// dev key, so it has the id the server already accepts (EXTENSION_ORIGINS).
const BETA = process.argv.includes("--beta");
// --public (with --beta): also put it where the site serves it, /downloads/job-hunter-extension.zip,
// for the /extension page. Runs before every build and dev start (prebuild, predev).
const PUBLIC = process.argv.includes("--public");
const LOCAL = "http://localhost:3000";

function files(dir) {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? files(p) : [p];
  });
}

const manifest = JSON.parse(readFileSync(join(SRC, "manifest.json"), "utf8"));
if (!BETA) delete manifest.key;
manifest.host_permissions = manifest.host_permissions.filter((h) => !h.startsWith(LOCAL));

const out = {};
for (const path of files(SRC)) {
  const rel = relative(SRC, path);
  if (rel === "README.md" || rel === "icons/mark.svg" || rel.startsWith(".")) continue;
  let text = null;
  if (rel === "manifest.json") text = JSON.stringify(manifest, null, 2) + "\n";
  else if (rel === "lib.js") text = readFileSync(path, "utf8").replace(`, local: "${LOCAL}"`, "");
  else if (rel === "sidepanel.html") text = readFileSync(path, "utf8").replace(/\n\s*<option value="local">[^\n]*<\/option>/, "");
  out[rel] = text === null ? readFileSync(path) : new TextEncoder().encode(text);
}

// The store's icon rule: 96 x 96 artwork centred in 128 x 128.
const logo = await sharp(join(SRC, "icons/mark.svg")).resize(96, 96).png().toBuffer();
out["icons/icon-128.png"] = await sharp({ create: { width: 128, height: 128, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
  .composite([{ input: logo, left: 16, top: 16 }]).png().toBuffer();

// Fail loudly if a dev-only setting slipped through.
const check = new TextDecoder().decode(out["manifest.json"]) + new TextDecoder().decode(out["lib.js"]) + new TextDecoder().decode(out["sidepanel.html"]);
if (check.includes("localhost") || (!BETA && check.includes('"key"'))) throw new Error("The store build still mentions localhost or a key.");

// Small promo tile for the listing: 440 x 280, no alpha (the store refuses PNGs with it).
const mark = await sharp(join(SRC, "icons/mark.svg")).resize(112, 112).png().toBuffer();
const words = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="440" height="280">
  <text x="168" y="128" font-family="Helvetica, Arial, sans-serif" font-size="38" font-weight="700" fill="#0E0E10">Job Hunter</text>
  <text x="168" y="162" font-family="Helvetica, Arial, sans-serif" font-size="17" fill="#3a3a40">Save jobs. Copy your approved</text>
  <text x="168" y="184" font-family="Helvetica, Arial, sans-serif" font-size="17" fill="#3a3a40">answers into any form.</text>
</svg>`);
const tile = await sharp({ create: { width: 440, height: 280, channels: 3, background: "#FFF4EC" } })
  .composite([{ input: mark, left: 36, top: 84 }, { input: words, left: 0, top: 0 }]).removeAlpha().png().toBuffer();

mkdirSync(OUT, { recursive: true });
writeFileSync(join(OUT, "store-promo-440x280.png"), tile);
const zipPath = join(OUT, `job-hunter-extension-${manifest.version}${BETA ? "-beta" : ""}.zip`);
const zip = zipSync(out, { level: 9 });
writeFileSync(zipPath, zip);
if (PUBLIC) {
  if (!BETA) throw new Error("--public serves the beta build: pass --beta too.");
  mkdirSync("public/downloads", { recursive: true });
  writeFileSync("public/downloads/job-hunter-extension.zip", zip);
}
writeFileSync(join(OUT, "store-icon-128.png"), out["icons/icon-128.png"]);
console.log(`Wrote ${zipPath} (${Object.keys(out).length} files) and ${join(OUT, "store-icon-128.png")}`);
