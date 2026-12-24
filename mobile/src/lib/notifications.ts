// Okuma günü hatırlatmaları cihazda planlanır; böylece internet ya da push servisi olmadan da tam zamanında gelir.
// Telefona yalnızca üç tür bildirim gelir: sabit gün/kaza kartı, okuma hatırlatmaları ve grup mesajları.
import { DAY_NAMES, formatWeekRange } from "./format";
import * as Notifications from "expo-notifications";
import { EZAN_PREFIX } from "./ezan";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";
import { API_URL } from "./config";
import { enqueue } from "./offline";
import { LITE } from "./variant";
import * as Application from "expo-application";
import { formatAmount, toPages, type DayCard } from "./types";
import { dayCardNotificationAvailable, hideDayCardNotification, scheduleDayCardNotificationsJson, setDayCardNotify, showDayCardNotification, type DayCardPayload } from "../../modules/day-card-notification";

export const REPORT_CATEGORY = "REPORT";
/** Son çağrı: süre bitmeden 10 dakika önce tek hatırlatma (eskiden her dakika geliyordu, kalabalık yapıyordu) */
const LAST_CALL_MINUTES = 10;
/** Kaç okuma günü ileriye planlanır (uygulama uzun süre açılmasa da bildirimler gelsin) */
export const PLAN_DAYS = LITE ? 4 : 7;
export const SCHEDULE_PATH = `/api/me/schedule?days=${PLAN_DAYS}`;

type Schedule = {
  groups: {
    groupId: string;
    name: string;
    dailyPages: number;
    /** Okuma hesabı: saat hesabında dailyPages / minPages dakika (eski sunucuda yok) */
    unit?: "PAGES" | "MINUTES";
    minPages?: number;
    books?: string[];
    reminderHours: number;
    eligibleFrom: string;
    periods: { dayKey: string; start: string; deadline: string; reported: boolean; token: string }[];
    /** Haftalık grup (eski sunucuda yok): her gün günlük hedef hatırlatması, metni sunucu hazırlar */
    weekly?: { weekDay: number; deadline: string; daily: number; pagesSoFar: number; reminders: { id: string; at: string; title: string; body: string }[] };
  }[];
};

export type ReportData = { token: string; groupId: string; dayKey: string; sticky?: boolean };

Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
});

function hhmm(d: Date) {
  return d.toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Istanbul" });
}

export async function setupNotifications() {
  if (Platform.OS === "android") {
    await Notifications.setNotificationChannelAsync("reminders", {
      name: "Okuma hatırlatmaları",
      // eslint-disable-next-line import/namespace -- enum `export *` ile geliyor, eklenti göremiyor
      importance: Notifications.AndroidImportance.HIGH,
      vibrationPattern: [0, 250, 150, 250],
    });
    // Kilit ekranında duran sabit "bugünün okuması" bildirimi
    await Notifications.setNotificationChannelAsync("today", {
      name: "Bugünün okuması (kilit ekranı)",
      description: "Okuma günü boyunca kilit ekranında duran gün kartı ve butonları",
      // eslint-disable-next-line import/namespace -- enum `export *` ile geliyor, eklenti göremiyor
      importance: Notifications.AndroidImportance.HIGH,
      // eslint-disable-next-line import/namespace -- enum `export *` ile geliyor, eklenti göremiyor
      lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
      vibrationPattern: [0, 250, 150, 250],
      showBadge: true,
    });
    await Notifications.setNotificationChannelAsync("messages", {
      name: "Grup mesajları",
      description: "Okuyucuların grup sohbetine yazdığı mesajlar, fotoğraflar ve anketler",
      // eslint-disable-next-line import/namespace -- enum `export *` ile geliyor, eklenti göremiyor
      importance: Notifications.AndroidImportance.HIGH,
      vibrationPattern: [0, 150],
    });
    // Eski sürümlerdeki dakika dakika geri sayım kanalı kaldırıldı
    await Notifications.deleteNotificationChannelAsync("countdown").catch(() => {});
  }
  // Android en fazla 3 buton gösterir: gün kartındaki temel seçenekler
  await Notifications.setNotificationCategoryAsync(REPORT_CATEGORY, [
    { identifier: "all", buttonTitle: "✅ Okudum", options: { opensAppToForeground: false } },
    { identifier: "min", buttonTitle: "☑️ Alt sınır", options: { opensAppToForeground: false } },
    { identifier: "none", buttonTitle: "❌ Okumadım", options: { opensAppToForeground: false, isDestructive: true } },
  ]);
  const perm = await Notifications.getPermissionsAsync();
  if (!perm.granted) await Notifications.requestPermissionsAsync();
}

