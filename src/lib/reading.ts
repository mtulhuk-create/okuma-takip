import type { Group, Team } from "@prisma/client";
import { after } from "next/server";
import { propagateLinkedBooks } from "./book-links";
import { getDb } from "./db";
import { authorBadge } from "./author-badge";
import { fcmEnabled, pushData } from "./fcm";
import { shownName } from "./names";
import { notifyUsers } from "./notify";
import { ALL_BOOKS_ID, BAB_PER_PAGE, dayRulesFor, weekDayLog, MINUTE_STEP, formatAmount, isBabBook, kefaretStep, logPages, parseBookLogs, penaltyFor, rulesFor, parseDayMarks, scorePages, splitKefaret, toPages, WEEK_DAYS, type BookLog, type ReadUnit } from "./rules";
import { alignKey, cardPeriodFor, isWeekdayCard, isWeekly, openCardPeriod, periodFor, readingDay } from "./schedule";
import { applyWeekPress, type WeekPress } from "./week-press";

/** all/min/none: tüm eserler için · pages: toplam sayfa (eserlere sırayla dağıtılır) · book: tek eser */
export type ReportChoice = "all" | "min" | "none" | "pages" | "kefaret";
/** toggle: aynı seçim tekrar gönderilirse bildirimi geri al (beklemeye dön) */
export type ReportInput = {
  choice: ReportChoice;
  pages?: number;
  bookId?: string;
  bookChoice?: "read" | "min" | "none";
  /** choice "pages" ile: eser eser girilen miktar (eserin biriminde; bab eserinde bab). Haftalık kartın elle girişi */
  bookPages?: Record<string, number>;
  toggle?: boolean;
  /** Çevrimdışı yapılan işlem: işlemin yapıldığı an ve gün (internet gelince gönderilir) */
  at?: Date;
  dayKey?: string;
};

/**
 * Bir işaretlemenin kısa anlatımı (bildirimlerde): okudu / alt sınırı okudu / okumadı + sayfa.
 * Grupta gün kartı ayrıntısı kapalıysa yalnızca "bildirimini yaptı" denir.
 */
export function markLabel(log: { pages: number; requiredPages: number; minPages: number; kefaret: number; unit?: ReadUnit | null; books?: unknown }, details: boolean) {
  if (!details) return "📖 Bildirimini yaptı";
  const f = formatAmount(log.pages, log.unit);
  const score = scorePages(log);
  if (log.kefaret > 0) return `📗 Kefaret okuması yaptı · ${f}`;
  if (score >= log.requiredPages && log.pages > 0) return `✅ Okudu · ${f}`;
  if (log.pages === 0) return "❌ Okumadı";
  return score >= log.minPages ? `☑️ Alt sınırı okudu · ${f}` : `📖 ${f} okudu`;
}

type MarkLog = Parameters<typeof markLabel>[0] & { id: string; updatedAt: Date; books: unknown; dayMarks?: unknown };

/** Kartın gösterdiği kayıt: haftalık grubun hafta içi kartında o günün işareti, diğerlerinde kaydın kendisi */
const cardLog = <T extends { books: unknown; dayMarks?: unknown; unit?: ReadUnit | null }>(group: Parameters<typeof isWeekdayCard>[1], dayKey: string, log: T | null) => (log && isWeekdayCard(dayKey, group) ? weekDayLog(log, dayKey) : log);

/** Sabit karttaki seçili butonlar için eser başına sayfa. "*": eski telefonların "Tüm eserler" satırı (toplam, sayfa olarak) */
function cardBooks(log: { books: unknown; pages: number } | null) {
  const books = parseBookLogs(log?.books).map((b) => ({ id: b.id, pages: b.pages }));
  return !log || books.length < 2 ? books : [...books, { id: ALL_BOOKS_ID, pages: books.every((b) => b.pages == null) ? null : log.pages }];
}

