// Okuma günü hesapları. Tüm saatler grubun yerel saatine göre (varsayılan UTC+3).
export const MIN = 60_000;
export const DAY = 86_400_000;

export type GroupSchedule = {
  startMinute: number;
  deadlineMinute: number;
  tzOffset: number;
  reminderHours: number;
  /** Haftalık grup: hesap tek bir günde (weekDay, 0 = Pazar) verilir; hafta bir önceki hesap gününün son saatinden başlar */
  periodType?: string | null;
  weekDay?: number | null;
};

export const isWeekly = (g: Pick<GroupSchedule, "periodType">) => g.periodType === "WEEKLY";
/** Okuma döneminin gün sayısı: günlük 1, haftalık 7 */
export const periodDays = (g: Pick<GroupSchedule, "periodType">) => (isWeekly(g) ? 7 : 1);

export type Period = {
  dayKey: string;
  start: Date;
  deadline: Date;
  nextStart: Date;
};

function pad(n: number) {
  return String(n).padStart(2, "0");
}

export function dayKeyFromUtcMidnight(ms: number) {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

function utcMidnightFromKey(dayKey: string) {
  const [y, m, d] = dayKey.split("-").map(Number);
  return Date.UTC(y, m - 1, d);
}

export function shiftDayKey(dayKey: string, days: number) {
  return dayKeyFromUtcMidnight(utcMidnightFromKey(dayKey) + days * DAY);
}

/** Okuma günü süresi (dakika). Başlangıç = bitiş ise tam 24 saat. */
export function periodLengthMinutes(g: Pick<GroupSchedule, "startMinute" | "deadlineMinute">) {
  const diff = (g.deadlineMinute - g.startMinute + 1440) % 1440;
  return diff === 0 ? 1440 : diff;
}

/** Bir sonraki / önceki okuma döneminin anahtarı (haftalıkta 7 gün) */
export function shiftPeriodKey(key: string, n: number, g: Pick<GroupSchedule, "periodType">) {
  return shiftDayKey(key, n * periodDays(g));
}

/** Haftalık grupta verilen günü (dahil) izleyen ilk hesap günü; günlükte aynısı */
export function alignKey(key: string, g: Pick<GroupSchedule, "periodType" | "weekDay">) {
  if (!isWeekly(g)) return key;
  const wd = new Date(utcMidnightFromKey(key)).getUTCDay();
  return shiftDayKey(key, ((g.weekDay ?? 5) - wd + 7) % 7);
}

/**
 * Haftalıkta son saatin hesap günü gece yarısından itibaren dakikası. 00:00–05:59 hesap gününün gecesi sayılır
 * ("Cuma 00:00" = Cuma'yı Cumartesi'ye bağlayan gece; yoksa Cuma günü bir sonraki haftaya düşerdi).
 */
export const WEEK_NIGHT_MINUTE = 360;
export const weekDeadlineMinute = (deadlineMinute: number) => deadlineMinute + (deadlineMinute < WEEK_NIGHT_MINUTE ? 1440 : 0);

/**
 * Okuma günü (yerel takvim günü anahtarı). Haftalık grupta gün gece yarısı değişir; son saat gece ise (00:00–05:59)
 * o saate kadar önceki gün sayılır. Hesap günü son saat geçince yeni hafta başlar: kalan saatler haftanın ilk günüdür.
 * (Akşamki son saat diğer günleri bölmez: son saat 17:00 ise Perşembe 18:00 hâlâ Perşembe'dir.)
 */
export function readingDay(now: Date, g: Pick<GroupSchedule, "tzOffset" | "deadlineMinute" | "periodType" | "weekDay">) {
  const local = now.getTime() + g.tzOffset * MIN;
  if (!isWeekly(g)) return dayKeyFromUtcMidnight(Math.floor(local / DAY) * DAY);
  const night = weekDeadlineMinute(g.deadlineMinute) - 1440;
  const midnight = Math.floor((local - Math.max(0, night) * MIN) / DAY) * DAY;
  const closed = night < 0 && new Date(midnight).getUTCDay() === (g.weekDay ?? 5) && local - midnight >= g.deadlineMinute * MIN;
  return dayKeyFromUtcMidnight(midnight + (closed ? DAY : 0));
}

/** Haftanın 7 okuma gününün bitiş anları (ms); sonuncusu haftanın son saati */
export function weekDayEnds(weekKey: string, g: Pick<GroupSchedule, "tzOffset" | "deadlineMinute">) {
  const end = weekDeadlineMinute(g.deadlineMinute);
  return Array.from({ length: 7 }, (_, i) => utcMidnightFromKey(shiftDayKey(weekKey, i - 6)) + (i === 6 ? end : Math.max(1440, end)) * MIN - g.tzOffset * MIN);
}

/** Verilen anın haftadaki günü: 0 ilk gün, 6 hesap günü */
export const weekDayIndex = (now: Date, weekKey: string, g: Pick<GroupSchedule, "tzOffset" | "deadlineMinute">) => Math.min(6, weekDayEnds(weekKey, g).filter((e) => e <= now.getTime()).length);

/** Haftalık dönem: hesap gününün son bildirim saatinde biter, 7 gün önce (önceki haftanın bitişinde) başlar */
function weekPeriod(key: string, g: GroupSchedule): Period {
  const deadlineMs = utcMidnightFromKey(key) + weekDeadlineMinute(g.deadlineMinute) * MIN - g.tzOffset * MIN;
  return { dayKey: key, start: new Date(deadlineMs - 7 * DAY), deadline: new Date(deadlineMs), nextStart: new Date(deadlineMs) };
}

export function periodFor(dayKey: string, g: GroupSchedule): Period {
  if (isWeekly(g)) return weekPeriod(dayKey, g);
  const startMs = utcMidnightFromKey(dayKey) + g.startMinute * MIN - g.tzOffset * MIN;
  const deadlineMs = startMs + periodLengthMinutes(g) * MIN;
  return {
    dayKey,
    start: new Date(startMs),
    deadline: new Date(deadlineMs),
    nextStart: new Date(startMs + DAY),
  };
}

/** Şu anı içeren (başlamış) okuma günü. Son saat geçmiş olabilir. */
export function currentPeriod(now: Date, g: GroupSchedule): Period {
  if (isWeekly(g)) {
    // Bugünden itibaren ilk hesap günü; o günün son saati geçtiyse bir sonraki hafta
    const today = dayKeyFromUtcMidnight(Math.floor((now.getTime() + g.tzOffset * MIN) / DAY) * DAY);
    let key = alignKey(today, g);
    if (weekPeriod(key, g).deadline <= now) key = shiftDayKey(key, 7);
    // Saat dilimi farkıyla bir önceki hafta hâlâ açıksa
    const prev = shiftDayKey(key, -7);
    return weekPeriod(weekPeriod(prev, g).deadline > now ? prev : key, g);
  }
  const localMs = now.getTime() + g.tzOffset * MIN;
  const localMidnight = Math.floor(localMs / DAY) * DAY;
  const minuteOfDay = Math.floor((localMs - localMidnight) / MIN);
  const key = dayKeyFromUtcMidnight(minuteOfDay >= g.startMinute ? localMidnight : localMidnight - DAY);
  return periodFor(key, g);
}

/** Bildirim yapılabilen okuma günü (şu an açık olan) ya da null. */
export function openPeriod(now: Date, g: GroupSchedule): Period | null {
  const p = currentPeriod(now, g);
  return now < p.deadline ? p : null;
}

/** Son saati geçmiş en yeni okuma günü. */
export function lastClosedPeriod(now: Date, g: GroupSchedule): Period {
  const p = currentPeriod(now, g);
  return now >= p.deadline ? p : periodFor(shiftPeriodKey(p.dayKey, -1, g), g);
}

export function minuteToTime(m: number) {
  return `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
}

export function timeToMinute(t: string) {
  const [h, m] = t.split(":").map(Number);
  if (Number.isNaN(h) || Number.isNaN(m)) return null;
  if (h < 0 || h > 23 || m < 0 || m > 59) return null;
  return h * 60 + m;
}

export function formatDayKey(dayKey: string) {
  const [y, m, d] = dayKey.split("-").map(Number);
  const months = ["Oca", "Şub", "Mar", "Nis", "May", "Haz", "Tem", "Ağu", "Eyl", "Eki", "Kas", "Ara"];
  return `${d} ${months[m - 1]} ${y}`;
}

export function formatDateTime(date: Date, tzOffset = 180) {
  const d = new Date(date.getTime() + tzOffset * MIN);
  return `${pad(d.getUTCDate())}.${pad(d.getUTCMonth() + 1)}.${d.getUTCFullYear()} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}


const DAYS_TR = ["Pazar", "Pazartesi", "Salı", "Çarşamba", "Perşembe", "Cuma", "Cumartesi"];
const MONTHS_TR = ["Ocak", "Şubat", "Mart", "Nisan", "Mayıs", "Haziran", "Temmuz", "Ağustos", "Eylül", "Ekim", "Kasım", "Aralık"];

export const DAY_NAMES = DAYS_TR;

/** Haftalık dönemde hesap gününe kalan gün (bugün hesap günüyse 0) */
export function daysLeftInWeek(now: Date, p: Period, g: Pick<GroupSchedule, "tzOffset" | "deadlineMinute" | "periodType" | "weekDay">) {
  const today = utcMidnightFromKey(readingDay(now, g)) / DAY;
  return Math.max(0, Math.round(utcMidnightFromKey(p.dayKey) / DAY - today));
}

/** Haftalık kart başlığı: "13 – 19 Aralık" (ay değişirse "28 Kasım – 4 Aralık") */
export function formatWeekRange(key: string) {
  const [y, m, d] = key.split("-").map(Number);
  const s = new Date(Date.UTC(y, m - 1, d) - 6 * DAY);
  const sm = s.getUTCMonth();
  return sm === m - 1 ? `${s.getUTCDate()} – ${d} ${MONTHS_TR[m - 1]}` : `${s.getUTCDate()} ${MONTHS_TR[sm]} – ${d} ${MONTHS_TR[m - 1]}`;
}

/** "4 Kasım Çarşamba" */
export function formatDayLong(dayKey: string) {
  const [y, m, d] = dayKey.split("-").map(Number);
  return `${d} ${MONTHS_TR[m - 1]} ${DAYS_TR[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]}`;
}

/** Saat (Türkiye) — "23:59" */
export function formatClock(iso: string | Date, tzOffset = 180) {
  const d = new Date(new Date(iso).getTime() + tzOffset * MIN);
  return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

/**
 * Varsayılan ceza ödeme vadesi: içinde bulunulan ayın son günü 23:59 (yerel) + grubun kaydırma günü.
 * Vade bir saatten yakınsa (ya da geçmişse) bir sonraki ayınki kullanılır.
 */
export function defaultDueAt(g: { tzOffset: number; dueOffsetDays: number }, now = new Date()) {
  const local = new Date(now.getTime() + g.tzOffset * MIN);
  for (let add = -1; add < 3; add++) {
    // Date.UTC(y, m + 1, 0) = m ayının son günü
    const end = Date.UTC(local.getUTCFullYear(), local.getUTCMonth() + 1 + add, 0, 23, 59) + g.dueOffsetDays * DAY - g.tzOffset * MIN;
    if (end > now.getTime() + 60 * MIN) return new Date(end);
  }
  return new Date(now.getTime() + 30 * DAY);
}

/** "Her ayın son günü", "Ertesi ayın 5'i" (eski ayarlarda: "Ay sonundan 3 gün önce") */
export function describeDueOffset(days: number) {
  if (!days) return "Her ayın son günü";
  if (days < 0) return `Ay sonundan ${-days} gün önce`;
  const last = days % 10;
  const suf = last ? { 1: "i", 2: "si", 3: "ü", 4: "ü", 5: "i", 6: "sı", 7: "si", 8: "i", 9: "u" }[last] : ({ 10: "u", 20: "si", 30: "u" } as Record<number, string>)[days] ?? "i";
  return `Ertesi ayın ${days}'${suf}`;
}