export async function exactAlarmsAllowed() {
  if (Platform.OS !== "android") return true;
  return (await Notifications.getExactAlarmPermissionsAsync()).granted;
}

export async function requestExactAlarms() {
  if (Platform.OS === "android") await Notifications.requestExactAlarmPermissionsAsync();
}

const MONTHS = ["Ocak", "Şubat", "Mart", "Nisan", "Mayıs", "Haziran", "Temmuz", "Ağustos", "Eylül", "Ekim", "Kasım", "Aralık"];
const dayText = (dayKey: string) => `${Number(dayKey.slice(8))} ${MONTHS[Number(dayKey.slice(5, 7)) - 1]}`;

/** Gün kartının bildirime sığan hali */
function dayCardContent(g: Schedule["groups"][number], deadline: Date, dayKey: string) {
  const books = g.books && g.books.length > 1 ? ` · ${g.books.length} eser` : g.books?.[0] && g.books[0] !== "Günlük okuma" ? ` · ${g.books[0]}` : "";
  return {
    title: g.weekly ? `📖 ${g.name} · haftalık · ${dayText(dayKey)} hesap` : `📖 ${g.name} · ${dayText(dayKey)}`,
    body: `${g.weekly ? "Haftalık hedef" : "Hedef"} ${formatAmount(g.dailyPages, g.unit)}${g.minPages != null ? ` (alt sınır ${formatAmount(g.minPages, g.unit)})` : ""}${books}\nSon bildirim ${hhmm(deadline)} · butonlarla hemen bildir`,
  };
}

const STICKY_KEY = "sticky-today";
/** Kilit ekranında sabit bildirim tercihi (isteğe bağlı, varsayılan kapalı) */
export async function getStickyPref() {
  if (LITE) return false; // Lite: kilit ekranı sabit kartı yok
  return (await SecureStore.getItemAsync(STICKY_KEY).catch(() => null)) === "1";
}
export async function setStickyPref(on: boolean) {
  await SecureStore.setItemAsync(STICKY_KEY, on ? "1" : "0").catch(() => {});
}

// Kilit ekranı kartının içeriği için uygulamadaki gün kartları (me verisinden)
let dayCards: Record<string, { name: string; card: DayCard }> = {};
let lastSchedule: Schedule | null = null;
let lastNativePlan = "";

/** Gün kartları değişince (okuma bildirildi, kefaret vb.) kilit ekranı kartı da güncellensin */
export function setDayCards(groups: { group: { id: string; name: string }; card: DayCard }[]) {
  dayCards = Object.fromEntries(groups.map((g) => [g.group.id, { name: g.group.name, card: g.card }]));
  if (lastSchedule) showTodaySticky(lastSchedule).catch(() => {});
}

/** 3.2.0 öncesi native kart: kapalı kart yalnızca ilk eseri gösterir ve bab bilmez (3.1.9 için küçük güncellemeyle düzeltme) */
const OLD_NATIVE = (() => {
  const [a = 0, b = 0, c = 0] = (Application.nativeApplicationVersion ?? "0").split(".").map((x) => Number(x) || 0);
  return a * 10000 + b * 100 + c < 30200;
})();

type PayloadBook = DayCardPayload["books"][number];
/**
 * Eski native kart için: bab eseri sayfaya çevrilir (adında bab yazar), birden çok eserde en üste
 * "Tüm eserler" satırı eklenir. Kapalı kart bu satırı gösterir; butonları (eser kimliği boş) tüm eserleri işaretler.
 */