/**
 * İşaretleme yapılınca (ya da geri alınınca), yanıttan sonra arka planda:
 * - diğer okuyuculara bildirim: "Ad: Okudu · 50 sf" (tarayıcı + telefondaki uygulama)
 * - herkesin telefonundaki sabit gün kartı anında güncellenir (kaç kişi okudu çubuğu)
 * - işaretleyenin diğer cihazlarında o günün hatırlatmaları iptal edilir, kartı güncellenir
 * log null: bildirim geri alındı (yalnızca kartlar güncellenir).
 */
function notifyMark(group: Group & { teams: Team[] }, userId: string, dayKey: string, log: MarkLog | null) {
  const run = async () => {
    const db = getDb();
    const [user, members] = await Promise.all([
      db.user.findUnique({ where: { id: userId }, select: { name: true, accountName: true } }),
      db.groupMember.findMany({ where: { groupId: group.id, status: "ACTIVE" }, include: { user: { select: { id: true, name: true, accountName: true, imageUrl: true } } } }),
    ]);
    if (!user) return;
    const others = members.filter((m) => m.userId !== userId).map((m) => m.userId);
    const name = shownName(user, group.nameDisplay);
    const jobs: Promise<unknown>[] = [];
    let today: string | null = null;
    // Üyelere bildirim ayrı: kısa bir bekleme sonrası yalnızca son ve nihai durum gider (notifyMembersLater)
    if (log && others.length) jobs.push(notifyMembersLater(group, userId, dayKey, log, name, others));
    if (fcmEnabled()) {
      // Sabit gün kartı: gruptaki herkesin kartındaki çubuk ve sayılar
      const { getDayCards } = await import("./day");
      const card = (await getDayCards(group, members.map((m) => ({ ...m, user: { ...m.user, name: shownName(m.user, group.nameDisplay) } })), [dayKey], userId))[dayKey];
      if (card) {
        const kef = card.read.filter((p) => p.kefaret).length;
        const seg = { kef, read: card.read.length - kef, min: card.min.length, none: card.none.length, pending: card.pending.length };
        if (card.weekly) today = card.weekly.today ?? "";
        jobs.push(
          pushData(members.map((m) => m.userId), { type: "card", groupId: group.id, dayKey, ...(card.weekly ? { bars: JSON.stringify(card.weekBar ?? []) } : {}), seg: JSON.stringify(seg), done: String(card.read.length + card.min.length), total: String(seg.kef + seg.read + seg.min + seg.none + seg.pending), kefCount: String(kef) }),
        );
      }
      // İşaretleyenin kendi cihazları: hatırlatmalar iptal, kartındaki seçili butonlar güncel
      // "*": eski telefonların "Tüm eserler" satırı (günün toplam sayfası)
      const view = cardLog(group, dayKey, log);
      const books = cardBooks(view);
      // Haftalık kartta hatırlatmalar yalnızca hafta tamamlanınca iptal edilir
      const done = !!log && !!view && (!isWeekly(group) || isWeekdayCard(dayKey, group) || log.kefaret > 0 || scorePages(log) >= log.requiredPages);
      jobs.push(pushData([userId], { type: "reported", groupId: group.id, dayKey, reported: done ? "1" : "0", books: JSON.stringify(books), kefaretOn: log && log.kefaret > 0 ? "1" : "0", ...(today != null ? { today } : {}) }));
    }
    await Promise.allSettled(jobs);
  };
  try {
    after(() => run().catch((e) => console.error("işaretleme bildirimi", e)));
  } catch {
    // İstek dışında çağrıldıysa (test, cron) bildirim atlanır
  }
}

/** Üyelere okuma bildirimi gitmeden önceki bekleme: yanlışlıkla basma / geri alma üyeleri meşgul etmesin */
export const MARK_NOTIFY_DELAY_MS = 25_000;

/** Üyelere bildirilecek nihai durum mu: tüm eserler bildirildi ve hedef / alt sınır okundu ya da kefaret */
export function isFinalMark(l: { pages: number; minPages: number; kefaret: number; books: unknown }) {
  if (parseBookLogs(l.books).some((b) => b.pages == null)) return false;
  return l.kefaret > 0 || (l.pages > 0 && scorePages({ ...l, requiredPages: Infinity }) >= l.minPages);
}

