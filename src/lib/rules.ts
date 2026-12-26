// Okuma kuralları: grup geneli ya da (ekipler açıksa) üyenin ekibine göre.
export type PenaltyMode = "FIXED" | "PER_PAGE" | "HYBRID";
/** Okuma hesabı: sayfa ya da süre. MINUTES'ta hedef / alt sınır / okunan değerler dakikadır (15'in katları). */
export type ReadUnit = "PAGES" | "MINUTES";
export type Book = { id: string; title: string; targetPages: number; minPages: number };
export type Rules = { penaltyMode: PenaltyMode; readUnit: ReadUnit; targetPages: number; minPages: number; penaltyAmount: number; minDiscount: number; books: Book[]; /** HYBRID: alt sınırın altında okunan sayfa (saat hesabında 15 dk) başına indirim (TL) */ pageDiscount?: number };
type RulesRow = Omit<Rules, "books" | "readUnit"> & { books: unknown; readUnit?: ReadUnit | null };

/** Süre hesabında adım (dakika) */
export const MINUTE_STEP = 15;

/** Kefaret ek okumasında adım: sayfa hesabında 5 sayfa (akılda kalsın), saat hesabında 15 dakika */
export const KEFARET_STEP = 5;
export const kefaretStep = (unit: ReadUnit) => (unit === "MINUTES" ? MINUTE_STEP : KEFARET_STEP);

/**
 * Günlük kefaret ek okumasını eserlere böler: her eser en az bir adım (5 sayfa) alır, kalanı hedefleri oranında
 * (en büyük kalan yöntemiyle) dağıtılır; paylar adımın katıdır. Ek okuma eser sayısı kadar adıma yetmiyorsa
 * eşit bölünür (artan hedefi büyük eserlere). Adıma bölünmeyen eski planlar 1'er sayfa adımla aynı şekilde bölünür.
 */
export function splitKefaret(extra: number, targets: number[], step: number): number[] {
  const n = targets.length;
  if (!n) return [];
  // Küçük kefaret (her esere bir adım düşmüyor): eşit bölünür, artan hedefi büyük eserlere
  if (step > 1 && extra < step * n) {
    const order = targets.map((_, i) => i).sort((a, b) => targets[b] - targets[a] || a - b);
    const base = Math.floor(Math.max(0, extra) / n);
    const out = new Array<number>(n).fill(base);
    order.slice(0, Math.max(0, extra) - base * n).forEach((i) => out[i]++);
    return out;
  }
  if (step > 1 && extra % step) return splitKefaret(extra, targets, 1);
  const out = new Array<number>(n).fill(0);
  const units = Math.floor(Math.max(0, extra) / step);
  const rem = Math.max(0, extra) - units * step;
  const w = targets.every((t) => t <= 0) ? targets.map(() => 1) : targets.map((t) => Math.max(0, t));
  const order = w.map((_, i) => i).sort((a, b) => w[b] - w[a] || a - b);
  if (units < n) order.slice(0, units).forEach((i) => (out[i] = 1));
  else {
    out.fill(1);
    const rest = units - n;
    const sum = w.reduce((a, b) => a + b, 0);
    const quota = w.map((x) => (rest * x) / sum);
    quota.forEach((q, i) => (out[i] += Math.floor(q)));
    let left = rest - quota.reduce((a, q) => a + Math.floor(q), 0);
    const byFrac = w.map((_, i) => i).sort((a, b) => quota[b] - Math.floor(quota[b]) - (quota[a] - Math.floor(quota[a])) || w[b] - w[a] || a - b);
    for (const i of byFrac) {
      if (left <= 0) break;
      out[i]++;
      left--;
    }
  }
  const res = out.map((u) => u * step);
  res[order[0]] += rem;
  return res;
}

/** Küçük kefaretlerde (her esere 5 sayfa düşmeyecek kadar az) adım: 3 sayfa */
export const KEFARET_SMALL_STEP = 3;