function legacyBooks(books: PayloadBook[]): PayloadBook[] {
  const conv = books.map((b) =>
    b.bab
      ? {
          id: b.id,
          title: `${b.title} (${b.target} bab)`,
          target: toPages(b.target, true),
          min: toPages(b.min, true),
          pages: b.pages == null ? null : toPages(b.pages, true),
          ...(b.kefPages != null ? { kefPages: toPages(b.kefPages, true) } : {}),
        }
      : b,
  );
  if (conv.length < 2) return conv;
  const sum = (f: (b: PayloadBook) => number) => conv.reduce((n, b) => n + f(b), 0);
  // Kimlik "*": sunucu bu satırdaki seçimi tüm eserlere uygular (boş kimlik kartı eser listesiyle değiştirtirdi)
  const all: PayloadBook = {
    id: "*",
    title: `Tüm eserler · ${conv.length} eser`,
    target: sum((b) => b.target),
    min: sum((b) => b.min),
    pages: conv.every((b) => b.pages != null) ? sum((b) => b.pages ?? 0) : null,
    ...(conv.some((b) => b.kefPages != null) ? { kefPages: sum((b) => b.kefPages ?? b.target) } : {}),
  };
  return [all, ...conv];
}

/** Haftalık sabit kart verisi; gelecek haftalar için boş (okuma yok, gün sınırları kaydırılmış) */
function stickyWeekOf(card: DayCard | undefined, dayKey: string) {
  const w = card?.weekly?.sticky;
  if (!card || !w) return undefined;
  const shift = Date.parse(dayKey) - Date.parse(card.dayKey);
  if (!shift) return w;
  const pages = (b: { bab?: boolean }, n: number) => toPages(n, b.bab);
  const list = w.books;
  const sum = (f: (b: (typeof list)[number]) => number) => list.reduce((s, b) => s + pages(b, f(b)), 0);
  return {
    ...w,
    range: formatWeekRange(dayKey),
    bars: w.bars.map(() => "......."),
    ends: w.ends.map((e) => e + shift),
    pages: 0,
    restAll: sum((b) => b.g),
    restMin: sum((b) => b.m),
    erase: 0,
    today: null,
    todayIdx: 0,
    kefOn: false,
    books: w.books.map((b) => ({ ...b, p: 0 })),
  };
}

/**
 * Uygulamadaki gün kartının özü: başlık, kalan süre, ilerleme, kefaret ve eser butonları + çentikler.
 * Gelecek günler için (gün başı alarmı) eserler bugünkü karttan, okuma bilgisi boş olarak alınır.
 */
