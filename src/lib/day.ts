import "server-only";
import type { Group, Team } from "@prisma/client";
import { linkedGroupNames } from "./book-links";
import { getDb } from "./db";
import { BAB_PER_PAGE, dayChoiceOf, dayRulesFor, parseDayMarks, scorePages, weekBar, weekDayLog, categoryOf, isBabBook, kefaretStep, logPages, parseBookLogs, logPenalty, rulesFor, splitKefaret, teamTiers, toPages, type BookLog, type ReadUnit, type Tier } from "./rules";
import { activeBadges, type BadgeTag } from "./badges";
import { memberStreaks, streakTag } from "./history";
import { alignKey, cardPeriodFor, isWeekCard, isWeekdayCard, shiftDayKey } from "./schedule";

/** tier: ekip hiyerarşisi çerçevesi (gruba özel) */
export type DayPerson = { id: string; name: string; imageUrl: string | null; initial?: string; pages: number | null; required: number; unit?: ReadUnit; kefaret?: number; tier?: Tier; streak?: { n: number; full: boolean; w?: boolean }; badge?: BadgeTag };
/** Kişinin süren kefaret okuması (gün kartında "Kefaret" butonu) */
export type DayKefaret = {
  planId: string;
  dailyExtra: number;
  days: number;
  doneDays: number;
  discountTotal: number;
  earned: number;
  startDay: string;
  discountPercent: number;
  /** Kefaret okuması bildirilen günler (bugün dahil) */
  usedDays: string[];
  /** Esere düşen ek okuma (eser id → ek sayfa/dakika), sunucudaki dağıtım */
  shares?: Record<string, number>;
};
export type DayCard = {
  dayKey: string;
  start: string;
  deadline: string;
  open: boolean;
  /** okudu: hedef ve üstü · min: alt sınır–hedef arası · none: alt sınır altı / bildirmedi · pending: henüz bildirmedi (gün açık) */
  read: DayPerson[];
  min: DayPerson[];
  none: DayPerson[];
  pending: DayPerson[];
  me: {
    eligible: boolean;
    pages: number | null;
    target: number;
    min: number;
    /** Okuma hesabı: saat hesabında pages/target/min dakika */
    unit: ReadUnit;
    teamName: string | null;
    books: (BookLog & { linked?: string[] })[];
    /** Bu gün kefaret okuması bildirildi mi (ek sayfa) */
    kefaret: number;
    /** Süren kefaret planı (gün açık ve plan bu günü kapsıyorsa) */
    plan: DayKefaret | null;
    /** Butonlarda gösterilen ceza: alt sınırı okursa / okumazsa (TL) */
    fine: { min: number; none: number };
  } | null;
  /** Günün hasılatı (TL): kasanın o gün alacağı ceza. Gün kapandıysa yazılan cezalar; açıksa bildirmeyenler okumadı sayılarak. Haftalık grubun hafta içi kartında yok (ceza hafta sonunda) */
  penaltyTotal?: number;
  /** Kesinleşmiş mi (gün kapandı ve cezalar yazıldı) */
  penaltyFinal: boolean;
  /** Grup ayarında ayrıntı kapalı: read = bildirenler, pending = bildirmeyenler (sayfa ve durum gösterilmez) */
  simple?: boolean;
  /**
   * Haftalık grup: kişi sırasıyla her kişinin 7 günlük çubuğu ("g" günlük hedef, "o" alt sınır, "r" okumadı, "." boş).
   * Kartın üstündeki çubuk gün gün dizilir: her günde kişilerin o günkü parçaları sırayla.
   */
  weekBar?: string[];
  /** weekBar içinde kullanıcının kendi sırası (telefon kendi parçasını anında hesaplar) */
  weekBarMe?: number;
  /** Kullanıcının kimliği (listelerde kendini bulmak için) */
  meId?: string;
  /**
   * Haftalık kart (yalnızca haftanın son günü): hesap günü (0 = Pazar), kişinin günlük hedefi / alt sınırı, bugünkü seçimi.
   * Hedefler haftalıktır (günlük × 7) ve okunan sayfa elle de girilebilir. Hafta içi kartlarda yoktur (sıradan gün kartı).
   */
  weekly?: { weekDay: number; daysLeft: number; daily: number; dailyMin: number; today?: "all" | "min" | "none" | null;
    /** Eser eser 7 günün işareti (hesap günü son): eklenen miktar, null işaretsiz, -1 okumadım */
    marks?: Record<string, (number | null)[]> };
};

