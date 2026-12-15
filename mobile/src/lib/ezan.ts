// Ezan vakitleri (Diyanet): seçilen ilçenin vakitleri, sıradaki vakit ve isteğe bağlı ezan bildirimi.
// Vakitler sunucudan (önbellekli) gelir; uygulamanın kalıcı önbelleği sayesinde internetsiz açılışta da görünür.
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Notifications from "expo-notifications";
import { Platform } from "react-native";
import { setEzanNativeCard, setEzanNativeData } from "../../modules/day-card-notification";

export type Place = { id: string; name: string };
export type PrayerKey =
  | "imsak"
  | "gunes"
  | "ogle"
  | "ikindi"
  | "aksam"
  | "yatsi";
export type PrayerDay = { date: string; hijri: string; tz: number } & Record<
  PrayerKey,
  string
>;
/** Seçilen yer: ülke, il, ilçe */
export type EzanLocation = { country: Place; city: Place; district: Place };

export const PRAYERS: { key: PrayerKey; label: string }[] = [
  { key: "imsak", label: "İmsak" },
  { key: "gunes", label: "Güneş" },
  { key: "ogle", label: "Öğle" },
  { key: "ikindi", label: "İkindi" },
  { key: "aksam", label: "Akşam" },
  { key: "yatsi", label: "Yatsı" },
];
/** Ezan okunan vakitler (Güneş'te ezan yok) */
const EZAN_KEYS: PrayerKey[] = ["imsak", "ogle", "ikindi", "aksam", "yatsi"];
const EZAN_NAME: Record<PrayerKey, string> = {
  imsak: "Sabah",
  gunes: "Güneş",
  ogle: "Öğle",
  ikindi: "İkindi",
  aksam: "Akşam",
  yatsi: "Yatsı",
};

export const TURKIYE: Place = { id: "2", name: "Türkiye" };
export const timesPath = (districtId: string) =>
  `/api/ezan/vakitler?id=${districtId}`;

/** Vaktin gerçek anı (ms): yerin saat farkıyla; telefonun saat dilimi farklı olsa da doğru */
export function timeOf(day: PrayerDay, key: PrayerKey) {
  const [y, m, d] = day.date.split("-").map(Number);
  const [h, mi] = day[key].split(":").map(Number);
  return Date.UTC(y, m - 1, d, h, mi) - day.tz * 3_600_000;
}

/** Yerin bugünkü tarihi (YYYY-MM-DD) */
export function localDate(now: number, tz: number) {
  return new Date(now + tz * 3_600_000).toISOString().slice(0, 10);
}

/** Şu anki ve sıradaki vakit */
export function currentAndNext(days: PrayerDay[], now: number) {
  const all = days.flatMap((day) =>
    PRAYERS.map((p) => ({
      day,
      key: p.key,
      label: p.label,
      t: timeOf(day, p.key),
    })),
  );
  const i = all.findIndex((x) => x.t > now);
  return { current: i > 0 ? all[i - 1] : null, next: i >= 0 ? all[i] : null };
}

// ---------- Yer seçimi ----------
const LOC_KEY = "ezan-location";

export async function getEzanLocation(): Promise<EzanLocation | null> {
  try {
    const raw = await AsyncStorage.getItem(LOC_KEY);
    return raw ? (JSON.parse(raw) as EzanLocation) : null;
  } catch {
    return null;
  }
}

export async function setEzanLocation(loc: EzanLocation) {
  await AsyncStorage.setItem(LOC_KEY, JSON.stringify(loc)).catch(() => {});
}

// ---------- Ezan bildirimi (varsayılan kapalı) ----------
const NOTIFY_KEY = "ezan-notify";
const PLAN_KEY = "ezan-plan";
/** Kaç günlük ezan bildirimi önceden kurulur (uygulama her açıldığında yenilenir) */
const PLAN_DAYS = 7;
export const EZAN_PREFIX = "ezan-";