function dayCardPayload(g: Schedule["groups"][number], p: Schedule["groups"][number]["periods"][number]): DayCardPayload {
  const entry = dayCards[g.groupId];
  const today = entry?.card.dayKey === p.dayKey;
  const card = today ? entry.card : null;
  const base = entry?.card.me ?? null;
  const me = card?.me ?? null;
  const target = base?.target ?? g.dailyPages;
  const min = base?.min ?? g.minPages ?? 0;
  // Haftalık grupta hesap gününden önce kart bugünün okumasıdır: günlük hedef / alt sınır ve bugünkü işaret;
  // hesap günü haftanın tamamı (butonlar haftayı tamamlar)
  const week = today ? (card?.weekly ?? null) : null;
  const dayMode = !!week && week.daysLeft > 0;
  // Gelecek günde kefaret yalnızca plan bitmeyecekse sürer (haftalık gün görünümünde kefaret haftalık karttan)
  const plan = dayMode ? null : today ? (me?.plan ?? null) : base?.plan && base.plan.doneDays + (base.kefaret ? 1 : 0) < base.plan.days ? base.plan : null;
  const total = card ? card.read.length + card.min.length + card.none.length + card.pending.length : 0;
  // Üstteki bölümlü çubuk: kefaret, okudu, alt sınır, okumadı, bekleyen (gelecek günde herkes bekliyor)
  const kefCount = card ? card.read.filter((x) => x.kefaret).length : 0;
  const all = entry ? entry.card.read.length + entry.card.min.length + entry.card.none.length + entry.card.pending.length : 0;
  const seg = card
    ? { kef: kefCount, read: card.read.length - kefCount, min: card.min.length, none: card.none.length, pending: card.pending.length }
    : { kef: 0, read: 0, min: 0, none: 0, pending: all };
  // Eser kimliği bilinmiyorsa (uygulama verisi yok) boş kimlik: butonlar tüm eserler için gönderilir
  const list = base?.books?.length
    ? dayMode
      ? base.books.map((b) => ({ ...b, target: Math.round(b.target / 7), min: Math.round(b.min / 7), pages: week!.todayBooks?.[b.id] ?? null }))
      : base.books.map((b) => ({ ...b, pages: today ? b.pages : null }))
    : [{ id: "", title: g.books?.length === 1 ? g.books[0] : "Günlük okuma", target, min, pages: null }];
  // Okuma hesabı: saat hesabında hedef ve sayfalar dakikadır
  const unit = base?.unit ?? g.unit ?? "PAGES";
  // Kefaret okumasında her esere düşen sayfa
  const sum = list.reduce((n, b) => n + b.target, 0) || 1;
  let left = plan?.dailyExtra ?? 0;
  const books = list.map((b, i) => {
    // Saat hesabında paylar 15 dakikanın katı (sunucudaki dağıtımla aynı)
    const step = unit === "MINUTES" ? 15 : 1;
    // Sunucunun dağıtımı (her esere en az 5 sayfa) varsa o; yoksa eski hesap
    const share = !plan ? 0 : plan.shares && b.id ? (plan.shares[b.id] ?? 0) : i === list.length - 1 ? left : Math.min(left, Math.floor((plan.dailyExtra * b.target) / sum / step) * step);
    left -= share;
    return { id: b.id, title: b.title, target: b.target, min: b.min, pages: b.pages, ...(b.bab ? { bab: true } : {}), ...(plan ? { kefPages: b.target + share } : {}) };
  });
  return {
    id: g.groupId,
    dayKey: p.dayKey,
    token: p.token,
    apiUrl: API_URL,
    title: entry?.name ?? g.name,
    subtitle: dayMode
      ? `Bugün · ${DAY_NAMES[week!.weekDay]} hesabına ${week!.daysLeft} gün`
      : week
        ? `Haftalık hesap bugün · son ${hhmm(new Date(p.deadline))}`
        : g.weekly
          ? `Haftalık · ${dayText(p.dayKey)} ${hhmm(new Date(p.deadline))} hesap`
          : `${dayText(p.dayKey)} · son bildirim ${hhmm(new Date(p.deadline))}`,
    deadline: new Date(p.deadline).getTime(),
    done: card ? card.read.length + card.min.length : 0,
    total,
    kefCount,
    seg,
    // Widget'taki isimler (durum sırasıyla: kefaret, okudu, alt sınır, okumadı, bekleniyor)
    people: card
      ? [
          ...card.read.filter((x) => x.kefaret).map((x) => ({ n: x.name, s: "kef" })),
          ...card.read.filter((x) => !x.kefaret).map((x) => ({ n: x.name, s: "read" })),
          ...card.min.map((x) => ({ n: x.name, s: "min" })),
          ...card.none.map((x) => ({ n: x.name, s: "none" })),
          ...card.pending.map((x) => ({ n: x.name, s: "pending" })),
        ]
      : [],
    books: OLD_NATIVE ? legacyBooks(books) : books,
    plan: !!plan,
    kefaretOn: !!me?.kefaret,
    unit,
    // Gün görünümünde ceza yazılmaz (ceza haftanın sonunda)
    fineMin: dayMode ? 0 : (base?.fine?.min ?? 0),
    fineNone: dayMode ? 0 : (base?.fine?.none ?? 0),
    week: g.weekly ? stickyWeekOf(entry?.card, p.dayKey) : undefined,
    kefaretLine: plan ? `Kefaret ${plan.doneDays}${today && me?.kefaret ? "+1" : !today && base?.kefaret ? "+1" : ""}/${plan.days} gün · ${plan.earned}/${plan.discountTotal} TL silindi` : null,
  };
}

/**
 * Kilit ekranında duran gün kartı. Android'de (tam sürüm) uygulamadaki gün kartının tasarımıyla özel bildirim;
 * okuma bildirilse de gün boyunca durur ve seçili butonu gösterir; gün kapanınca kalkar.
 * Özel bildirim yoksa (eski sürüm) basit sabit bildirim kullanılır.
 */