/**
 * Günlük kefaret ek okuması (ceil: yukarı, değilse en yakın katına yuvarlanır):
 * her esere en az bir adım (5 sayfa) düşecek kadarsa 5'in katı; daha azsa (sayfa hesabında) 3'ün katı, en az 3.
 */
export function kefaretDaily(raw: number, books: number, step: number, ceil = false) {
  const round = (x: number, s: number) => (ceil ? Math.ceil(x / s - 1e-9) : Math.round(x / s)) * s;
  const min = Math.max(1, books) * step;
  if (step === KEFARET_STEP && round(raw, step) < min) return Math.max(KEFARET_SMALL_STEP, round(raw, KEFARET_SMALL_STEP));
  return Math.max(min, round(raw, step));
}

/** Süreyi okunur yazar: 45 dk, 1 sa, 1 sa 15 dk */
export function formatMinutes(min: number) {
  const h = Math.floor(min / 60);
  const m = min % 60;
  if (!h) return `${m} dk`;
  return m ? `${h} sa ${m} dk` : `${h} sa`;
}

/** Miktarı birimiyle yazar: "50 sf" ya da "1 sa 15 dk"; long: "50 sayfa" */
export function formatAmount(n: number, unit: ReadUnit | null | undefined, long = false) {
  if (unit === "MINUTES") return formatMinutes(n);
  return long ? `${n} sayfa` : `${n} sf`;
}

/**
 * Bab hesabı: Cevşen-i Kebîr sayfa değil bab ile okunur (toplam 100 bab; 5 bab = 1 sayfa).
 * Eserin hedefi, alt sınırı ve okunan miktarı bab olarak saklanır; günün toplamı hesaplanırken sayfaya çevrilir.
 * Saat hesabındaki gruplarda bab yoktur (dakika).
 */
export const BAB_PER_PAGE = 5;
export const BAB_BOOKS = ["Cevşen-i Kebîr"];
export const isBabBook = (title: string, unit?: ReadUnit | null) => unit !== "MINUTES" && BAB_BOOKS.includes(title.trim());
/** Eser miktarını sayfaya çevirir (bab eserinde 5 bab = 1 sayfa) */
export const toPages = (n: number, bab?: boolean) => (bab ? Math.round(n / BAB_PER_PAGE) : n);
/** Eser miktarını birimiyle yazar: bab eserinde "25 bab", değilse formatAmount */
export function formatBookAmount(n: number, unit: ReadUnit | null | undefined, bab?: boolean, long = false) {
  return bab ? `${n} bab` : formatAmount(n, unit, long);
}

/** Birimin adı (cümle içinde): "sayfa" / "dakika" */
export const unitWord = (unit: ReadUnit | null | undefined) => (unit === "MINUTES" ? "dakika" : "sayfa");
type TeamLike = RulesRow & { id: string; name: string };
type GroupLike = RulesRow & { teamsEnabled: boolean; teams?: TeamLike[]; framesEnabled?: boolean; periodType?: string | null };

function parseBooks(v: unknown): Book[] {
  if (!Array.isArray(v)) return [];
  return v
    .filter((b): b is Book => !!b && typeof b === "object" && typeof (b as Book).id === "string")
    .map((b) => ({ id: b.id, title: String(b.title ?? ""), targetPages: Number(b.targetPages) || 0, minPages: Number(b.minPages) || 0 }));
}

/** Eser listesi yoksa (eski gruplar) toplam hedef tek bir "Günlük okuma" eseri sayılır */
export function booksOf(r: Pick<Rules, "targetPages" | "minPages"> & { books: unknown }): Book[] {
  const books = parseBooks(r.books);
  return books.length ? books : [{ id: "genel", title: "Günlük okuma", targetPages: r.targetPages, minPages: r.minPages }];
}

export const pickRules = (r: RulesRow): Rules => {
  const books = booksOf(r);
  return {
    penaltyMode: r.penaltyMode,
    readUnit: r.readUnit === "MINUTES" ? "MINUTES" : "PAGES",
    // Bab eserleri sayfaya çevrilerek toplanır
    targetPages: books.reduce((s, b) => s + toPages(b.targetPages, isBabBook(b.title, r.readUnit)), 0),
    minPages: books.reduce((s, b) => s + toPages(b.minPages, isBabBook(b.title, r.readUnit)), 0),
    penaltyAmount: r.penaltyAmount,
    minDiscount: r.minDiscount,
    pageDiscount: r.pageDiscount ?? 1,
    books,
  };
};