/**
 * Üyelere "Ad: Okudu · 50 sf" bildirimi. Hemen gitmez: bekleme sonunda kayıt hâlâ aynıysa (arada yeni basış,
 * geri alma yoksa) ve kişi günün nihai durumuna ulaştıysa (tüm eserler bildirildi; hedef, alt sınır ya da kefaret) gider.
 * Okumadı ve yarım (eser eser) işaretlemeler üyelere bildirilmez.
 */
async function notifyMembersLater(group: Group & { teams: Team[] }, userId: string, dayKey: string, log: MarkLog, name: string, others: string[]) {
  await new Promise((r) => setTimeout(r, MARK_NOTIFY_DELAY_MS));
  const db = getDb();
  const cur = await db.readingLog.findUnique({ where: { groupId_userId_dayKey: { groupId: group.id, userId, dayKey: alignKey(dayKey, group) } } });
  if (!cur || cur.id !== log.id || cur.updatedAt.getTime() !== log.updatedAt.getTime()) return; // geri alındı ya da sonra değişti
  const view = cardLog(group, dayKey, cur);
  if (!view || !isFinalMark(view)) return; // eserlerin hepsi bildirilmedi ya da okumadı / alt sınırın altı
  const label = markLabel(view, group.dayDetails);
  const jobs: Promise<unknown>[] = [notifyUsers(others, { title: `📖 ${group.name}`, body: `${name}: ${label}`, url: `/gruplar/${group.id}`, tag: `mark-${group.id}-${userId}`, renotify: true }, { push: true })];
  if (fcmEnabled()) {
    // Kimlik, mesaj akışındaki (aralıklı kontrol) kimlikle aynı: telefonda iki kez gösterilmez
    const badge = await authorBadge(group.id, userId).catch(() => null);
    jobs.push(pushData(others, { type: "msg", id: `mark-${cur.id}-${cur.updatedAt.getTime()}`, groupId: group.id, groupName: group.name, author: name, text: label, createdAt: cur.updatedAt.toISOString(), ...(badge ?? {}) }));
  }
  await Promise.allSettled(jobs);
}

/** Çevrimdışı işlemler gün kapandıktan en fazla bu kadar sonra kabul edilir */
export const OFFLINE_GRACE_MS = 72 * 3_600_000;

