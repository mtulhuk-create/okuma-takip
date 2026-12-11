#!/usr/bin/env node
// Yeni sürümü GitHub Releases'e koyar; uygulama içi güncelleyici "Yeni sürüm hazır" penceresini buradan gösterir.
//   node scripts/release-apk.mjs notlar.md     (önce scripts/build-apk.sh full)
// Etiket: v<sürüm> (app.json "version"), dosya: apk/okuma-takip-<sürüm>.apk, açıklama: notlar dosyası
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const REPO = "mtulhuk-create/okuma-takip";
const version = JSON.parse(readFileSync("app.json", "utf8")).expo.version;
const apk = `../apk/okuma-takip-${version}.apk`;
const notes = process.argv[2] ? readFileSync(process.argv[2], "utf8") : `Okuma Takip ${version}`;
const gh = (args) => JSON.parse(execFileSync("gh", ["api", ...args], { encoding: "utf8", maxBuffer: 64 << 20 }) || "null");

const release = gh([`repos/${REPO}/releases`, "-f", `tag_name=v${version}`, "-f", "target_commitish=main", "-f", `name=Okuma Takip ${version}`, "-f", `body=${notes}`, "-f", "make_latest=true"]);
execFileSync("gh", ["api", "--method", "POST", "-H", "Content-Type: application/vnd.android.package-archive", `https://uploads.github.com/repos/${REPO}/releases/${release.id}/assets?name=okuma-takip-${version}.apk`, "--input", apk], { stdio: ["ignore", "ignore", "inherit"] });
console.log(`Yayınlandı: ${release.html_url}`);