/** Ekipler yalnızca açık ve en az 2 ekip varsa devrededir */
export function teamsActive(group: { teamsEnabled: boolean; teams?: unknown[] }) {
  return group.teamsEnabled && (group.teams?.length ?? 0) >= 2;
}

/** Çerçeve sıralamasında saat hesabının sayfa karşılığı: 15 dakika = 3 sayfa */
const MINUTES_PER_PAGE = 5;
const pageEquivalent = (r: Pick<Rules, "readUnit" | "targetPages">) => (r.readUnit === "MINUTES" ? r.targetPages / MINUTES_PER_PAGE : r.targetPages);

/** Ekip hiyerarşisi çerçevesi */
export type Tier = "gold" | "silver" | "bronze";

/**
 * Ekip hiyerarşisi: ekibin günlük toplam tam sayfası (eserlerin hedefleri) en çok olan en üstte;
 * saat hesaplı ekibin hedefi sayfa karşılığıyla (15 dk = 3 sayfa) karşılaştırılır.
 * 1 ekip ya da hepsi eşitse çerçeve yok; 2 ekipte yalnızca üstteki altın; 3 ekipte altın ve gümüş
 * (en az okuyan çerçevesiz); 4 ve üstünde altın, gümüş, bronz, kalanlar çerçevesiz. Eşit sayfalı ekipler aynı çerçeveyi alır.
 */
export function teamTiers(group: GroupLike): Map<string, Tier> {
  const out = new Map<string, Tier>();
  // Grup ayarında çerçeveler kapalıysa hiç verilmez
  if (!teamsActive(group) || group.framesEnabled === false) return out;
  const teams = group.teams!;
  // Saat hesaplı ekipler sayfaya çevrilerek karşılaştırılır: 15 dakika = 3 sayfa (yalnızca sıralamada, hiçbir yerde gösterilmez)
  const totals = teams.map((t) => ({ id: t.id, total: pageEquivalent(pickRules(t)) }));
  const levels = [...new Set(totals.map((t) => t.total))].sort((a, b) => b - a);
  const tiers: Tier[] = teams.length === 2 ? ["gold"] : teams.length === 3 ? ["gold", "silver"] : ["gold", "silver", "bronze"];
  // En alt seviye hiçbir zaman çerçeve almaz (ör. 3 ekip 50-50-20: yalnızca 50'ler altın)
  const framed = Math.min(tiers.length, levels.length - 1);
  for (const t of totals) {
    const r = levels.indexOf(t.total);
    if (r < framed) out.set(t.id, tiers[r]);
  }
  return out;
}

/** Haftalık grupta hedefler: günlük hedef × 7 */
export const WEEK_DAYS = 7;

/**
 * Üyenin dönem kuralları. Haftalık grupta hedef, alt sınır ve eser hedefleri günlük değerlerin 7 katıdır;
 * günlük değerler hatırlatmalar için `daily` içinde.
 */
export function rulesFor(group: GroupLike, member: { teamId: string | null }): Rules & { teamName: string | null; weekly: boolean; daily: { target: number; min: number } } {
  const team = teamsActive(group) ? group.teams!.find((t) => t.id === member.teamId) : undefined;
  const r = pickRules(team ?? group);
  const daily = { target: r.targetPages, min: r.minPages };
  if (group.periodType !== "WEEKLY") return { ...r, teamName: team?.name ?? null, weekly: false, daily };
  const k = WEEK_DAYS;
  return {
    ...r,
    targetPages: r.targetPages * k,
    minPages: r.minPages * k,
    books: r.books.map((b) => ({ ...b, targetPages: b.targetPages * k, minPages: b.minPages * k })),
    teamName: team?.name ?? null,
    weekly: true,
    daily,
  };
}

export type Category = "read" | "min" | "none";