export async function showTodaySticky(data: Schedule) {
  lastSchedule = data;
  const on = await getStickyPref();
  const now = Date.now();
  const presented = await Notifications.getPresentedNotificationsAsync().catch(() => []);
  if (dayCardNotificationAvailable) {
    // Ayar kapalıyken de kart verisi gider (ana ekran / kilit ekranı widget'ı); yalnızca bildirim gösterilmez
    setDayCardNotify(on);
    for (const g of data.groups) {
      const p = g.periods.find((x) => new Date(x.start).getTime() <= now && new Date(x.deadline).getTime() > now);
      // Aynı günün basit sabit bildirimi (gün başı) varsa kaldır: tek kart kalsın
      for (const n of presented) {
        const d = n.request.content.data as Partial<ReportData> | undefined;
        if (d?.groupId === g.groupId && (d.sticky || n.request.identifier === `today-${g.groupId}`)) await Notifications.dismissNotificationAsync(n.request.identifier).catch(() => {});
      }
      if (p) showDayCardNotification(dayCardPayload(g, p));
      else hideDayCardNotification(g.groupId);
    }
    // Sonraki günlerin kartları gün başında sistem alarmıyla, uygulama açılmadan gösterilir
    const next = data.groups.flatMap((g) => g.periods.filter((x) => new Date(x.start).getTime() > now).map((x) => ({ ...dayCardPayload(g, x), start: new Date(x.start).getTime() })));
    // Plan değişmediyse alarmlara dokunulmaz (eski cihazlarda gereksiz sistem çağrısı olmasın)
    const json = JSON.stringify(next);
    if (json !== lastNativePlan) {
      lastNativePlan = json;
      scheduleDayCardNotificationsJson(json);
    }
    return;
  }
  for (const g of data.groups) {
    const id = `today-${g.groupId}`;
    const p = g.periods.find((x) => new Date(x.start).getTime() <= now && new Date(x.deadline).getTime() > now);
    const show = on && p && !p.reported;
    const mine = presented.filter((n) => (n.request.content.data as Partial<ReportData> | undefined)?.groupId === g.groupId);
    if (!show) {
      // Bildirildi ya da gün kapandı: o grubun sabit kartını kaldır
      for (const n of mine) if ((n.request.content.data as Partial<ReportData>)?.sticky || n.request.identifier === id) await Notifications.dismissNotificationAsync(n.request.identifier).catch(() => {});
      continue;
    }
    // Bugün için (gün başı bildirimi dahil) zaten bir kart görünüyorsa tekrar çaldırma
    if (mine.some((n) => (n.request.content.data as Partial<ReportData>)?.dayKey === p.dayKey && (n.request.content.data as Partial<ReportData>)?.sticky)) continue;
    const payload: ReportData = { token: p.token, groupId: g.groupId, dayKey: p.dayKey, sticky: true };
    await Notifications.scheduleNotificationAsync({
      identifier: id,
      content: { ...dayCardContent(g, new Date(p.deadline), p.dayKey), categoryIdentifier: REPORT_CATEGORY, data: payload, sticky: true, autoDismiss: false },
      trigger: Platform.OS === "android" ? { channelId: "today" } : null,
    });
  }
}

/** Profildeki "Deneme bildirimi": açık okuma günü varsa gün kartı bildirimi, yoksa basit bir deneme */
export async function sendTestNotification(fetchSchedule: () => Promise<Schedule>) {
  const data = await fetchSchedule().catch(() => null);
  const now = Date.now();
  for (const g of data?.groups ?? []) {
    const p = g.periods.find((x) => new Date(x.start).getTime() <= now && new Date(x.deadline).getTime() > now);
    if (!p) continue;
    const payload: ReportData = { token: p.token, groupId: g.groupId, dayKey: p.dayKey };
    await Notifications.scheduleNotificationAsync({
      content: { ...dayCardContent(g, new Date(p.deadline), p.dayKey), categoryIdentifier: REPORT_CATEGORY, data: payload },
      trigger: Platform.OS === "android" ? { channelId: "today" } : null,
    });
    return true;
  }
  await Notifications.scheduleNotificationAsync({
    content: { title: "🔔 Okuma Takip", body: "Bildirimler çalışıyor. Okuma günü başlayınca gün kartı burada butonlarıyla görünecek." },
    trigger: Platform.OS === "android" ? { channelId: "reminders" } : null,
  });
  return false;
}

type Planned = { identifier: string; key: string; request: Notifications.NotificationRequestInput };

