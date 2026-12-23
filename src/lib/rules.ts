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
 * Haftalık kaydın gün işaretleri: {"YYYY-MM-DD": {c, add, bc}}. add: o gün esere eklenen miktar,
 * bc: eser başına seçim; c: tüm eserler aynıysa o seçim, değilse "mix".
 */
export type DayChoice = "all" | "min" | "none";
/** Bugün yapılan işlem (geri almak için): ekleme ya da silme (silinen günün basışı ve düşen miktar) */
export type WeekOp = { t: "add" } | { t: "erase"; day?: string; e?: { c: DayChoice; add: Record<string, number> }; sub: Record<string, number> };
/** h: o günkü basışlar sırayla; u: o gün yapılan işlemler (son işlemi geri almak için) */
export type DayMark = { c: DayChoice | "mix"; add: Record<string, number>; bc: Record<string, DayChoice>; h?: { c: DayChoice; add: Record<string, number> }[]; u?: WeekOp[] };
export function parseDayMarks(v: unknown): Record<string, DayMark> {
  if (!v || typeof v !== "object" || Array.isArray(v)) return {};
  const out: Record<string, DayMark> = {};
  for (const [k, m] of Object.entries(v as Record<string, Partial<DayMark>>)) {
    if (!m || typeof m !== "object" || !["all", "min", "none", "mix"].includes(m.c as string)) continue;
    const add = m.add && typeof m.add === "object" ? m.add : {};
    // Eski kayıt (bc yok): tüm eserler aynı seçim
    const bc = m.bc && typeof m.bc === "object" ? m.bc : m.c !== "mix" ? Object.fromEntries(Object.keys(add).map((id) => [id, m.c as DayChoice])) : {};
    // Basış geçmişi yoksa (eski kayıt) eklemeler seçimlerine göre tek basış sayılır
    const h = Array.isArray(m.h)
      ? m.h.filter((e) => e && typeof e.add === "object" && ["all", "min"].includes(e.c))
      : (["all", "min"] as const).map((c) => ({ c, add: Object.fromEntries(Object.entries(add).filter(([id, n]) => n > 0 && bc[id] === c)) })).filter((e) => Object.keys(e.add).length);
    // İşlem listesi yoksa (eski kayıt) her basış bir ekleme sayılır
    const u: WeekOp[] = Array.isArray(m.u) ? m.u.filter((x) => x && (x.t === "add" || (x.t === "erase" && !!x.sub && typeof x.sub === "object"))) : h.map(() => ({ t: "add" }));
    out[k] = { c: m.c as DayMark["c"], add, bc, h, u };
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

/** Haftalık kartta (hesap gününden önce) bugünün eser başına işareti: işaretli eserde o gün eklenen miktar, değilse null */
export function todayBookPages(books: { id: string }[], mark: DayMark | undefined) {
  return books.map((b) => ({ id: b.id, pages: mark?.bc[b.id] ? (mark.add[b.id] ?? 0) : null }));
}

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
export function weekBar(o: { days: WeekBarDay[]; total: number; target: number; min: number; closed: boolean; full: boolean; atMin?: boolean }): string {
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
  // Haftalık alt sınıra ulaşıldıysa (her eser kendi alt sınırında) boş gün kalmaz
  if (o.atMin) for (let i = 0; i < n; i++) if (!none[i] && val[i] === 0) val[i] = M || T;
  return val.map((v) => (v >= T - eps && T > 0 ? "g" : v > 0 ? "o" : o.closed ? "r" : ".")).join("");
}