/** Üyenin bugünkü (açık) okuma gününe bildirim yapması. */
export async function submitReading(userId: string, groupId: string, input: ReportInput, expectedDayKey?: string) {
  const db = getDb();
  const member = await db.groupMember.findUnique({
    where: { groupId_userId: { groupId, userId } },
    include: { group: { include: { teams: true } } },
  });
  if (!member || member.status !== "ACTIVE") throw new Error("Bu grubun aktif üyesi değilsiniz");
  const now = new Date();
  const weekly = isWeekly(member.group);
  let period = openCardPeriod(now, member.group);
  let late = false;
  // İnternetsizken yapılan işlem: işlemin yapıldığı an o kartın süresi içindeyse, kart kapanmış olsa da kabul edilir
  if (input.at && input.dayKey && (!period || period.dayKey !== input.dayKey)) {
    const at = input.at.getTime();
    // Haftalık grupta gün, işlem anından bulunur (eski uygulamalar haftanın anahtarını gönderir)
    const p = cardPeriodFor(weekly && alignKey(input.dayKey, member.group) === input.dayKey ? readingDay(input.at, member.group) : input.dayKey, member.group);
    if (alignKey(p.dayKey, member.group) === alignKey(input.dayKey, member.group) && at >= p.start.getTime() && at < p.deadline.getTime() && at <= now.getTime() + 5 * 60_000 && now.getTime() - p.deadline.getTime() <= OFFLINE_GRACE_MS) {
      period = p;
      late = now >= periodFor(alignKey(p.dayKey, member.group), member.group).deadline;
    } else throw new Error("Bu işlem okuma günü bittikten sonra yapılmış; kaydedilemedi");
  }
  if (!period) throw new Error("Bugünün bildirim süresi doldu. Yeni okuma günü başlayınca bildirebilirsiniz.");
  /** Kaydın anahtarı: haftalık grupta haftanın hesap günü */
  const logKey = alignKey(period.dayKey, member.group);
  if (expectedDayKey && expectedDayKey !== period.dayKey && expectedDayKey !== logKey) throw new Error("Bu bildirimin süresi geçmiş");
  const rules = rulesFor(member.group, member);
  // Haftalık grubun hafta içi kartı: sıradan gün kartı gibi çalışır, okuma haftalık kayda günün işareti olarak eklenir
  const weekday = isWeekdayCard(period.dayKey, member.group);
  const shown = weekday ? dayRulesFor(member.group, member) : rules;

  const existing = await db.readingLog.findUnique({ where: { groupId_userId_dayKey: { groupId, userId, dayKey: logKey } } });
  const prev = new Map(parseBookLogs(existing?.books).map((b) => [b.id, b.pages]));
  let books: BookLog[] = rules.books.map((b) => ({ id: b.id, title: b.title, target: b.targetPages, min: b.minPages, pages: prev.get(b.id) ?? null, ...(isBabBook(b.title, rules.readUnit) ? { bab: true } : {}) }));

  const before = books.map((b) => b.pages);
  const weekBook = !!input.bookId && !!input.bookChoice;
  if (weekly && (input.choice !== "kefaret" || weekBook)) {
    if (weekBook && !books.some((b) => b.id === input.bookId)) throw new Error("Eser bulunamadı");
    let press: WeekPress;
    if (weekBook) press = { want: input.bookChoice === "read" ? "all" : input.bookChoice!, bookId: input.bookId, canUndo: input.toggle };
    else if (input.choice === "all" || input.choice === "min" || input.choice === "none") press = { want: input.choice, canUndo: input.toggle };
    else {
      const k = weekday ? WEEK_DAYS : 1;
      const typed = enteredPages(books.map((b) => ({ ...b, target: Math.round(b.target / k), pages: null })), input, shown.readUnit);
      press = { set: Object.fromEntries(typed.filter((b) => b.pages != null).map((b) => [b.id, b.pages!])) };
    }
    // Kefaret okunmuşken başka seçim yapılırsa kefaretin yazdığı toplam değil, hafta içi işaretler esas alınır
    const marks0 = parseDayMarks(existing?.dayMarks);
    if (existing?.kefaretPlanId) books = books.map((b) => ({ ...b, pages: Object.values(marks0).reduce((n, m) => n + (m.add[b.id] ?? 0), 0) }));
    const applied = applyWeekPress({ books, marks: marks0, localDay: period.dayKey, lastDay: !weekday, press });
    books = applied.books;
    const marks = applied.marks;
    // Hiç işaret ve okuma kalmadıysa haftalık kayıt silinir (beklemede)
    if (!Object.keys(marks).length && books.every((b) => !b.pages)) {
      if (existing) await db.readingLog.delete({ where: { id: existing.id } });
      if (late) await fixSettledPenalty(member.group, member, logKey, 0, 0, rules);
      else notifyMark(member.group, userId, period.dayKey, null);
      return { log: null, period, member, rules: shown, undone: true as const };
    }
    const snapshot = { pages: logPages(books), requiredPages: rules.targetPages, minPages: rules.minPages, unit: rules.readUnit, books, dayMarks: marks, kefaret: 0, kefaretPlanId: null };
    const log = await db.readingLog.upsert({
      where: { groupId_userId_dayKey: { groupId, userId, dayKey: logKey } },
      create: { groupId, userId, dayKey: logKey, ...snapshot },
      update: snapshot,
    });
    // Hafta kapandıktan sonra gelen çevrimdışı işlem: yazılmış cezayı düzelt
    if (late) await fixSettledPenalty(member.group, member, logKey, log.pages, scorePages(log), { ...rules, targetPages: log.requiredPages, minPages: log.minPages });
    else {
      if (!weekday) await propagateLinkedBooks(userId, groupId, books, rules.readUnit, true).catch(() => {});
      notifyMark(member.group, userId, period.dayKey, log);
    }
    const view = weekday ? weekDayLog(log, period.dayKey) : log;
    // Hafta içi kartında günün işareti kalktıysa (önceki günlerin okuması durur) bildirim geri alınmış sayılır
    return view ? { log: view, period, member, rules: shown, undone: false as const } : { log: null, period, member, rules: shown, undone: true as const };
  }
  if (weekday) throw new Error("Kefaret okuması haftanın son gününde bildirilir");
  // Kefaret okuması: tüm eserler hedefinde + plandaki ek sayfa (eserlere hedefleri oranında dağıtılır)
  let kefaret = { extra: 0, planId: null as string | null };
  if (input.choice === "kefaret" && !input.bookId) {
    const plan = await db.kefaretPlan.findFirst({ where: { groupId, userId, status: "ACTIVE", startDay: { lte: period.dayKey } }, orderBy: { createdAt: "desc" } });
    if (!plan) throw new Error("Süren bir kefaret okuman yok");
    // Aynı butona tekrar basıldı: kefaret bildirimi geri alınır
    if (input.toggle && existing?.kefaretPlanId === plan.id) {
      const marks = parseDayMarks(existing.dayMarks);
      if (weekly && Object.keys(marks).length) {
        // Haftalık: kefaret kalkar, hafta içi günlerde işaretlenen okumalar durur
        const back = books.map((b) => ({ ...b, pages: Object.values(marks).reduce((n, m) => n + (m.add[b.id] ?? 0), 0) }));
        const log = await db.readingLog.update({ where: { id: existing.id }, data: { pages: logPages(back), books: back, kefaret: 0, kefaretPlanId: null } });
        if (late) await fixSettledPenalty(member.group, member, period.dayKey, log.pages, scorePages(log), rules);
        else notifyMark(member.group, userId, period.dayKey, log);
        return { log: null, period, member, rules, undone: true as const };
      }
      await db.readingLog.delete({ where: { id: existing.id } });
      if (late) await fixSettledPenalty(member.group, member, period.dayKey, 0, 0, rules);
      return { log: null, period, member, rules, undone: true as const };
    }
    kefaret = { extra: plan.dailyExtra, planId: plan.id };
    // Her esere en az 5 sayfa (saat hesabında 15 dk), kalanı hedefleri oranında; paylar adımın katı
    // Paylar sayfa olarak bölünür; bab eserine bab olarak (1 sayfa = 5 bab) eklenir
    const shares = splitKefaret(plan.dailyExtra, books.map((b) => toPages(b.target, b.bab)), kefaretStep(rules.readUnit));
    books = books.map((b, i) => ({ ...b, pages: b.target + (b.bab ? shares[i] * BAB_PER_PAGE : shares[i]) }));
  } else if (input.bookId) {
    const book = books.find((b) => b.id === input.bookId);
    if (!book) throw new Error("Eser bulunamadı");
    const next = input.bookChoice === "read" ? book.target : input.bookChoice === "min" ? book.min : 0;
    // Aynı butona tekrar basıldı: bu eserin bildirimi geri alınır
    book.pages = input.toggle && book.pages === next ? null : next;
  } else if (input.choice === "all") books = books.map((b) => ({ ...b, pages: b.target }));
  else if (input.choice === "min") books = books.map((b) => ({ ...b, pages: b.min }));
  else if (input.choice === "none") books = books.map((b) => ({ ...b, pages: 0 }));
  else books = enteredPages(books, input, rules.readUnit);

  // Tümü için aynı seçim tekrar gönderildiyse (ya da hiçbir eser bildirimi kalmadıysa) bugünkü bildirim silinir: beklemede
  const unchanged = !input.bookId && !kefaret.planId && !existing?.kefaretPlanId && books.every((b, i) => b.pages === before[i]);
  if ((input.toggle && unchanged && existing) || (existing && books.every((b) => b.pages == null))) {
    await db.readingLog.delete({ where: { id: existing.id } });
    if (late) await fixSettledPenalty(member.group, member, period.dayKey, 0, 0, rules);
    else notifyMark(member.group, userId, period.dayKey, null);
    return { log: null, period, member, rules, undone: true as const };
  }

  const snapshot = {
    pages: logPages(books),
    requiredPages: rules.targetPages,
    minPages: rules.minPages,
    unit: rules.readUnit,
    books,
    kefaret: kefaret.extra,
    kefaretPlanId: kefaret.planId,
  };
  const log = await db.readingLog.upsert({
    where: { groupId_userId_dayKey: { groupId, userId, dayKey: period.dayKey } },
    create: { groupId, userId, dayKey: period.dayKey, ...snapshot },
    update: snapshot,
  });
  // Gün kapandıktan sonra gelen çevrimdışı işlem: yazılmış cezayı yeni bildirime göre düzelt
  if (late) await fixSettledPenalty(member.group, member, period.dayKey, log.pages, scorePages(log), { ...rules, targetPages: log.requiredPages, minPages: log.minPages });
  // Diğer gruplarda "aynı eser" olarak bağlanan kitaplar da işaretlenir (orada hedef kadar)
  else await propagateLinkedBooks(userId, groupId, books, rules.readUnit, rules.weekly).catch(() => {});
  // Gün kapandıktan sonra gelen (çevrimdışı) işlemler bildirilmez
  if (!late) notifyMark(member.group, userId, period.dayKey, log);
  return { log, period, member, rules, undone: false as const };
}