// "İşaretleme yapmadın" saatlik hatırlatması: son bildirim saatinden N saat önce başlar, her saat tekrarlar
// (okuma bildirilince kalanlar iptal edilir). Varsayılan açık, 5 saat; kişi 1–12 saat arası seçer ya da kapatır.
const NAG_KEY = "nag-hours";
export const NAG_DEFAULT = 5;
export const NAG_MAX = 12;
/** 0 = kapalı */
export async function getNagHours() {
  const raw = await AsyncStorage.getItem(NAG_KEY).catch(() => null);
  if (raw == null) return NAG_DEFAULT;
  const n = Number(raw);
  return Number.isFinite(n) ? Math.min(NAG_MAX, Math.max(0, Math.round(n))) : NAG_DEFAULT;
}
export async function setNagHours(n: number) {
  await AsyncStorage.setItem(NAG_KEY, String(Math.min(NAG_MAX, Math.max(0, Math.round(n))))).catch(() => {});
}
const PLAN_KEY = "notif-plan-v2";
/** Son çağrı yalnızca en yakın iki okuma günü için planlanır (cihazda gereksiz alarm birikmesin) */
const COUNTDOWN_PERIODS = LITE ? 1 : 2;

/** Planlanması gereken bildirimler (her biri sabit kimlikli; aynı plan tekrar kurulmaz) */
function buildPlan(data: Schedule, sticky: boolean, now: number, nagHours = 0): Planned[] {
  const out: Planned[] = [];
  // Kilit ekranı kartı (yerel) açıksa: gün başı kartını sistem alarmı gösterir; hatırlatmalardaki butonlar
  // uygulama kapalıyken JS başlamadan çalışmadığından kaldırılır, okuma karttaki butonlarla bildirilir
  const native = dayCardNotificationAvailable && sticky;
  const category = native ? {} : { categoryIdentifier: REPORT_CATEGORY };
  // Not: "alarmClock" teslimi kullanılmaz. Android 10 ve öncesinde her bildirim çalar saat alarmı olarak
  // kurulup durum çubuğu/kilit ekranındaki "sonraki alarm"ı sürekli değiştiriyor, eski Samsung'larda
  // (One UI 2) sistem arayüzünü kilitliyordu. Varsayılan tam zamanlı alarm yeterli.
  const at = (t: number, channelId: string) => ({ type: Notifications.SchedulableTriggerInputTypes.DATE, date: t, channelId }) as const;
  const add = (identifier: string, t: number, content: Notifications.NotificationContentInput, channelId: string) =>
    out.push({ identifier, key: `${t}|${channelId}|${content.title}|${content.body}|${content.sticky ? 1 : 0}|${content.categoryIdentifier ?? ""}`, request: { identifier, content, trigger: at(t, channelId) } });
  for (const g of data.groups) {
    // Haftalık grup: hafta boyunca her gün "günlük hedefin 10 sf · Cuma hesabına 3 gün kaldı · toplam 70 sf"
    for (const r of g.weekly?.reminders ?? []) {
      const t = new Date(r.at).getTime();
      const p = g.periods[0];
      if (t > now && p) add(r.id, t, { title: r.title, body: r.body, ...category, data: { token: p.token, groupId: g.groupId, dayKey: p.dayKey } satisfies ReportData }, "reminders");
    }
    let countdownPeriods = 0;
    for (const p of g.periods) {
      const start = new Date(p.start).getTime();
      const deadline = new Date(p.deadline);
      if (p.reported) continue;
      const payload: ReportData = { token: p.token, groupId: g.groupId, dayKey: p.dayKey };
      // Gün başlarken sabit gün kartı (yalnızca kilit ekranı kartı açıksa ve özel kart yoksa; yoksa gün başı bildirimi gelmez)
      if (start > now && sticky && !native) add(`day-${g.groupId}-${p.dayKey}`, start, { ...dayCardContent(g, deadline, p.dayKey), categoryIdentifier: REPORT_CATEGORY, data: { ...payload, sticky }, sticky, autoDismiss: false }, "today");
      const remindAt = deadline.getTime() - g.reminderHours * 3_600_000;
      // Haftalık grupta hesap günü hatırlatması günlük hatırlatmalarla (aşağıda) gelir
      if (!g.weekly && g.reminderHours > 0 && remindAt > now && remindAt >= start) {
        add(
          `rem-${g.groupId}-${p.dayKey}`,
          remindAt,
          { title: `📚 ${g.name}: okuma hatırlatması`, body: `Bugünkü ${formatAmount(g.dailyPages, g.unit, true)} okumanı henüz bildirmedin. Son bildirim saati ${hhmm(deadline)}.`, ...category, data: payload },
          "reminders",
        );
      }
      if (countdownPeriods++ >= COUNTDOWN_PERIODS) continue;
      // Saatlik "işaretleme yapmadın": son saatlerde her saat (grubun kendi hatırlatmasıyla çakışan saat atlanır)
      for (let k = nagHours; k >= 1; k--) {
        const t = deadline.getTime() - k * 3_600_000;
        if (t <= now || t < start || (g.reminderHours > 0 && t === remindAt)) continue;
        add(
          `nag-${g.groupId}-${p.dayKey}-${k}`,
          t,
          { title: `⏰ Bugün işaretleme yapmadın · ${g.name}`, body: `Son bildirim ${hhmm(deadline)} (${k} saat kaldı). Okuduysan şimdi işaretle.`, ...category, data: payload },
          "reminders",
        );
      }
      const t = deadline.getTime() - LAST_CALL_MINUTES * 60_000;
      if (t > now && t >= start) {
        add(
          `last-${g.groupId}-${p.dayKey}`,
          t,
          { title: `⏳ ${LAST_CALL_MINUTES} dakika kaldı · ${g.name}`, body: `Son bildirim ${hhmm(deadline)}. Okuduysan hemen bildir, yoksa ceza yazılacak!`, ...category, data: payload },
          "reminders",
        );
      }
    }
  }
  return out;
}

