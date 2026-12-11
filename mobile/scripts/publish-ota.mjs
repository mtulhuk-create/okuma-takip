#!/usr/bin/env node
// Sessiz güncelleme hazırlar (Expo hesabı gerekmez):
//   node scripts/publish-ota.mjs "Kısa açıklama"
// 1) JS bundle ve varlıklar dışa aktarılır (expo export, Android)
// 2) Sitenin public/ota/android/<sürüm>/ klasörüne kopyalanır, manifest.json yazılır, eski dosyalar silinir
// 3) Commit + site yayını sonrası okumatakipp.site/api/updates/manifest bunu uygulamaya verir
// Yalnızca aynı uygulama sürümündeki (app.json "version") telefonlara gider: native değişiklik varsa yeni APK gerekir.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const SITE = "https://okumatakipp.site";
const message = process.argv[2] ?? "";
const runtime = JSON.parse(readFileSync("app.json", "utf8")).expo.version;
const dest = join("..", "public", "ota", "android", runtime);
const base = `${SITE}/ota/android/${runtime}`;

const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { encoding: "utf8", maxBuffer: 64 << 20, ...opts });
const out = mkdtempSync(join(tmpdir(), "ota-"));
console.log(`Dışa aktarılıyor (${runtime})…`);
run("npx", ["expo", "export", "--platform", "android", "--output-dir", out], { stdio: ["ignore", "inherit", "inherit"], env: { ...process.env, NODE_ENV: "production" } });
const meta = JSON.parse(readFileSync(join(out, "metadata.json"), "utf8")).fileMetadata.android;
const expoClient = JSON.parse(run("npx", ["expo", "config", "--json", "--type", "public"]));

const TYPES = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", svg: "image/svg+xml", ttf: "font/ttf", otf: "font/otf", json: "application/json", mp3: "audio/mpeg", wav: "audio/wav" };
const b64url = (buf) => buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
mkdirSync(dest, { recursive: true });
const keep = new Set(["manifest.json"]);

function asset(rel, ext, type) {
  const data = readFileSync(join(out, rel));
  const sha = createHash("sha256").update(data).digest();
  const name = `${sha.toString("hex").slice(0, 40)}.${ext}`;
  keep.add(name);
  if (!existsSync(join(dest, name))) copyFileSync(join(out, rel), join(dest, name));
  return { hash: b64url(sha), key: createHash("md5").update(data).digest("hex"), contentType: type, fileExtension: `.${ext}`, url: `${base}/${name}` };
}

const launch = asset(meta.bundle, "bundle", "application/javascript");
const assets = meta.assets.map((a) => asset(a.path, a.ext, TYPES[a.ext] ?? "application/octet-stream"));
const h = createHash("sha256").update(launch.hash + assets.map((a) => a.hash).join("")).digest("hex");
const id = `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
writeFileSync(join(dest, "manifest.json"), JSON.stringify({ id, createdAt: new Date().toISOString(), runtimeVersion: runtime, launchAsset: launch, assets, metadata: { message }, extra: { expoClient } }));
// Önceki güncellemeden kalan dosyalar silinir (repo büyümesin)
for (const f of readdirSync(dest)) if (!keep.has(f)) unlinkSync(join(dest, f));
rmSync(out, { recursive: true, force: true });
console.log(`Hazır: public/ota/android/${runtime} · ${id} · ${assets.length + 1} dosya. Commit + site yayını sonrası telefonlara gider.`);