/** okudu: hedef ve üstü · min: alt sınır ile hedef arası · none: alt sınırın altı */
export function categoryOf(pages: number, r: Pick<Rules, "targetPages" | "minPages">): Category {
  if (pages >= r.targetPages) return "read";
  if (pages >= r.minPages) return "min";
  return "none";
}

/** Bir günün cezası (TL). Hedefi tutturan ceza ödemez; sabit cezada alt sınırı tutturan indirimli öder. */
/**
 * Ceza. HYBRID (karma): hedef → 0; alt sınır → alt sınır cezası (tam ceza − %indirim); alt sınırın altı → tam ceza,
 * okunan her sayfa (saat hesabında her 15 dk) için sayfa başı indirim düşülür, ama alt sınır cezasının altına inmez.
 */
export function penaltyFor(r: Pick<Rules, "penaltyMode" | "targetPages" | "minPages" | "penaltyAmount" | "minDiscount" | "pageDiscount"> & { readUnit?: ReadUnit | null }, pages: number) {
  if (pages >= r.targetPages) return 0;
  const reachedMin = pages >= r.minPages;
  if (r.penaltyMode === "HYBRID") {
    const atMin = Math.round((r.penaltyAmount * (100 - r.minDiscount)) / 100);
    if (reachedMin) return atMin;
    const units = r.readUnit === "MINUTES" ? Math.floor(pages / MINUTE_STEP) : pages;
    return Math.max(atMin, r.penaltyAmount - units * (r.pageDiscount ?? 1));
  }
  // Eksik başına ceza: sayfa hesabında her eksik sayfa, saat hesabında her eksik 15 dakika (başlanan dilim tam sayılır)
  if (r.penaltyMode === "PER_PAGE") return r.penaltyAmount * (r.readUnit === "MINUTES" ? Math.ceil((r.targetPages - pages) / MINUTE_STEP) : r.targetPages - pages);
  return reachedMin ? Math.round((r.penaltyAmount * (100 - r.minDiscount)) / 100) : r.penaltyAmount;
}

export function describePenalty(r: Pick<Rules, "penaltyMode" | "penaltyAmount" | "minDiscount" | "pageDiscount"> & { readUnit?: ReadUnit | null }) {
  if (r.penaltyMode === "HYBRID") return `${r.penaltyAmount} TL · alt sınırda %${r.minDiscount} indirim · altında okunan ${r.readUnit === "MINUTES" ? "15 dk" : "sayfa"} başına ${r.pageDiscount ?? 1} TL indirim`;
  if (r.penaltyMode === "PER_PAGE") return r.readUnit === "MINUTES" ? `Eksik 15 dk başına ${r.penaltyAmount} TL` : `Eksik sayfa başına ${r.penaltyAmount} TL`;
  return r.minDiscount > 0 ? `${r.penaltyAmount} TL · alt sınırda %${r.minDiscount} indirim` : `${r.penaltyAmount} TL / gün`;
}

/**
 * "Tüm eserler" satırının kimliği: eski (3.2.0 öncesi) telefonların bildirim kartında en üstte durur;
 * bu kimlikle gelen eser seçimi tüm eserlere uygulanır, yanıtta bu satıra günün toplam sayfası döner.
 */
export const ALL_BOOKS_ID = "*";

/** Günlük kayıtta eser bazında okunan sayfa (bab: eserin miktarları bab, toplamda 5 bab = 1 sayfa) */
export type BookLog = { id: string; title: string; pages: number | null; target: number; min: number; bab?: boolean };
/** Günün toplam okunan sayfası (bab eserleri sayfaya çevrilir) */
export const logPages = (books: { pages: number | null; bab?: boolean }[]) => books.reduce((s, b) => s + toPages(b.pages ?? 0, b.bab), 0);
export function parseBookLogs(v: unknown): BookLog[] {
  return Array.isArray(v) ? (v as BookLog[]).filter((b) => b && typeof b.id === "string") : [];
}