let syncing: Promise<void> | null = null;
let again = false;

/**
 * Sunucudaki okuma günlerine göre bildirimleri planlar. Yalnızca değişen bildirimler iptal edilip
 * yeniden kurulur; plan aynıysa cihaza hiç dokunulmaz (eski cihazlarda sistem arayüzünü yormamak için).
 */
export async function syncSchedule(fetchSchedule: () => Promise<Schedule>): Promise<void> {
  if (syncing) {
    again = true;
    return syncing;
  }
  syncing = (async () => {
    try {
      do {
        again = false;
        await syncOnce(fetchSchedule);
      } while (again);
    } finally {
      syncing = null;
    }
  })();
  return syncing;
}

async function syncOnce(fetchSchedule: () => Promise<Schedule>) {
  let data: Schedule;
  try {
    data = await fetchSchedule();
  } catch (e) {
    lastSync = { at: Date.now(), error: `Plan alınamadı: ${(e as Error).message}`, count: 0 };
    throw e;
  }
  const now = Date.now();
  const sticky = await getStickyPref();
  await showTodaySticky(data).catch(() => {});
  const plan = buildPlan(data, sticky, now, await getNagHours());

  const raw = await AsyncStorage.getItem(PLAN_KEY).catch(() => null);
  let prev: Record<string, string> | null = null;
  try {
    prev = raw ? (JSON.parse(raw) as Record<string, string>) : null;
  } catch {}
  const scheduled = await Notifications.getAllScheduledNotificationsAsync().catch(() => []);
  const existing = new Set(scheduled.map((n) => n.identifier));
  const wanted = new Map(plan.map((p) => [p.identifier, p]));

  let cancel: string[];
  let create: Planned[];
  if (!prev) {
    // İlk çalıştırma (ya da eski sürümden geçiş): eski alarmların hepsi kaldırılıp plan baştan kurulur
    // Ezan bildirimleri ayrı planlanır: onlara dokunulmaz
    cancel = scheduled.map((n) => n.identifier).filter((id) => !id.startsWith(EZAN_PREFIX));
    create = plan;
  } else {
    cancel = scheduled.map((n) => n.identifier).filter((id) => !id.startsWith(EZAN_PREFIX) && (!wanted.has(id) || prev![id] !== wanted.get(id)!.key));
    create = plan.filter((p) => !existing.has(p.identifier) || prev![p.identifier] !== p.key);
  }
  // Sırayla: aynı anda onlarca alarm isteği göndermek eski cihazları yoruyor
  for (const id of cancel) await Notifications.cancelScheduledNotificationAsync(id).catch(() => {});
  let failed = 0;
  let firstError = "";
  const done: Record<string, string> = {};
  for (const p of plan) if (!create.includes(p) && existing.has(p.identifier)) done[p.identifier] = p.key;
  for (const p of create) {
    try {
      await Notifications.scheduleNotificationAsync(p.request);
      done[p.identifier] = p.key;
    } catch (e) {
      failed++;
      firstError ||= String((e as Error)?.message ?? e);
    }
  }
  await AsyncStorage.setItem(PLAN_KEY, JSON.stringify(done)).catch(() => {});
  lastSync = { at: Date.now(), count: Object.keys(done).length, error: failed ? `${failed} bildirim planlanamadı: ${firstError}` : null };
}

