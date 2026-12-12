/**
 * Build a static release folder.
 *
 *   node tools/pack.mjs
 *
 * Output: dist/ with index.html at its root, ready to serve or zip.
 * The script clears dist/ first and verifies the required runtime files.
 */
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DIST = join(ROOT, "dist");

const ENTRIES = [
  "index.html",
  "css",
  "js",
  "vendor",
  "demo",
  "README.md",
  "serve.mjs",
];

const REQUIRED = [
  "index.html",
  "css/style.css",
  "js/app.js",
  "js/spine-viewer.js",
  "js/demo-assets.js",
  "vendor/pixi.min.js",
  "vendor/pixi-spine-3.8.umd.js",
  "vendor/jszip.min.js",
  "vendor/SPINE-LICENSE",
  "demo/demo.json",
  "demo/demo.atlas",
  "demo/demo.png",
];

function assertRequired() {
  const missing = REQUIRED.filter((file) => !existsSync(join(ROOT, file)));
  if (missing.length) {
    console.error("缺少必要文件：\n  " + missing.join("\n  "));
    process.exit(1);
  }
}

function walk(dir) {
  let files = 0;
  let bytes = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      const sub = walk(full);
      files += sub.files;
      bytes += sub.bytes;
    } else {
      files++;
      bytes += statSync(full).size;
    }
  }
  return { files, bytes };
}

assertRequired();
rmSync(DIST, { recursive: true, force: true });
mkdirSync(DIST, { recursive: true });

for (const entry of ENTRIES) {
  const from = join(ROOT, entry);
  if (!existsSync(from)) continue;
  cpSync(from, join(DIST, entry), { recursive: true });
}

const { files, bytes } = walk(DIST);
const mb = (bytes / 1024 / 1024).toFixed(2);
console.log(`Packed ${files} files (${mb} MB) -> ${relative(ROOT, DIST)}`);
console.log("");
console.log("Preview:");
console.log("  cd dist && node serve.mjs");
console.log("  open http://127.0.0.1:8080");
console.log("");
console.log("Zip (PowerShell):");
console.log(
  "  Compress-Archive -Path dist\\* -DestinationPath spine-preview.zip -Force",
);
console.log("");
