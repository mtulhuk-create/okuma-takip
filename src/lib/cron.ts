import type { Group, Team } from "@prisma/client";
import { ensureDayCard } from "./chat";
import { getDb } from "./db";
import { notifyEach } from "./notify";
import { publish } from "./realtime";
import { formatAmount, penaltyFor, rulesFor, scorePages } from "./rules";
import { DAY, DAY_NAMES, MIN, alignKey, currentPeriod, isWeekly, lastClosedPeriod, minuteToTime, openPeriod, periodFor, shiftDayKey, shiftPeriodKey } from "./schedule";
import { DAY_ACTIONS, sendDayStart } from "./day-push";
import { processDues } from "./dues";
import { finalizeVotes, processBadges } from "./badges";
import { processKefaretDay } from "./kefaret";
import { signQuickToken } from "./token";
import { fcmEnabled, pushData } from "./fcm";
import { cardBooks } from "./reading";


type G = Group & { teams: Team[] };

/** Son saati geçen ve henüz hesaplanmamış günlerin cezalarını yazar. Sayfa açılışlarında da çağrılır. */
export async function settleGroup(g: G, now = new Date()) {
  const closed = lastClosedPeriod(now, g);
  // Haftalıkta bir sonraki hesap günü (dönem değişiminden kalan günlük anahtar da hizalanır)
  let next = g.lastSettledDay ? alignKey(shiftDayKey(g.lastSettledDay, 1), g) : currentPeriod(g.createdAt, g).dayKey;
  if (closed.dayKey < next) return 0;
  const floor = shiftPeriodKey(closed.dayKey, isWeekly(g) ? -1 : -6, g); // en fazla 7 gün (haftalıkta 2 hafta) geriye
  if (next < floor) next = floor;
  // Aynı anda iki istek gelirse yalnızca biri hesaplasın
  const claim = await getDb().group.updateMany({ where: { id: g.id, lastSettledDay: g.lastSettledDay }, data: { lastSettledDay: closed.dayKey } });
  if (!claim.count) return 0;
  let total = 0;
  for (let key = next; key <= closed.dayKey; key = shiftPeriodKey(key, 1, g)) {
    total += await settleDay(g, key);
    // Kefaret okuyanların planı ilerler, indirimin o güne düşen payı cezalarından düşülür
    await processKefaretDay(g, key).catch((e) => console.error("kefaret", e));
  }
  // Rozetler: kapanan günlerle 7 günlük seriler ve kaldırma koşulları
  await processBadges(g, closed.dayKey).catch((e) => console.error("rozet", e));
  await publish(g.id, { type: "refresh", reason: "day" });
  return total;
}

async function settleDay(g: G, dayKey: string) {
  const db = getDb();
  const period = periodFor(dayKey, g);
  const members = await db.groupMember.findMany({ where: { groupId: g.id, status: "ACTIVE", joinedAt: { lte: period.start } } });
  if (!members.length) return 0;
  const logs = await db.readingLog.findMany({ where: { groupId: g.id, dayKey } });
  const byUser = new Map(logs.map((l) => [l.userId, l]));
  const rows = [];
  for (const m of members) {
    const log = byUser.get(m.userId);
    const r = rulesFor(g, m);
    const rules = log ? { ...r, targetPages: log.requiredPages, minPages: log.minPages, readUnit: log.unit } : r;
    const read = log?.pages ?? 0;
    // Eser eser sınır: bir eserin fazlası diğerinin eksiğini kapatmaz
    const amount = penaltyFor(rules, log ? scorePages(log) : 0);
    if (amount > 0) rows.push({ groupId: g.id, userId: m.userId, dayKey, amount, pagesRead: read, requiredPages: rules.targetPages });
  }
  if (!rows.length) return 0;
  // Günlük ceza bildirimi gönderilmez (her gün kalabalık yapıyordu); ceza gün kartında ve kasada görünür
  const res = await db.penalty.createMany({ data: rows, skipDuplicates: true });
  return res.count;
}