/** Son plan senkronizasyonunun sonucu (profildeki bildirim durumu için) */
let lastSync: { at: number; count: number; error: string | null } | null = null;
export function getLastSync() {
  return lastSync;
}

/** Cihazda planlı bildirimlerin sayısı ve en yakını */
export async function scheduledSummary() {
  const all = await Notifications.getAllScheduledNotificationsAsync().catch(() => []);
  const times = all
    .map((n) => {
      const t = n.trigger as { value?: number; date?: number; timestamp?: number } | null;
      return t?.value ?? t?.timestamp ?? t?.date ?? null;
    })
    .filter((x): x is number => typeof x === "number")
    .sort((a, b) => a - b);
  return { count: all.length, next: times[0] ? new Date(times[0]) : null };
}

const HANDLED_KEY = "handled-actions";
/**
 * Aynı buton basışı hem arka plan görevine hem uygulama açılınca dinleyiciye gelebilir;
 * ikinci kez gönderilmesin.
 */
async function alreadyHandled(key: string) {
  const list = JSON.parse((await AsyncStorage.getItem(HANDLED_KEY).catch(() => null)) ?? "[]") as string[];
  if (list.includes(key)) return true;
  await AsyncStorage.setItem(HANDLED_KEY, JSON.stringify([key, ...list].slice(0, 30))).catch(() => {});
  return false;
}

/** Yalnızca bu grubun bu günkü bildirimlerini kaldırır (diğer grupların kartları kalsın) */
async function dismissDayNotifications(data: Pick<ReportData, "groupId" | "dayKey">) {
  const presented = await Notifications.getPresentedNotificationsAsync().catch(() => []);
  for (const n of presented) {
    const d = n.request.content.data as Partial<ReportData> | undefined;
    if (n.request.identifier === "report-result" || (d?.groupId === data.groupId && d?.dayKey === data.dayKey)) {
      await Notifications.dismissNotificationAsync(n.request.identifier).catch(() => {});
    }
  }
}

/** Bildirimdeki hızlı butona basıldığında okumayı sunucuya iletir (uygulama kapalıyken de çalışır). */
export async function handleReportAction(actionId: string, data: ReportData, userText?: string, key?: string) {
  if (!["all", "pages", "min", "none"].includes(actionId) || !data?.token) return false;
  if (key && (await alreadyHandled(key))) return true;
  const payload = { token: data.token, choice: actionId, pages: userText ? Number(userText) : undefined };
  let res: Response;
  try {
    res = await fetch(`${API_URL}/api/quick-report`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
  } catch {
    // İnternet yok: bildirim butonundaki seçim sıraya alınır, bağlanınca işlem anıyla gönderilir
    const label = { all: "Okudum", min: "Alt sınırı okudum", none: "Okumadım", pages: "Sayfa bildirimi" }[actionId] ?? "Bildirim";
    await enqueue({ kind: "quick", groupId: data.groupId, dayKey: data.dayKey, label, body: payload });
    await dismissDayNotifications(data);
    await Notifications.scheduleNotificationAsync({
      identifier: "report-result",
      content: { title: "📴 Çevrimdışı kaydedildi", body: `${label}: internet gelince işlem saatiyle gönderilecek.` },
      trigger: null,
    });
    return true;
  }
  const body = (await res.json().catch(() => ({}))) as { pages?: number; required?: number; error?: string };
  if (res.ok) {
    // Bu gün için kalan hatırlatmaları iptal et
    const scheduled = await Notifications.getAllScheduledNotificationsAsync();
    await Promise.all(
      scheduled
        .filter((n) => {
          const d = n.content.data as Partial<ReportData> | undefined;
          return d?.groupId === data.groupId && d?.dayKey === data.dayKey;
        })
        .map((n) => Notifications.cancelScheduledNotificationAsync(n.identifier)),
    );
  }
  await dismissDayNotifications(data);
  // Başarıda ayrıca "kaydedildi" bildirimi gösterilmez (kalabalık yapmasın); yalnızca hata bildirilir
  if (!res.ok) {
    await Notifications.scheduleNotificationAsync({
      identifier: "report-result",
      content: { title: "Bildirilemedi", body: body.error ?? "Uygulamayı açıp tekrar deneyin." },
      trigger: null,
    });
  }
  return true;
}
