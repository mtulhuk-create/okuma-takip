import { after } from "next/server";
import { getDb } from "./db";
import type { DayCard } from "./day";
import { fcmEnabled, pushData } from "./fcm";
import { toPages, WEEK_DAYS } from "./rules";
import { currentPeriod, DAY_NAMES, formatWeekRange, isWeekly, weekDayEnds, weekDayIndex, type GroupSchedule } from "./schedule";
import { signQuickToken } from "./token";

/**
 * Haftalık grubun sabit bildirim / widget kartı. Telefon bunu olduğu gibi çizer (uygulama açılmadan, anlık
 * bildirimle de gelebilir); "bugün" telefonda `ends` ile bulunur, gece yarısı veri gelmeden de doğru kalır.
 */
export type StickyWeek = {
  /** "19 – 25 Aralık" */
  range: string;
  /** Hesap gününün adı */
  dayName: string;
  /** Kişi kişi 7 günlük çubuk (uygulamadakiyle aynı) */
  bars: string[];
  labels: string[];
  /** 7 okuma gününün bitiş anı (sonuncusu haftanın son saati) */
  ends: number[];
  /** Okunan / haftalık hedef (sayfa ya da dakika; bab sayfaya çevrilmiş) */
  pages: number;
  target: number;
  daily: number;
  dailyMin: number;
  /** Hesap günü butonları: hedefe / alt sınıra kalan */
  restAll: number;
  restMin: number;
  /** Sil'in şimdi sileceği miktar */
  erase: number;
  /** todayIdx gününde seçili buton */
  today: "all" | "min" | "none" | null;
  todayIdx: number;
  /** Süren kefaret okuması varsa kefaret butonunun miktarı ve seçili olup olmadığı */
  kef?: number;
  kefOn?: boolean;
  /** Eserler kendi biriminde: ad, okunan, haftalık hedef, haftalık alt sınır, günlük */
  books: { t: string; p: number; g: number; m: number; d: number; bab?: boolean }[];
};

const DOW = ["Pz", "Pt", "Sa", "Ça", "Pe", "Cu", "Ct"];

export function stickyWeek(card: DayCard, g: GroupSchedule, now = new Date()): StickyWeek | null {
  const w = card.weekly;
  const me = card.me;
  if (!w || !me) return null;
  const books = me.books.map((b) => ({ t: b.title, p: b.pages ?? 0, g: b.target, m: b.min, d: Math.round(b.target / WEEK_DAYS), ...(b.bab ? { bab: true } : {}) }));
  const sum = (f: (b: (typeof books)[number]) => number) => books.reduce((s, b) => s + toPages(f(b), b.bab), 0);
  // Uygulamadaki toplamla aynı: eserin fazlası, tüm eserler tamamlanana kadar sayılmaz
  const full = books.length > 0 && books.every((b) => b.p >= b.g);
  const wd = new Date(Date.parse(card.dayKey)).getUTCDay();
  return {
    range: formatWeekRange(card.dayKey),
    dayName: DAY_NAMES[wd],
    bars: card.weekBar ?? [],
    labels: Array.from({ length: 7 }, (_, i) => DOW[(wd + i + 1) % 7]),
    ends: weekDayEnds(card.dayKey, g),
    pages: full ? sum((b) => b.p) : sum((b) => Math.min(b.p, b.g)),
    target: me.target,
    daily: w.daily,
    dailyMin: w.dailyMin,
    restAll: sum((b) => Math.max(0, b.g - b.p)),
    restMin: sum((b) => Math.max(0, b.m - b.p)),
    erase: w.erase ?? 0,
    today: w.today ?? null,
    todayIdx: weekDayIndex(now, card.dayKey, g),
    ...(me.plan ? { kef: me.target + me.plan.dailyExtra } : {}),
    kefOn: me.kefaret > 0,
    books,
  };
}

/** Durum sayıları: kefaret, okudu, alt sınır, okumadı, bekleyen */
function segOf(c: DayCard) {
  const kef = c.read.filter((p) => p.kefaret).length;
  return { kef, read: c.read.length - kef, min: c.min.length, none: c.none.length, pending: c.pending.length };
}

/**
 * Grubun dönemi ya da saatleri değişti: üyelerin telefonundaki sabit kart ve planlı kartlar eski düzende kalmasın.
 * Haftalık grupta yeni kart hemen gönderilir; günlükte eski kart kalkar, uygulama açılınca yenisi kurulur.
 */
export function pushStickyPlan(groupId: string) {
  const run = async () => {
    if (!fcmEnabled()) return;
    const group = await getDb().group.findUnique({
      where: { id: groupId },
      include: { teams: true, members: { where: { status: "ACTIVE" }, include: { user: { select: { id: true, name: true, imageUrl: true } } } } },
    });
    if (!group) return;
    const { members, ...g } = group;
    const p = currentPeriod(new Date(), g);
    const { getDayCards } = await import("./day");
    for (const m of members) {
      let card = "";
      if (isWeekly(g)) {
        const c = (await getDayCards(g, members, [p.dayKey], m.userId))[p.dayKey];
        const week = c?.weekly?.sticky;
        if (week)
          card = JSON.stringify({ dayKey: p.dayKey, title: g.name, subtitle: week.range, deadline: p.deadline.getTime(), unit: c.me?.unit ?? "PAGES", seg: segOf(c), token: await signQuickToken(m.userId, g.id, p.dayKey, p.deadline), week });
      }
      await pushData([m.userId], { type: "plan", groupId, card });
    }
  };
  try {
    after(() => run().catch((e) => console.error("sabit kart planı", e)));
  } catch {
    // İstek dışında çağrıldıysa atlanır
  }
}