type Member = { userId: string; teamId: string | null; joinedAt: Date; user: { id: string; name: string; imageUrl: string | null; initial?: string } };

/** Eser eser 7 günün işareti: eklenen miktar, null işaretsiz, -1 okumadım */
function weekMarks(books: { id: string }[], dayMarks: unknown, weekKey: string) {
  const marks = parseDayMarks(dayMarks);
  const days = Array.from({ length: 7 }, (_, i) => marks[shiftDayKey(weekKey, i - 6)]);
  return Object.fromEntries(books.map((b) => [b.id, days.map((m) => (!m?.bc[b.id] ? null : m.bc[b.id] === "none" ? -1 : (m.add[b.id] ?? 0)))]));
}

/** Kişinin haftalık çubuğu: gün gün işaretler (sayfaya çevrilmiş), eser eser sınırlı okunan toplam, günlük hedef / alt sınır */
function memberWeekBar(r: ReturnType<typeof rulesFor>, log: { books: unknown; pages: number; dayMarks?: unknown } | undefined, target: number, min: number, score: number, weekKey: string, closed: boolean) {
  const logged = new Map(parseBookLogs(log?.books).map((b) => [b.id, b]));
  const marks = parseDayMarks(log?.dayMarks);
  const dayMarks = Array.from({ length: 7 }, (_, i) => marks[shiftDayKey(weekKey, i - 6)]);
  // Eser eser: her eser kendi günlük hedefi / alt sınırıyla boyanır (bir eserin fazlası diğerinin yerine sayılmaz).
  // Gün yeşil = tüm eserler günlük hedefinde; turuncu = tüm eserler en az alt sınırında; değilse boş (hafta bitince kırmızı)
  const books = r.books.length ? r.books : [{ id: "", targetPages: target, minPages: min }];
  const perBook = books.map((b) => {
    const lg = logged.get(b.id);
    const bt = lg?.target || b.targetPages;
    const bm = lg?.min ?? b.minPages;
    // Eser kaydı olmayan eski tek eserli bildirim: kaydın toplamı
    const pages = lg ? (lg.pages ?? 0) : books.length === 1 && log ? log.pages : 0;
    const days = dayMarks.map((m) => {
      const c = b.id ? m?.bc[b.id] : dayChoiceOf(m);
      if (!m || !c) return { pages: null };
      if (c === "none") return { pages: null, none: true };
      return { pages: b.id ? (m.add[b.id] ?? 0) : Object.values(m.add).reduce((x, y) => x + y, 0) };
    });
    return weekBar({ days, total: pages, target: bt / 7, min: bm / 7, closed: false, full: bt > 0 && pages >= bt });
  });
  const full = !!log && target > 0 && score >= target;
  return Array.from({ length: 7 }, (_, d) => {
    if (full || perBook.every((x) => x[d] === "g")) return "g";
    if (perBook.every((x) => x[d] === "g" || x[d] === "o")) return "o";
    return closed ? "r" : ".";
  }).join("");
}