/** Elle girilen miktar: eser eser (bookPages) ya da toplam (eserlere hedefleri kadar sırayla dağıtılır) */
function enteredPages(books: BookLog[], input: Pick<ReportInput, "pages" | "bookPages">, unit: ReadUnit): BookLog[] {
  if (input.bookPages) {
    const max = unit === "MINUTES" ? 1440 * 7 : 5000 * 7;
    return books.map((b) => {
      const raw = input.bookPages![b.id];
      if (raw == null) return b;
      const v = Math.floor(Number(raw));
      if (!Number.isFinite(v) || v < 0 || v > (b.bab ? max * BAB_PER_PAGE : max)) throw new Error(`${b.title}: geçerli bir miktar girin`);
      return { ...b, pages: v };
    });
  }
  let left = Math.floor(Number(input.pages));
  if (unit === "MINUTES") {
    // Saat hesabı: 15 dakikalık adımlar
    if (!Number.isFinite(left) || left < 0 || left > 1440 || left % MINUTE_STEP) throw new Error("Süreyi 15 dakikanın katı olarak girin (15, 30, 45, 1 saat…)");
  } else if (!Number.isFinite(left) || left < 0 || left > 5000) throw new Error("Geçerli bir sayfa sayısı girin");
  // Bab eserine bab olarak (1 sayfa = 5 bab)
  return books.map((b, i) => {
    const p = i === books.length - 1 ? left : Math.min(left, toPages(b.target, b.bab));
    left -= p;
    return { ...b, pages: b.bab ? p * BAB_PER_PAGE : p };
  });
}

/**
 * Gün kapandıktan sonra (çevrimdışı) gelen bildirimle, o gün için yazılmış ödenmemiş cezayı düzeltir:
 * ceza gerekmiyorsa kaldırılır, tutar değiştiyse güncellenir. Vadeye bağlanmış ya da ödenmiş cezaya dokunulmaz.
 */
async function fixSettledPenalty(
  group: { id: string; lastSettledDay: string | null },
  member: { userId: string; joinedAt: Date },
  dayKey: string,
  pages: number,
  score: number,
  rules: Parameters<typeof penaltyFor>[0],
) {
  const db = getDb();
  const pen = await db.penalty.findUnique({ where: { groupId_userId_dayKey: { groupId: group.id, userId: member.userId, dayKey } } });
  if (!pen || pen.status !== "UNPAID") return;
  const amount = penaltyFor(rules, score);
  if (amount <= 0) await db.penalty.delete({ where: { id: pen.id } });
  else if (amount !== pen.amount) await db.penalty.update({ where: { id: pen.id }, data: { amount, pagesRead: pages } });
}
