import "server-only";
import type { Group, Team } from "@prisma/client";
import { getDb } from "./db";
import { notifyEach, type PushMessage } from "./notify";
import { dayRulesFor, formatAmount, rulesFor, scorePages, weekDayLog } from "./rules";
import { formatDayLong, alignKey, formatWeekRange, isWeekCard, isWeekdayCard, minuteToTime, type Period } from "./schedule";
import { pushWeekStart } from "./sticky";
import { signQuickToken } from "./token";

/** Bildirimdeki hızlı butonlar (uygulamayı açmadan bildirim). Tarayıcı izin verdiği kadarını gösterir. */
export const DAY_ACTIONS = [
  { action: "all", title: "✅ Okudum" },
  { action: "min", title: "☑️ Alt sınırı okudum" },
  { action: "none", title: "❌ Okumadım" },
];

type G = Group & { teams: Team[] };
type M = { userId: string; teamId: string | null };

/** Gün kartının bildirime sığan hali: grup + gün, hedef, kaç kişinin okuduğu, son saat ve 3 buton */
export async function dayCardPush(g: G, m: M, period: Period, opts: { done: number; total: number; prefix?: string; renotify?: boolean }): Promise<PushMessage> {
  // Haftalık grupta yalnızca son günün kartı haftalıktır
  const week = isWeekCard(period.dayKey, g);
  const r = (isWeekdayCard(period.dayKey, g) ? dayRulesFor : rulesFor)(g, m);
  const token = await signQuickToken(m.userId, g.id, period.dayKey, period.deadline);
  const books = r.books.length > 1 ? ` · ${r.books.length} eser` : r.books[0]?.title && r.books[0].title !== "Günlük okuma" ? ` · ${r.books[0].title}` : "";
  return {
    title: `${opts.prefix ?? "📖"} ${g.name} · ${week ? `Haftalık · ${formatWeekRange(period.dayKey)}` : formatDayLong(period.dayKey)}`,
    body: week
      ? `Haftalık hedef ${formatAmount(r.targetPages, r.readUnit)} (günde ${formatAmount(r.daily.target, r.readUnit)})${books}\n${opts.done}/${opts.total} kişi tamamladı · hesap bugün ${minuteToTime(g.deadlineMinute)}`
      : `Hedef ${formatAmount(r.targetPages, r.readUnit)} (alt sınır ${formatAmount(r.minPages, r.readUnit)})${books}\n${opts.done}/${opts.total} kişi okudu · son bildirim ${minuteToTime(g.deadlineMinute)}`,
    tag: `day-${g.id}-${period.dayKey}`,
    renotify: opts.renotify,
    url: `/bildir/${g.id}?t=${encodeURIComponent(token)}`,
    token,
    actions: DAY_ACTIONS,
  };
}

/**
 * Kartın kişi kişi durumu. read: en az alt sınırı okudu; done: hatırlatma gerekmez (bildirdi; haftalık kartta
 * bugün işaretledi ya da hafta hedefi tamam).
 */
export async function cardLogs(g: G, dayKey: string) {
  const week = isWeekCard(dayKey, g);
  const weekday = isWeekdayCard(dayKey, g);
  const logs = await getDb().readingLog.findMany({ where: { groupId: g.id, dayKey: alignKey(dayKey, g) } });
  return logs.flatMap((l) => {
    const v = weekday ? weekDayLog(l, dayKey) : l;
    if (!v) return [];
    const score = scorePages(v);
    return [{ userId: l.userId, read: v.pages > 0 && score >= v.minPages, done: !week || v.kefaret > 0 || score >= v.requiredPages || !!weekDayLog(l, dayKey) }];
  });
}

/** Yeni okuma günü başladığında üyelere gün kartı bildirimi (kişi başı günde bir kez) */
export async function sendDayStart(g: G, period: Period) {
  const db = getDb();
  const members = await db.groupMember.findMany({ where: { groupId: g.id, status: "ACTIVE", joinedAt: { lte: period.start } } });
  if (!members.length) return 0;
  const logs = await cardLogs(g, period.dayKey);
  const reported = new Set(logs.filter((l) => l.done).map((l) => l.userId));
  const sent = new Set((await db.notificationLog.findMany({ where: { groupId: g.id, key: period.dayKey, kind: "DAY" }, select: { userId: true } })).map((a) => a.userId));
  const week = isWeekCard(period.dayKey, g);
  const fresh = members.filter((m) => !sent.has(m.userId));
  // Haftanın son günü: telefondaki sabit kart ve widget haftalık karta geçer, hafta içinde okunanlar gönderilir
  if (week && fresh.length) await pushWeekStart(g, period.dayKey, fresh.map((m) => m.userId)).catch((e) => console.error("haftalık sabit kart", e));
  const targets = fresh.filter((m) => !reported.has(m.userId));
  const logged = week ? fresh : targets;
  if (!logged.length) return 0;
  await db.notificationLog.createMany({ data: logged.map((m) => ({ groupId: g.id, userId: m.userId, key: period.dayKey, kind: "DAY" })), skipDuplicates: true });
  if (!targets.length) return 0;
  const done = logs.filter((l) => l.read).length;
  const items = await Promise.all(targets.map(async (m) => ({ userId: m.userId, msg: await dayCardPush(g, m, period, { done, total: members.length }) })));
  await notifyEach(items, { push: true });
  return items.length;
}