/** Belirtilen günler için grubun okuma durumunu kategorilere ayırır (tek sorgu). */
export async function getDayCards(group: Group & { teams: Team[] }, members: Member[], dayKeys: string[], meId: string, now = new Date()) {
  const [logs, penalties] = dayKeys.length
    ? await Promise.all([
        getDb().readingLog.findMany({ where: { groupId: group.id, dayKey: { in: [...new Set([...dayKeys, ...dayKeys.map((k) => alignKey(k, group))])] } } }),
        getDb().penalty.groupBy({ by: ["dayKey"], where: { groupId: group.id, dayKey: { in: dayKeys }, status: { not: "WAIVED" } }, _sum: { amount: true } }),
      ])
    : [[], []];
  const written = new Map(penalties.map((p) => [p.dayKey, p._sum.amount ?? 0]));
  // Kullanıcının bu gruptaki eserleri başka gruplarla "aynı eser" olarak bağlı mı
  const linked = dayKeys.length && members.some((m) => m.userId === meId) ? await linkedGroupNames(meId, group.id) : new Map<string, string[]>();
  const byKey = new Map(logs.map((l) => [`${l.userId}:${l.dayKey}`, l]));
  const plan = dayKeys.length ? await getDb().kefaretPlan.findFirst({ where: { groupId: group.id, userId: meId, status: "ACTIVE" }, orderBy: { createdAt: "desc" } }) : null;
  const usedDays = plan ? (await getDb().readingLog.findMany({ where: { kefaretPlanId: plan.id, kefaret: { gt: 0 } }, select: { dayKey: true }, orderBy: { dayKey: "asc" } })).map((l) => l.dayKey) : [];
  const tiers = teamTiers(group);
  // Seri (gruba özel, ayarda açıksa): gün kartındaki isimlerin yanında
  const streaks = dayKeys.length && group.streaksEnabled ? await memberStreaks(group, members) : null;
  // Kişiye verilen rozet (ayarda açıksa, yalnızca grup üyelerine): isimlerin sol üstünde küçük
  const badges = dayKeys.length && group.badgesEnabled && members.some((m) => m.userId === meId) ? await activeBadges(group) : null;
  const cards: Record<string, DayCard> = {};
  // Çubuktaki sıra çağıran yerin sıralamasından bağımsız: gruba katılış zamanı, eşitse kullanıcı kimliği (yeni üye sona eklenir)
  const barOrder = [...members].sort((a, b) => a.joinedAt.getTime() - b.joinedAt.getTime() || a.userId.localeCompare(b.userId));
  for (const dayKey of dayKeys) {
    const p = cardPeriodFor(dayKey, group);
    // Haftalık grupta yalnızca son gün haftalık kart; diğer günler sıradan gün kartı (okuma, haftalık kayıttaki gün işareti)
    const weekCard = isWeekCard(dayKey, group);
    const weekday = isWeekdayCard(dayKey, group);
    const open = now >= p.start && now < p.deadline;
    const card: DayCard = { dayKey, start: p.start.toISOString(), deadline: p.deadline.toISOString(), open, read: [], min: [], none: [], pending: [], me: null, penaltyFinal: false };
    let projected = 0;
    const bars = new Map<string, string>();
    for (const m of members) {
      // O gün başlamadan katılmayanlara ceza yazılmaz ama okumalarını bildirebilirler
      const eligible = m.joinedAt <= p.start;
      const own = byKey.get(`${m.userId}:${dayKey}`);
      // Hafta içi kart: günlük düzenden kalan kayıt varsa o, yoksa haftalık kaydın o günkü işareti
      const log = weekday && !own ? weekDayLog(byKey.get(`${m.userId}:${alignKey(dayKey, group)}`), dayKey) : own;
      const r = weekday ? dayRulesFor(group, m) : rulesFor(group, m);
      const target = log?.requiredPages ?? r.targetPages;
      const min = log ? log.minPages : r.minPages;
      if (m.userId === meId && weekCard) {
        const mark = parseDayMarks(own?.dayMarks)[dayKey];
        card.weekly = { weekDay: group.weekDay, daysLeft: 0, daily: r.daily.target, dailyMin: r.daily.min, today: mark && mark.c !== "mix" ? mark.c : null, marks: weekMarks(r.books, own?.dayMarks, dayKey) };
      }
      if (m.userId === meId) {
        const logged = new Map(parseBookLogs(log?.books).map((b) => [b.id, b]));
        const books = r.books.map((b) => ({ id: b.id, title: b.title, target: b.targetPages, min: b.minPages, pages: logged.get(b.id)?.pages ?? null, linked: linked.get(b.id), ...(isBabBook(b.title, r.readUnit) ? { bab: true } : {}) }));
        // Eser bazında kaydı olmayan eski bildirimler tek esere yazılır
        if (log && !logged.size && books.length === 1) books[0].pages = log.pages;
        // Butona basılırsa yazılacak ceza. Haftalık kartta hafta içinde okunanlar durur (yalnızca bugünün eklemesi değişir)
        const todayAdd = weekCard ? parseDayMarks(own?.dayMarks)[dayKey]?.add : undefined;
        const before = (id: string) => (weekCard && own && !own.kefaret ? Math.max(0, (books.find((b) => b.id === id)?.pages ?? 0) - (todayAdd?.[id] ?? 0)) : 0);
        const fineAt = (pages: (b: (typeof books)[number]) => number) => {
          const at = books.map((b) => ({ id: b.id, title: b.title, target: b.target, min: b.min, pages: pages(b), ...(b.bab ? { bab: true } : {}) }));
          return logPenalty(r, { pages: logPages(at), requiredPages: target, minPages: min, books: at });
        };
        card.me = {
          eligible,
          pages: log?.pages ?? null,
          target,
          min,
          unit: log?.unit ?? r.readUnit,
          teamName: r.teamName,
          books,
          kefaret: log?.kefaret ?? 0,
          fine: weekday ? { min: 0, none: 0 } : { min: fineAt((b) => Math.max(b.min, before(b.id))), none: fineAt((b) => before(b.id)) },
          plan:
            plan && open && !weekday && dayKey >= plan.startDay
              ? {
                  planId: plan.id,
                  dailyExtra: plan.dailyExtra,
                  days: plan.days,
                  doneDays: plan.doneDays,
                  discountTotal: plan.discountTotal,
                  earned: plan.earned,
                  startDay: plan.startDay,
                  discountPercent: plan.discountPercent,
                  usedDays,
                  // Esere düşen ek okuma eserin biriminde (bab eserine bab: 1 sayfa = 5 bab)
                  shares: Object.fromEntries(splitKefaret(plan.dailyExtra, books.map((b) => toPages(b.target, b.bab)), kefaretStep(r.readUnit)).map((x, i) => [books[i].id, books[i].bab ? x * BAB_PER_PAGE : x])),
                }
              : null,
        };
      }
      // Günün hasılatı: bildirmeyen herkes "okumadı" sayılır (en kötü durum); okudukça düşer
      // Eser eser sınır: bir eserin fazlası diğerinin eksiğini kapatmaz
      const score = log ? scorePages(log) : 0;
      if (eligible) projected += logPenalty(r, log);
      // Haftalık çubuk: herkesin sabit yeri var (katılış sırası), o hafta dahil olmasa da yeri boş durur
      if (weekCard) bars.set(m.userId, memberWeekBar(r, own, target, min, log ? scorePages(log) : 0, dayKey, !open));
      if (!eligible && !log) continue;
      const tier = m.teamId ? tiers.get(m.teamId) : undefined;
      const streak = streakTag(streaks?.get(m.userId));
      const badge = badges?.get(m.userId);
      // Saat hesabıyla okuyanın sayfası dakikadır (yalnızca o durumda gönderilir)
      const unit = log?.unit ?? r.readUnit;
      const person = { id: m.user.id, name: m.user.name, imageUrl: m.user.imageUrl, initial: m.user.initial, pages: log?.pages ?? null, required: target, ...(unit === "MINUTES" ? { unit } : {}), ...(log?.kefaret ? { kefaret: log.kefaret } : {}), ...(tier ? { tier } : {}), ...(streak ? { streak } : {}), ...(badge ? { badge } : {}) };
      const cat = log ? categoryOf(score, { targetPages: target, minPages: min }) : null;
      if (weekCard) {
        // Haftalık sonuç: her eser kendi alt sınırına / hedefine ulaşınca Okudu (alt sınır / tam); hafta bitmeden ulaşamayan bekleniyor
        if (open && (!cat || cat === "none")) card.pending.push(person);
        else card[cat ?? "none"].push(person);
      } else if (!cat) (open ? card.pending : card.none).push(person);
      else card[cat].push(person);
    }
    if (bars.size) {
      card.weekBar = barOrder.map((m) => bars.get(m.userId) ?? ".......");
      const i = barOrder.findIndex((m) => m.userId === meId);
      if (i >= 0) Object.assign(card, { weekBarMe: i, meId });
    }
    // Ceza hesabı yapılmış günlerde (lastSettledDay) yazılan cezalar esas alınır
    card.penaltyFinal = !open && (written.has(dayKey) || (!!group.lastSettledDay && group.lastSettledDay >= dayKey));
    if (!weekday) card.penaltyTotal = card.penaltyFinal ? (written.get(dayKey) ?? 0) : projected;
    // Ayrıntı kapalıysa kimin ne okuduğu gönderilmez: yalnızca bildirdi / bildirmedi
    if (group.dayDetails === false) {
      const hide = (p: DayPerson): DayPerson => ({ id: p.id, name: p.name, imageUrl: p.imageUrl, initial: p.initial, pages: null, required: p.required, ...(p.tier ? { tier: p.tier } : {}), ...(p.streak ? { streak: p.streak } : {}), ...(p.badge ? { badge: p.badge } : {}) });
      const reported = [...card.read, ...card.min, ...card.none.filter((p) => p.pages != null)].map(hide);
      const notReported = [...card.pending, ...card.none.filter((p) => p.pages == null)].map(hide);
      Object.assign(card, { read: reported, min: [], none: [], pending: notReported, simple: true });
    }
    // Üye olmayan (önizleme) için de haftalık olduğu bilinsin
    if (weekCard && !card.weekly) card.weekly = { weekDay: group.weekDay, daysLeft: 0, daily: 0, dailyMin: 0 };
    cards[dayKey] = card;
  }
  return cards;
}
