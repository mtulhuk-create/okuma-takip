// Play Store'suz güncelleme:
// 1) Küçük güncelleme (expo-updates, dosyalar sitenin public/ota klasöründe): ekran/mantık değişiklikleri arka planda iner,
//    "Yükle"ye basınca uygulama yeni hâliyle yeniden açılır.
// 2) Yeni sürüm (GitHub Releases): native değişiklikler için APK; uygulama içinde "Güncelle" ile indirilip kurulur.
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Application from "expo-application";
import * as Updates from "expo-updates";
import { Platform } from "react-native";
import { appUpdaterAvailable } from "../../modules/day-card-notification";

const REPO = "mtulhuk-create/okuma-takip";
const SNOOZE_KEY = "update-snooze";

export type AppRelease = { version: string; url: string; notes: string; size: number };

/** "3.1.10" > "3.1.9" */
export function isNewer(a: string, b: string) {
  const pa = a.split(".").map((x) => parseInt(x, 10) || 0);
  const pb = b.split(".").map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) > (pb[i] ?? 0);
  }
  return false;
}

export const currentVersion = () => Application.nativeApplicationVersion ?? "0.0.0";

/** GitHub'daki en son sürüm (yalnızca APK'sı olan, ön sürüm olmayan) */
export async function latestRelease(): Promise<AppRelease | null> {
  if (Platform.OS !== "android" || !appUpdaterAvailable) return null;
  const res = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { accept: "application/vnd.github+json" } });
  if (!res.ok) return null;
  const r = (await res.json()) as { tag_name: string; body?: string; assets: { name: string; browser_download_url: string; size: number }[] };
  const apk = r.assets.find((a) => a.name.endsWith(".apk"));
  const version = r.tag_name.replace(/^v/, "");
  if (!apk || !/^\d+(\.\d+)*$/.test(version)) return null;
  return { version, url: apk.browser_download_url, notes: (r.body ?? "").trim(), size: apk.size };
}

/** Yeni sürüm varsa döner; "Sonra" denen sürüm 1 gün tekrar sorulmaz (elle denetimde sorulur) */
export async function checkAppUpdate(manual = false): Promise<AppRelease | null> {
  const r = await latestRelease();
  if (!r || !isNewer(r.version, currentVersion())) return null;
  if (!manual) {
    const raw = await AsyncStorage.getItem(SNOOZE_KEY).catch(() => null);
    const s = raw ? (JSON.parse(raw) as { version: string; until: number }) : null;
    if (s && s.version === r.version && s.until > Date.now()) return null;
  }
  return r;
}

export async function snoozeAppUpdate(version: string) {
  await AsyncStorage.setItem(SNOOZE_KEY, JSON.stringify({ version, until: Date.now() + 24 * 3_600_000 })).catch(() => {});
}

let otaReady: { message: string } | null = null;

/**
 * Küçük güncelleme (ekran/mantık): varsa arka planda indirir ama uygulamaz; "Yükle" penceresi gösterilir.
 * Kullanıcı "Sonra" derse bir sonraki açılışta kendiliğinden geçer.
 */
export async function fetchQuickUpdate(): Promise<{ message: string } | null> {
  if (!Updates.isEnabled || __DEV__) return null;
  if (otaReady) return otaReady;
  const r = await Updates.checkForUpdateAsync();
  if (!r.isAvailable) return null;
  const f = await Updates.fetchUpdateAsync();
  if (!f.isNew) return null;
  const meta = (f.manifest as { metadata?: { message?: string } } | undefined)?.metadata;
  otaReady = { message: meta?.message ?? "" };
  return otaReady;
}

/** "Yükle": uygulama yeni hâliyle yeniden açılır */
export async function applyQuickUpdate() {
  otaReady = null;
  await Updates.reloadAsync();
}
