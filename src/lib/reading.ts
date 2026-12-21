import type { Group, Team } from "@prisma/client";
import { after } from "next/server";
import { propagateLinkedBooks } from "./book-links";
import { getDb } from "./db";
import { authorBadge } from "./author-badge";
import { fcmEnabled, pushData } from "./fcm";
import { shownName } from "./names";
import { notifyUsers } from "./notify";
import { ALL_BOOKS_ID, BAB_PER_PAGE, MINUTE_STEP, formatAmount, isBabBook, kefaretStep, logPages, parseBookLogs, penaltyFor, rulesFor, parseDayMarks, scorePages, splitKefaret, todayBookPages, toPages, WEEK_DAYS, type BookLog, type DayChoice, type DayMark, type ReadUnit } from "./rules";
import { openPeriod, periodFor, readingDay } from "./schedule";

/** all/min/none: tüm eserler için · pages: toplam sayfa (eserlere sırayla dağıtılır) · book: tek eser */
export type ReportChoice = "all" | "min" | "none" | "pages" | "kefaret";
/** toggle: aynı seçim tekrar gönderilirse bildirimi geri al (beklemeye dön) */
export type ReportInput = {
  choice: ReportChoice;
  pages?: number;
  bookId?: string;
  bookChoice?: "read" | "min" | "none";
  /** choice "pages" ile: eser eser girilen miktar (eserin biriminde; bab eserinde bab). Haftalık kartın ± girişi */
  bookPages?: Record<string, number>;
  toggle?: boolean;
  /**
   * Haftalık gün modu (güncel uygulama): Okudum / Alt sınır her basışta günlük miktarı ekler; geri alma "undo" ile
   * (bugünkü son basış). Gönderilmezse eski davranış: aynı seçim tekrar = geri al (sabit bildirim kartı, eski sürümler)
   */
  stack?: boolean;
  /** Haftalık: bugünkü son basışı geri al */
  undo?: boolean;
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

/**
 * Sabit karttaki seçili butonlar için eser başına sayfa. Haftalık grupta hesap gününden önce kart bugünün
 * okumasını gösterir (bugün eklenen miktar); hesap günü ve günlük grupta kaydın kendisi.
 * "*": eski telefonların "Tüm eserler" satırı (toplam, sayfa olarak).
 */
export function cardBooks(group: { periodType?: string | null; tzOffset: number; deadlineMinute: number }, dayKey: string, log: { books: unknown; pages: number; dayMarks?: unknown } | null, now = new Date()) {
  const logged = parseBookLogs(log?.books);
  const localDay = readingDay(now, group);
  const dayMode = group.periodType === "WEEKLY" && localDay < dayKey;
  const books = dayMode ? todayBookPages(logged, parseDayMarks(log?.dayMarks)[localDay]) : logged.map((b) => ({ id: b.id, pages: b.pages }));
  if (!log || logged.length < 2) return books;
  const total = dayMode ? books.reduce((s, b, i) => s + toPages(b.pages ?? 0, logged[i].bab), 0) : log.pages;
  return [...books, { id: ALL_BOOKS_ID, pages: dayMode && books.every((b) => b.pages == null) ? null : total }];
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
    // Üyelere bildirim ayrı: kısa bir bekleme sonrası yalnızca son ve nihai durum gider (notifyMembersLater)
    if (log && others.length) jobs.push(notifyMembersLater(group, userId, dayKey, log, name, others));
    if (fcmEnabled()) {
      // Sabit gün kartı: gruptaki herkesin kartındaki çubuk ve sayılar
      const { getDayCards } = await import("./day");
      const card = (await getDayCards(group, members.map((m) => ({ ...m, user: { ...m.user, name: shownName(m.user, group.nameDisplay) } })), [dayKey], userId))[dayKey];
      if (card) {
        const kef = card.read.filter((p) => p.kefaret).length;
        const seg = { kef, read: card.read.length - kef, min: card.min.length, none: card.none.length, pending: card.pending.length };
        jobs.push(
          pushData(members.map((m) => m.userId), { type: "card", groupId: group.id, dayKey, seg: JSON.stringify(seg), done: String(card.read.length + card.min.length), total: String(seg.kef + seg.read + seg.min + seg.none + seg.pending), kefCount: String(kef) }),
        );
      }
      // İşaretleyenin kendi cihazları: hatırlatmalar iptal, kartındaki seçili butonlar güncel
      // "*": eski telefonların "Tüm eserler" satırı (günün toplam sayfası)
      const books = cardBooks(group, dayKey, log);
      // Haftalıkta hatırlatmalar yalnızca hafta tamamlanınca iptal edilir
      const done = !!log && (group.periodType !== "WEEKLY" || log.kefaret > 0 || scorePages(log) >= log.requiredPages);
      jobs.push(pushData([userId], { type: "reported", groupId: group.id, dayKey, reported: done ? "1" : "0", books: JSON.stringify(books), kefaretOn: log && log.kefaret > 0 ? "1" : "0" }));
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
  const cur = await db.readingLog.findUnique({ where: { groupId_userId_dayKey: { groupId: group.id, userId, dayKey } } });
  if (!cur || cur.id !== log.id || cur.updatedAt.getTime() !== log.updatedAt.getTime()) return; // geri alındı ya da sonra değişti
  if (!isFinalMark(cur)) return; // eserlerin hepsi bildirilmedi ya da okumadı / alt sınırın altı
  const label = markLabel(cur, group.dayDetails);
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
  let period = openPeriod(now, member.group);
  let late = false;
  // İnternetsizken yapılan işlem: işlemin yapıldığı an o günün süresi içindeyse, gün kapanmış olsa da kabul edilir
  if (input.at && input.dayKey && (!period || period.dayKey !== input.dayKey)) {
    const p = periodFor(input.dayKey, member.group);
    const at = input.at.getTime();
    if (at >= p.start.getTime() && at < p.deadline.getTime() && at <= now.getTime() + 5 * 60_000 && now.getTime() - p.deadline.getTime() <= OFFLINE_GRACE_MS) {
      period = p;
      late = now >= p.deadline;
    } else throw new Error("Bu işlem okuma günü bittikten sonra yapılmış; kaydedilemedi");
  }
  if (!period) throw new Error("Bugünün bildirim süresi doldu. Yeni okuma günü başlayınca bildirebilirsiniz.");
  if (expectedDayKey && expectedDayKey !== period.dayKey) throw new Error("Bu bildirimin süresi geçmiş");
  const rules = rulesFor(member.group, member);
  if (input.undo && !rules.weekly) throw new Error("Geri alma yalnızca haftalık kartta");

  const existing = await db.readingLog.findUnique({ where: { groupId_userId_dayKey: { groupId, userId, dayKey: period.dayKey } } });
  const prev = new Map(parseBookLogs(existing?.books).map((b) => [b.id, b.pages]));
  let books: BookLog[] = rules.books.map((b) => ({ id: b.id, title: b.title, target: b.targetPages, min: b.minPages, pages: prev.get(b.id) ?? null, ...(isBabBook(b.title, rules.readUnit) ? { bab: true } : {}) }));

  const before = books.map((b) => b.pages);
  // Haftalık grupta hesap gününden önce Okudum / Alt sınır / Okumadım o günün okumasıdır: eserlere günlük hedef
  // (alt sınır) eklenir; aynı gün tekrar basılırsa geri alınır, başka butona basılırsa o günün eklemesi değişir.
  // Hesap günü basılırsa haftanın tamamı dolar (eksik kalan fark eklenir; geri alınca yalnızca o fark çıkar).
  // Okumadım hiçbir zaman haftanın girilmiş sayfalarını silmez: "bugün okumadım" olarak işaretlenir.
  const at = input.at ?? now;
  const localDay = readingDay(at, member.group);
  const weekBook = !!input.bookId && !!input.bookChoice;
  const weekWhole = !input.bookId && (input.choice === "all" || input.choice === "min" || input.choice === "none");
  if (rules.weekly && (weekBook || weekWhole || input.undo)) {
    const lastDay = localDay >= period.dayKey;
    const marks = parseDayMarks(existing?.dayMarks);
    const m: DayMark = marks[localDay] ?? { c: "mix", add: {}, bc: {}, h: [] };
    const h = (m.h ??= []);
    // Bir eserin bugünkü eklemesini tamamen çıkar (basış geçmişinden de)
    const clear = (b: BookLog): BookLog => {
      const cur = Math.max(0, (b.pages ?? 0) - (m.add[b.id] ?? 0));
      delete m.add[b.id];
      for (const e of h) delete e.add[b.id];
      return { ...b, pages: b.pages == null ? null : cur };
    };
    if (input.undo) {
      // Bugünkü son basış geri alınır; eserin seçimi kalan son basışa döner
      const last = h.pop();
      if (last) {
        books = books.map((b) => {
          const n = last.add[b.id];
          if (!n) return b;
          const left = (m.add[b.id] ?? 0) - n;
          if (left > 0) m.add[b.id] = left;
          else delete m.add[b.id];
          const prevC = [...h].reverse().find((e) => e.add[b.id])?.c;
          if (prevC) m.bc[b.id] = prevC;
          else delete m.bc[b.id];
          return { ...b, pages: Math.max(0, (b.pages ?? 0) - n) };
        });
      }
    } else {
      const want: DayChoice = weekBook ? (input.bookChoice === "read" ? "all" : input.bookChoice!) : (input.choice as DayChoice);
      const ids = weekBook ? [input.bookId!] : books.map((b) => b.id);
      if (weekBook && !books.some((b) => b.id === input.bookId)) throw new Error("Eser bulunamadı");
      const goalOf = (b: BookLog, cur: number) => {
        const goal = want === "all" ? b.target : b.min;
        return lastDay ? Math.max(0, goal - cur) : Math.round(goal / WEEK_DAYS);
      };
      if (want === "none") {
        // Okumadım: bugünkü eklemeler çıkar, "bugün okumadım" işaretlenir; tekrar basınca işaret kalkar
        const off = ids.every((id) => m.bc[id] === "none");
        books = books.map((b) => {
          if (!ids.includes(b.id)) return b;
          const nb = clear(b);
          if (off) delete m.bc[b.id];
          else m.bc[b.id] = "none";
          return nb;
        });
      } else if (input.stack) {
        // Her basış ekler (hesap günü: hedefe / alt sınıra kalan fark); geri alma ayrı (undo)
        const entry: { c: DayChoice; add: Record<string, number> } = { c: want, add: {} };
        books = books.map((b) => {
          if (!ids.includes(b.id)) return b;
          if (m.bc[b.id] === "none") delete m.bc[b.id];
          const cur = b.pages ?? 0;
          const add = goalOf(b, cur);
          if (add <= 0) return b;
          m.add[b.id] = (m.add[b.id] ?? 0) + add;
          m.bc[b.id] = want;
          entry.add[b.id] = add;
          return { ...b, pages: cur + add };
        });
        if (Object.keys(entry.add).length) h.push(entry);
      } else {
        // Eski davranış (sabit bildirim kartı / eski sürüm): bugünkü ekleme değişir, aynı seçim tekrar = geri al
        const undo = !!input.toggle && ids.every((id) => m.bc[id] === want);
        const entry: { c: DayChoice; add: Record<string, number> } = { c: want, add: {} };
        books = books.map((b) => {
          if (!ids.includes(b.id)) return b;
          const nb = clear(b);
          delete m.bc[b.id];
          if (undo) return nb;
          const cur = nb.pages ?? 0;
          const add = goalOf(b, cur);
          m.add[b.id] = add;
          m.bc[b.id] = want;
          if (add > 0) entry.add[b.id] = add;
          return { ...b, pages: cur + add };
        });
        if (Object.keys(entry.add).length) h.push(entry);
      }
    }
    m.h = h.filter((e) => Object.keys(e.add).length);
    const choices = books.map((b) => m.bc[b.id]);
    m.c = choices.every((c) => c && c === choices[0]) ? choices[0] : "mix";
    if (Object.keys(m.bc).length) marks[localDay] = m;
    else delete marks[localDay];
    // Hiç işaret ve okuma kalmadıysa haftalık kayıt silinir (beklemede)
    if (existing && !Object.keys(marks).length && books.every((b) => !b.pages)) {
      await db.readingLog.delete({ where: { id: existing.id } });
      notifyMark(member.group, userId, period.dayKey, null);
      return { log: null, period, member, rules, undone: true as const };
    }
    const snapshot = { pages: logPages(books), requiredPages: rules.targetPages, minPages: rules.minPages, unit: rules.readUnit, books, dayMarks: marks, kefaret: 0, kefaretPlanId: null };
    const log = await db.readingLog.upsert({
      where: { groupId_userId_dayKey: { groupId, userId, dayKey: period.dayKey } },
      create: { groupId, userId, dayKey: period.dayKey, ...snapshot },
      update: snapshot,
    });
    // Hafta kapandıktan sonra gelen çevrimdışı işlem: yazılmış cezayı düzelt
    if (late) await fixSettledPenalty(member.group, member, period.dayKey, log.pages, scorePages(log), { ...rules, targetPages: log.requiredPages, minPages: log.minPages });
    else notifyMark(member.group, userId, period.dayKey, log);
    const mk = marks[localDay];
    return { log, period, member, rules, undone: false as const, day: { key: localDay, choice: mk && mk.c !== "mix" ? mk.c : null, last: lastDay, books: lastDay ? null : todayBookPages(books, mk), presses: mk?.h?.length ?? 0, undo: !!input.undo } };
  }
  // Kefaret okuması: tüm eserler hedefinde + plandaki ek sayfa (eserlere hedefleri oranında dağıtılır)
  let kefaret = { extra: 0, planId: null as string | null };
  if (input.choice === "kefaret" && !input.bookId) {
    const plan = await db.kefaretPlan.findFirst({ where: { groupId, userId, status: "ACTIVE", startDay: { lte: period.dayKey } }, orderBy: { createdAt: "desc" } });
    if (!plan) throw new Error("Süren bir kefaret okuman yok");
    // Aynı butona tekrar basıldı: kefaret bildirimi geri alınır
    if (input.toggle && existing?.kefaretPlanId === plan.id) {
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
  else if (input.bookPages) {
    const max = rules.readUnit === "MINUTES" ? 1440 * 7 : 5000 * 7;
    books = books.map((b) => {
      const raw = input.bookPages![b.id];
      if (raw == null) return b;
      const v = Math.floor(Number(raw));
      if (!Number.isFinite(v) || v < 0 || v > (b.bab ? max * BAB_PER_PAGE : max)) throw new Error(`${b.title}: geçerli bir miktar girin`);
      return { ...b, pages: v };
    });
  } else {
    let left = Math.floor(Number(input.pages));
    if (rules.readUnit === "MINUTES") {
      // Saat hesabı: 15 dakikalık adımlar
      if (!Number.isFinite(left) || left < 0 || left > 1440 || left % MINUTE_STEP) throw new Error("Süreyi 15 dakikanın katı olarak girin (15, 30, 45, 1 saat…)");
    } else if (!Number.isFinite(left) || left < 0 || left > 5000) throw new Error("Geçerli bir sayfa sayısı girin");
    // Toplam sayfa eserlere hedefleri kadar dağıtılır; bab eserine bab olarak (1 sayfa = 5 bab)
    books = books.map((b, i) => {
      const p = i === books.length - 1 ? left : Math.min(left, toPages(b.target, b.bab));
      left -= p;
      return { ...b, pages: b.bab ? p * BAB_PER_PAGE : p };
    });
  }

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