export async function runCron(now = new Date()) {
  const stats = { settled: 0, penalties: 0, reminders: 0, countdowns: 0, expired: 0 };
  const db = getDb();
  const groups = await db.group.findMany({ include: { teams: true } });
  await finalizeVotes(undefined, now).catch((e) => console.error("rozet oylaması", e));

  for (const g of groups) {
    if (await ensureDayCard(g, now)) await publish(g.id, { type: "refresh", reason: "card" });
    stats.penalties += await settleGroup(g, now);

    // Hatırlatma ve son çağrı (web push)
    const open = openPeriod(now, g);
    if (!open) continue;
    // Yeni gün başladı: gün kartı bildirimi (ilk 3 saat içinde, bir kez)
    if (now.getTime() - open.start.getTime() < 3 * 3_600_000) await sendDayStart(g, open).catch(() => 0);
    // Haftalık grup: telefondaki sabit kart yeni günün işaretine (boş) döner
    if (isWeekly(g)) await refreshWeekCards(g, open.dayKey, now).catch((e) => console.error("haftalık kart", e));
    const minsLeft = Math.ceil((open.deadline.getTime() - now.getTime()) / MIN);
    let kind: string | null = null;
    if (minsLeft <= 10 && minsLeft >= 1) kind = "CD";
    else if (g.reminderHours > 0 && minsLeft <= g.reminderHours * 60) kind = "REMINDER";
    if (!kind) continue;

    // Gün başladıktan sonra katılanlar da hatırlatılır (ceza yazılmasa da bildirebilirler)
    const members = await db.groupMember.findMany({ where: { groupId: g.id, status: "ACTIVE" } });
    if (!members.length) continue;
    const reported = new Set((await db.readingLog.findMany({ where: { groupId: g.id, dayKey: open.dayKey }, select: { userId: true } })).map((l) => l.userId));
    const sent = new Set((await db.notificationLog.findMany({ where: { groupId: g.id, key: open.dayKey, kind }, select: { userId: true } })).map((a) => a.userId));
    const targets = members.filter((m) => !reported.has(m.userId) && !sent.has(m.userId));
    if (!targets.length) continue;
    await db.notificationLog.createMany({ data: targets.map((m) => ({ groupId: g.id, userId: m.userId, key: open.dayKey, kind: kind! })), skipDuplicates: true });

    const deadlineText = minuteToTime(g.deadlineMinute);
    const items = await Promise.all(
      targets.map(async (m) => {
        const r = rulesFor(g, m);
        const token = await signQuickToken(m.userId, g.id, open.dayKey, open.deadline);
        const msg =
          kind === "REMINDER"
            ? isWeekly(g)
              ? { title: `📚 ${g.name}: haftalık hesap`, body: `Bu haftaki ${formatAmount(r.targetPages, r.readUnit, true)} okumanı henüz bildirmedin. Son bildirim ${DAY_NAMES[g.weekDay]} ${deadlineText}.`, tag: `rem-${g.id}` }
              : { title: `📚 ${g.name}: okuma hatırlatması`, body: `Bugünkü ${formatAmount(r.targetPages, r.readUnit, true)} okumanı henüz bildirmedin. Son bildirim saati ${deadlineText}.`, tag: `rem-${g.id}` }
            : { title: `⏳ ${minsLeft} dakika kaldı · ${g.name}`, body: `Son bildirim ${deadlineText}. Okuduysan hemen bildir, yoksa ceza yazılacak!`, tag: `cd-${g.id}`, renotify: true };
        return { userId: m.userId, msg: { ...msg, url: `/bildir/${g.id}?t=${encodeURIComponent(token)}`, token, actions: DAY_ACTIONS } };
      }),
    );
    await notifyEach(items, { push: true });
    if (kind === "REMINDER") stats.reminders += items.length;
    else stats.countdowns += items.length;
  }

  stats.expired = await processDues(now);
  await db.notificationLog.deleteMany({ where: { createdAt: { lt: new Date(now.getTime() - 30 * DAY) } } });
  await db.groupEvent.deleteMany({ where: { createdAt: { lt: new Date(now.getTime() - DAY) } } });
  return stats;
}

/** Haftalık grupta her sabah: üyelerin telefonundaki sabit kartta bugünün işaretleri (yeni gün: hepsi boş) */
async function refreshWeekCards(g: G, dayKey: string, now: Date) {
  if (!fcmEnabled()) return;
  const db = getDb();
  const [members, logs] = await Promise.all([
    db.groupMember.findMany({ where: { groupId: g.id, status: "ACTIVE" }, select: { userId: true } }),
    db.readingLog.findMany({ where: { groupId: g.id, dayKey }, select: { userId: true, books: true, pages: true, dayMarks: true, kefaret: true } }),
  ]);
  const byUser = new Map(logs.map((l) => [l.userId, l]));
  await Promise.allSettled(
    members.map((m) => {
      const log = byUser.get(m.userId) ?? null;
      return pushData([m.userId], { type: "reported", groupId: g.id, dayKey, reported: "0", books: JSON.stringify(cardBooks(g, dayKey, log, now)), kefaretOn: log && log.kefaret > 0 ? "1" : "0" });
    }),
  );
}

export { processDues } from "./dues";