export async function getEzanNotify() {
  return (await AsyncStorage.getItem(NOTIFY_KEY).catch(() => null)) === "1";
}

export async function setEzanNotify(on: boolean) {
  await AsyncStorage.setItem(NOTIFY_KEY, on ? "1" : "0").catch(() => {});
}

async function ensureChannel() {
  if (Platform.OS !== "android") return;
  await Notifications.setNotificationChannelAsync("ezan", {
    name: "Ezan vakitleri",
    description: "Seçtiğin yerde ezan vakti girince bildirim",
    // eslint-disable-next-line import/namespace -- enum `export *` ile geliyor, eklenti göremiyor
    importance: Notifications.AndroidImportance.HIGH,
    // eslint-disable-next-line import/namespace -- enum `export *` ile geliyor, eklenti göremiyor
    lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
    sound: "default",
  });
}

/**
 * Ezan bildirimlerini önümüzdeki günler için kurar (kapalıysa hepsini kaldırır).
 * Plan değişmediyse cihaza dokunulmaz (eski telefonlarda gereksiz alarm kurulmasın).
 */
export async function syncEzanNotifications(
  days: PrayerDay[] | null,
  place: string | null,
) {
  const on = await getEzanNotify();
  const now = Date.now();
  const items =
    on && days && place
      ? days
          .slice(0, PLAN_DAYS + 1)
          .flatMap((day) =>
            EZAN_KEYS.map((key) => ({
              id: `${EZAN_PREFIX}${day.date}-${key}`,
              t: timeOf(day, key),
              day,
              key,
            })),
          )
          .filter((x) => x.t > now)
          .slice(0, PLAN_DAYS * EZAN_KEYS.length)
      : [];
  const planKey = JSON.stringify([place, items.map((x) => [x.id, x.t])]);
  if ((await AsyncStorage.getItem(PLAN_KEY).catch(() => null)) === planKey)
    return;
  // Eski ezan bildirimleri kaldırılır, yenileri kurulur
  const scheduled =
    await Notifications.getAllScheduledNotificationsAsync().catch(() => []);
  for (const n of scheduled)
    if (n.identifier.startsWith(EZAN_PREFIX))
      await Notifications.cancelScheduledNotificationAsync(n.identifier).catch(
        () => {},
      );
  if (items.length) await ensureChannel();
  for (const x of items) {
    await Notifications.scheduleNotificationAsync({
      identifier: x.id,
      content: {
        title: `🕌 ${EZAN_NAME[x.key]} ezanı · ${place}`,
        body: `${EZAN_NAME[x.key]} vakti girdi (${x.day[x.key]})`,
        data: { kind: "ezan" },
      },
      trigger: {
        type: Notifications.SchedulableTriggerInputTypes.DATE,
        date: x.t,
        ...(Platform.OS === "android" ? { channelId: "ezan" } : {}),
      },
    }).catch(() => {});
  }
  await AsyncStorage.setItem(PLAN_KEY, planKey).catch(() => {});
}

// ---------- Veri ----------
// Diyanet vakitleri ezanvakti.emushaf.net'ten doğrudan telefondan alınır (kaynak bulut sunucularını engelliyor);
// olmazsa sunucumuzdaki aynı uç nokta denenir. Sorgu anahtarları sunucu yollarıyla aynı kalır.
const SOURCE = "https://ezanvakti.emushaf.net";
type Raw = Record<string, string>;

/** "ADANA" → "Adana" */
const title = (s: string) =>
  s
    .toLocaleLowerCase("tr-TR")
    .split(/(\s+|-)/)
    .map((w) => (w.trim() && w !== "-" ? w.charAt(0).toLocaleUpperCase("tr-TR") + w.slice(1) : w))
    .join("");
const byName = (list: Place[]) => list.sort((a, b) => a.name.localeCompare(b.name, "tr"));

