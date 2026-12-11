#!/usr/bin/env node
// Sessiz güncelleme yayınlar (Expo hesabı gerekmez):
//   node scripts/publish-ota.mjs "Kısa açıklama"
// 1) JS bundle ve varlıklar dışa aktarılır (expo export, Android)
// 2) GitHub'da "ota-android-<sürüm>" ön sürümüne yüklenir (yalnızca yeni dosyalar)
// 3) manifest.json güncellenir; okumatakipp.site/api/updates/manifest bunu uygulamaya verir
// Yalnızca aynı uygulama sürümündeki (app.json "version") telefonlara gider: native değişiklik varsa yeni APK gerekir.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const REPO = "mtulhuk-create/okuma-takip";
const message = process.argv[2] ?? "";
const app = JSON.parse(readFileSync("app.json", "utf8")).expo;
const runtime = app.version;
const tag = `ota-android-${runtime}`;

const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { encoding: "utf8", maxBuffer: 64 << 20, ...opts });
const gh = (args, opts) => JSON.parse(run("gh", ["api", ...args], opts) || "null");

const out = mkdtempSync(join(tmpdir(), "ota-"));
console.log(`Dışa aktarılıyor (${runtime})…`);
run("npx", ["expo", "export", "--platform", "android", "--output-dir", out], { stdio: ["ignore", "inherit", "inherit"], env: { ...process.env, NODE_ENV: "production" } });
const meta = JSON.parse(readFileSync(join(out, "metadata.json"), "utf8")).fileMetadata.android;
const expoClient = JSON.parse(run("npx", ["expo", "config", "--json", "--type", "public"]));

const TYPES = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", svg: "image/svg+xml", ttf: "font/ttf", otf: "font/otf", json: "application/json", mp3: "audio/mpeg", wav: "audio/wav" };
const b64url = (buf) => buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

// Ön sürüm (en son sürüm sayılmaz: uygulama içi APK güncelleyicisi onu görmez)
let release;
try {
  release = gh([`repos/${REPO}/releases/tags/${tag}`]);
} catch {
  release = gh([`repos/${REPO}/releases`, "-f", `tag_name=${tag}`, "-f", "target_commitish=main", "-f", `name=Sessiz güncelleme · ${runtime}`, "-F", "prerelease=true", "-f", `body=${runtime} sürümündeki telefonlara giden sessiz güncellemeler (otomatik).`]);
}
const existing = new Map(gh([`repos/${REPO}/releases/${release.id}/assets?per_page=100`, "--paginate"]).map((a) => [a.name, a]));

function upload(file, name, type) {
  if (existing.has(name)) return;
  run("gh", ["api", "--method", "POST", "-H", `Content-Type: ${type}`, `https://uploads.github.com/repos/${REPO}/releases/${release.id}/assets?name=${encodeURIComponent(name)}`, "--input", file]);
  console.log(`  yüklendi: ${name}`);
}

function asset(rel, ext, type) {
  const file = join(out, rel);
  const data = readFileSync(file);
  const sha = createHash("sha256").update(data).digest();
  const name = `${sha.toString("hex").slice(0, 40)}.${ext}`;
  upload(file, name, type);
  return {
    hash: b64url(sha),
    key: createHash("md5").update(data).digest("hex"),
    contentType: type,
    fileExtension: `.${ext}`,
    url: `https://github.com/${REPO}/releases/download/${tag}/${name}`,
  };
}

console.log("Dosyalar yükleniyor…");
const launch = asset(meta.bundle, "bundle", "application/javascript");
const assets = meta.assets.map((a) => asset(a.path, a.ext, TYPES[a.ext] ?? "application/octet-stream"));
const idHash = createHash("sha256").update(launch.hash + assets.map((a) => a.hash).join("")).digest("hex");
const id = `${idHash.slice(0, 8)}-${idHash.slice(8, 12)}-4${idHash.slice(13, 16)}-a${idHash.slice(17, 20)}-${idHash.slice(20, 32)}`;
const manifest = { id, createdAt: new Date().toISOString(), runtimeVersion: runtime, launchAsset: launch, assets, metadata: { message }, extra: { expoClient } };

const mf = join(out, "manifest.json");
writeFileSync(mf, JSON.stringify(manifest));
// Eski manifest kaldırılıp yenisi yüklenir
const old = existing.get("manifest.json");
if (old) gh(["--method", "DELETE", `repos/${REPO}/releases/assets/${old.id}`]);
existing.delete("manifest.json");
upload(mf, "manifest.json", "application/json");
console.log(`Yayınlandı: ${id} (${runtime}) ${message}`);