/**
 * Kategori ve cezada esas alınan sayfa: her eser kendi sınırıyla değerlendirilir, bir eserin fazlası diğerinin
 * eksiğini kapatmaz. Tüm eserler hedefinde → toplam; tüm eserler en az alt sınırında → eserler hedefleriyle
 * sınırlanarak toplanır (alt sınır kategorisi); bir eser bile alt sınırın altındaysa alt sınırın altında kalır.
 * Tek eserli ve eser kaydı olmayan (eski) bildirimlerde toplam sayfa.
 */
export function scorePages(l: { pages: number; requiredPages: number; minPages: number; books?: unknown }) {
  const books = parseBookLogs(l.books).filter((b) => typeof b.target === "number");
  if (books.length < 2) return l.pages;
  const p = (b: BookLog) => b.pages ?? 0;
  if (books.every((b) => p(b) >= b.target)) return l.pages;
  const capped = books.reduce((s, b) => s + toPages(Math.min(p(b), b.target), b.bab), 0);
  if (books.every((b) => p(b) >= (b.min ?? 0))) return Math.max(Math.min(l.minPages, l.requiredPages - 1), Math.min(capped, l.requiredPages - 1));
  return Math.max(0, Math.min(capped, l.minPages - 1));
}

/**
 * Kaydın cezası (kayıt yoksa hiç okunmamış sayılır). r: rulesFor sonucu.
 * - Eksik sayfa başına: her eserin eksiği ayrı sayılır, toplanır (bir eserin fazlası diğerini kapatmaz).
 * - Günlük grup: günün cezası (penaltyFor).
 * - Haftalık grup (sabit / karma): haftanın toplamı 7 güne dağıtılır; hedefi dolan gün 0, alt sınırı dolan gün alt sınır
 *   cezası, boş gün tam ceza. Dağılımlardan en düşük cezalısı alınır: işaretlerin sırası ya da girilme şekli tutarı
 *   değiştirmez, ceza çubuktaki renklerin gösterdiğinden fazla olmaz.
 */
export function logPenalty(
  r: Pick<Rules, "penaltyMode" | "targetPages" | "minPages" | "penaltyAmount" | "minDiscount" | "pageDiscount" | "books"> & { readUnit?: ReadUnit | null; weekly?: boolean },
  log: { pages: number; requiredPages: number; minPages: number; books?: unknown; kefaret?: number } | null | undefined,
) {
  const target = log?.requiredPages ?? r.targetPages;
  const min = log?.minPages ?? r.minPages;
  const score = log ? scorePages(log) : 0;
  if ((log?.kefaret ?? 0) > 0 || score >= target) return 0;
  const logged = parseBookLogs(log?.books).filter((b) => typeof b.target === "number");
  const books = (logged.length ? logged : log || !r.books.length ? [{ target, min, pages: log?.pages ?? 0, bab: false }] : r.books.map((b) => ({ target: b.targetPages, min: b.minPages, pages: 0, bab: isBabBook(b.title, r.readUnit ?? "PAGES") }))).map((b) => ({ bab: b.bab, T: b.target, M: Math.min(b.min ?? 0, b.target), p: b.pages ?? 0 }));
  const minutes = r.readUnit === "MINUTES";
  if (r.penaltyMode === "PER_PAGE") {
    const missing = books.reduce((s, b) => s + toPages(Math.max(0, b.T - b.p), b.bab), 0);
    return r.penaltyAmount * (minutes ? Math.ceil(missing / MINUTE_STEP) : missing);
  }
  if (!r.weekly) return penaltyFor({ ...r, targetPages: target, minPages: min }, score);
  const eps = 1e-6;
  const atMin = Math.round((r.penaltyAmount * (100 - r.minDiscount)) / 100);
  let best = Infinity;
  for (let g = 0; g <= WEEK_DAYS; g++) {
    for (let o = 0; g + o <= WEEK_DAYS; o++) {
      const rest = books.map((b) => b.p - (g * b.T + o * b.M) / WEEK_DAYS);
      if (rest.some((x) => x < -eps)) break;
      const empty = WEEK_DAYS - g - o;
      let pay = empty * r.penaltyAmount;
      if (r.penaltyMode === "HYBRID" && empty) {
        // Boş günlere düşen okuma cezadan indirilir; bir gün en çok alt sınırın bir altı kadar sayılır
        const left = books.reduce((s, b, i) => s + toPages(Math.floor(Math.min(Math.max(0, rest[i]), (empty * b.T) / WEEK_DAYS) + eps), b.bab), 0);
        const read = Math.max(0, Math.min(left, empty * (min / WEEK_DAYS - 1)));
        pay = Math.max(empty * atMin, pay - (minutes ? Math.floor(read / MINUTE_STEP) : Math.floor(read)) * (r.pageDiscount ?? 1));
      }
      best = Math.min(best, pay + o * atMin);
    }
  }
  return best;
}