const DIRECT: Record<string, { url: (id: string) => string; map: (rows: Raw[]) => unknown }> = {
  ulkeler: { url: () => "/ulkeler", map: (rows) => byName(rows.map((r) => ({ id: String(r.UlkeID), name: title(r.UlkeAdi) }))) },
  sehirler: { url: (id) => `/sehirler/${id}`, map: (rows) => rows.map((r) => ({ id: String(r.SehirID), name: title(r.SehirAdi) })) },
  ilceler: { url: (id) => `/ilceler/${id}`, map: (rows) => byName(rows.map((r) => ({ id: String(r.IlceID), name: title(r.IlceAdi) }))) },
  vakitler: {
    url: (id) => `/vakitler/${id}`,
    map: (rows) =>
      rows.map((r): PrayerDay => {
        const [d, m, y] = r.MiladiTarihKisa.split(".");
        return { date: `${y}-${m}-${d}`, hijri: r.HicriTarihUzun, tz: Number(r.GreenwichOrtalamaZamani) || 3, imsak: r.Imsak, gunes: r.Gunes, ogle: r.Ogle, ikindi: r.Ikindi, aksam: r.Aksam, yatsi: r.Yatsi };
      }),
  },
};

/** `/api/ezan/...` yolundaki veriyi getirir: önce doğrudan kaynaktan, olmazsa sunucumuzdan */
export async function loadEzan<T>(path: string, server: (path: string) => Promise<T>): Promise<T> {
  const m = path.match(/^\/api\/ezan\/(\w+)(?:\?id=(\d{1,7}))?$/);
  const src = m ? DIRECT[m[1]] : undefined;
  if (m && src && (m[1] === "ulkeler" || m[2])) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 10_000);
    try {
      const res = await fetch(SOURCE + src.url(m[2] ?? ""), { headers: { accept: "application/json" }, signal: ctrl.signal });
      if (res.ok) {
        const rows = (await res.json()) as Raw[];
        if (Array.isArray(rows) && rows.length) return src.map(rows) as T;
      }
    } catch {
      // sunucumuza düş
    } finally {
      clearTimeout(t);
    }
  }
  return server(path);
}

// ---------- Kalıcı kart ve widget (Android) ----------
const CARD_KEY = "ezan-card";
const NATIVE_KEY = "ezan-native";

/** Kart ve widget'ın vakit verisi (aynıysa tekrar gönderilmez) */
export async function syncEzanNative(days: PrayerDay[] | null, place: string | null) {
  if (!days || !place) return;
  const today = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
  const json = JSON.stringify({ place, days: days.filter((d) => d.date >= today) });
  if ((await AsyncStorage.getItem(NATIVE_KEY).catch(() => null)) === json) return;
  setEzanNativeData(json);
  await AsyncStorage.setItem(NATIVE_KEY, json).catch(() => {});
}

export async function getEzanCard() {
  return (await AsyncStorage.getItem(CARD_KEY).catch(() => null)) === "1";
}

export async function setEzanCard(on: boolean) {
  await AsyncStorage.setItem(CARD_KEY, on ? "1" : "0").catch(() => {});
  setEzanNativeCard(on);
}

/** Kaydırılıp kapatılan ezan kartı uygulama açılınca / öne gelince yeniden gösterilir */
export async function reshowEzanCard() {
  if (Platform.OS !== "android") return;
  if (await getEzanCard()) setEzanNativeCard(true);
}

/** "Vakit girdi" bildirimleri panelde birikmesin: bu süreden eskileri kaldırılır */
const EZAN_ALERT_KEEP_MS = 20 * 60_000;
export async function clearOldEzanAlerts() {
  const shown = await Notifications.getPresentedNotificationsAsync().catch(() => []);
  const now = Date.now();
  await Promise.all(
    shown
      .filter((n) => n.request.identifier.startsWith(EZAN_PREFIX) && now - n.date > EZAN_ALERT_KEEP_MS)
      .map((n) => Notifications.dismissNotificationAsync(n.request.identifier).catch(() => {})),
  );
}