/**
 * Haftalık kaydın gün işaretleri: {"YYYY-MM-DD": {c, add, bc}}. add: o gün esere eklenen miktar,
 * bc: eser başına seçim; c: tüm eserler aynıysa o seçim, değilse "mix".
 */
export type DayChoice = "all" | "min" | "none";
export type DayMark = { c: DayChoice | "mix"; add: Record<string, number>; bc: Record<string, DayChoice> };
export function parseDayMarks(v: unknown): Record<string, DayMark> {
  if (!v || typeof v !== "object" || Array.isArray(v)) return {};
  const out: Record<string, DayMark> = {};
  for (const [k, m] of Object.entries(v as Record<string, Partial<DayMark>>)) {
    if (!m || typeof m !== "object" || !["all", "min", "none", "mix"].includes(m.c as string)) continue;
    const add = m.add && typeof m.add === "object" ? m.add : {};
    // Eski kayıt (bc yok): tüm eserler aynı seçim
    const bc = m.bc && typeof m.bc === "object" ? m.bc : m.c !== "mix" ? Object.fromEntries(Object.keys(add).map((id) => [id, m.c as DayChoice])) : {};
    out[k] = { c: m.c as DayMark["c"], add, bc };
  }
  return out;
}

/** Bir günün işareti tek seçime indirilir: eserlerden en kötüsü (bir eser okunmadıysa o gün okunmadı sayılır) */
export function dayChoiceOf(mark: DayMark | undefined): DayChoice | null {
  if (!mark) return null;
  if (mark.c !== "mix") return mark.c;
  const v = Object.values(mark.bc);
  return !v.length ? null : v.includes("none") ? "none" : v.includes("min") ? "min" : "all";
}

type LogView = { pages: number; requiredPages: number; minPages: number; kefaret: number; unit?: ReadUnit | null; books: BookLog[] };
/** Haftalık kayıttan bir günün okuması, günlük kayıt biçiminde (günlük hedeflerle); o gün işaret yoksa null */
export function weekDayLog(log: { books: unknown; dayMarks?: unknown; unit?: ReadUnit | null } | null | undefined, dayKey: string): LogView | null {
  const mark = parseDayMarks(log?.dayMarks)[dayKey];
  if (!log || !mark || !Object.keys(mark.bc).length) return null;
  const books = parseBookLogs(log.books).map((b) => ({ ...b, target: Math.round(b.target / WEEK_DAYS), min: Math.round(b.min / WEEK_DAYS), pages: mark.bc[b.id] ? (mark.add[b.id] ?? 0) : null }));
  const sum = (f: (b: BookLog) => number) => books.reduce((s, b) => s + toPages(f(b), b.bab), 0);
  return { pages: logPages(books), requiredPages: sum((b) => b.target), minPages: sum((b) => b.min), kefaret: 0, unit: log.unit, books };
}
/** Haftalık grubun hafta içi gün kartında kurallar: günlük hedefler */
export const dayRulesFor = (group: GroupLike, member: { teamId: string | null }) => rulesFor({ ...group, periodType: "DAILY" }, member);

/**
 * Haftalık grupta kişinin 7 günlük çubuğu (g yeşil = günlük hedef, o turuncu = günlük alt sınır, r kırmızı, . boş).
 * Amaç: renklerin değer toplamı okunan sayfaya olabildiğince yakın (fazlası gösterilmez).
 * 1) Gün gün işaretler sırayla boyanır; bir günün fazlası sonraki günlere taşınır, haftayı aşan fazla önceki boşlukları doldurur.
 *    "Okumadım" işaretli gün boyanmaz.
 * 2) Okunan toplam işaretlerden fazlaysa (elle giriş / hesap günü butonu) önce hesap günü, sonra diğer boşluklar,
 *    en son işaretli günler yükseltilir; azsa aynı sırayla (sondan) düşürülür.
 * 3) Hafta tamamsa hepsi yeşil; hafta bitmeden kırmızı yok, bitince boş kalan günler kırmızı.
 */
export type WeekBarDay = { pages: number | null; none?: boolean };
export function weekBar(o: { days: WeekBarDay[]; total: number; target: number; min: number; closed: boolean; full: boolean }): string {
  const n = o.days.length;
  if (o.full) return "g".repeat(n);
  const T = o.target, M = Math.min(o.min, o.target);
  const eps = 1e-6;
  const val = new Array<number>(n).fill(0);
  const none = o.days.map((d) => !!d.none);
  const marked = o.days.map((d) => d.pages != null && !d.none);
  // Yükseltme / düşürme seçenekleri (değer farkı)
  const ups = (v: number) => (v === 0 ? [T, M] : v === M && T > M ? [T - M] : []);
  const up = (v: number, c: number) => (v === 0 ? (c === T ? T : M) : T);
  // 1) İşaretler ve fazlanın sonraki günlere taşınması
  let carry = 0;
  for (let i = 0; i < n; i++) {
    if (none[i]) continue;
    const avail = (o.days[i].pages ?? 0) + carry;
    if (T > 0 && avail + eps >= T) { val[i] = T; carry = avail - T; }
    else if (M > 0 && avail + eps >= M) { val[i] = M; carry = avail - M; }
    else carry = avail;
  }
  // Haftayı aşan fazla: önceki günler (sondan başa)
  for (let changed = true; changed && carry > eps; ) {
    changed = false;
    for (let i = n - 1; i >= 0 && carry > eps; i--) {
      if (none[i]) continue;
      const c = ups(val[i]).find((x) => x > 0 && x <= carry + eps);
      if (c != null) { val[i] = up(val[i], c); carry -= c; changed = true; }
    }
  }
  // 2) Okunan toplamla uzlaştırma. Sıra: hesap günü, diğer boşluklar, işaretli günler
  const last = n - 1;
  const blanks = Array.from({ length: last }, (_, i) => i).filter((i) => !marked[i] && !none[i]);
  const marks = Array.from({ length: last }, (_, i) => i).filter((i) => marked[i]);
  const addOrder = [...(none[last] ? [] : [last]), ...blanks, ...marks];
  const removeOrder = [...(none[last] ? [] : [last]), ...[...blanks].reverse(), ...[...marks].reverse()];
  let V = val.reduce((s, v) => s + v, 0);
  for (const d of removeOrder) {
    while (V > o.total + eps && val[d] > 0) {
      const opts = val[d] === T && T > M && M > 0 ? [T - M, T] : [val[d]];
      const c = opts.find((x) => V - x <= o.total + eps) ?? opts[opts.length - 1];
      val[d] = val[d] - c < eps ? 0 : val[d] - c;
      V -= c;
    }
  }
  // Önce boşluklar alt sınıra (turuncu), kalan olursa sırayla hedefe (yeşil)
  for (const d of addOrder) {
    if (val[d] === 0 && M > 0 && M <= o.total - V + eps) { val[d] = M; V += M; }
  }
  for (let changed = true; changed; ) {
    changed = false;
    for (const d of addOrder) {
      const c = ups(val[d]).find((x) => x > 0 && x <= o.total - V + eps);
      if (c != null) { val[d] = up(val[d], c); V += c; changed = true; }
    }
  }
  return val.map((v) => (v >= T - eps && T > 0 ? "g" : v > 0 ? "o" : o.closed ? "r" : ".")).join("");
}
