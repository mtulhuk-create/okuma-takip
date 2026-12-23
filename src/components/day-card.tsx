"use client";

import { BookHeart, BookOpen, Check, Flame, CheckCheck, ChevronRight, Clock, Info, Link2, Lock, Redo2, Snail, Sparkles, Undo2, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { reportReading } from "@/app/actions";
import type { DayCard as Card } from "@/lib/day";
import { showCardNotice, useCardNotice } from "@/lib/card-notice";
import { formatAmount, formatBookAmount, toPages } from "@/lib/rules";
import { DAY_NAMES, formatClock, formatDayLong, formatWeekRange } from "@/lib/schedule";
import { AvatarStack } from "./avatar";
import { EdgeNotches } from "./edge-notches";
import { TIER_COLOR } from "./tier";
import { Countdown } from "./countdown";

const CATS = [
  { key: "kefaret", label: "Kefaret", Icon: BookHeart, tone: "text-teal-700 dark:text-teal-400", bg: "bg-teal-500/10" },
  { key: "read", label: "Okudu", Icon: CheckCheck, tone: "text-emerald-700 dark:text-emerald-400", bg: "bg-emerald-500/10" },
  { key: "min", label: "Alt sınır", Icon: Check, tone: "text-amber-700 dark:text-amber-400", bg: "bg-amber-500/10" },
  { key: "none", label: "Okumadı", Icon: X, tone: "text-rose-700 dark:text-rose-400", bg: "bg-rose-500/10" },
  { key: "pending", label: "Bekleniyor", Icon: Clock, tone: "text-muted-foreground", bg: "bg-muted" },
] as const;
type CatKey = (typeof CATS)[number]["key"];
/** Gün kartında ayrıntı kapalıysa (grup ayarı): yalnızca bildirdi / bildirmedi */
const SIMPLE_CATS = [
  { key: "read", label: "Bildirdi", Icon: Check, tone: "text-emerald-700 dark:text-emerald-400", bg: "bg-emerald-500/10" },
  { key: "pending", label: "Bildirmedi", Icon: Clock, tone: "text-muted-foreground", bg: "bg-muted" },
] as const;

type Choice = "all" | "min" | "none";
type BookChoice = "read" | "min" | "none";

function bookState(b: { pages: number | null; target: number; min: number }): BookChoice | "partial" | null {
  if (b.pages == null) return null;
  if (b.pages >= b.target) return "read";
  if (b.pages === 0) return "none";
  if (b.pages >= b.min) return "min";
  return "partial";
}

const BOOK_BTNS: { key: BookChoice; Icon: typeof Check; label: string; on: string }[] = [
  { key: "read", Icon: CheckCheck, label: "Okudum", on: "bg-emerald-500 text-white border-emerald-500" },
  { key: "min", Icon: Check, label: "Alt sınırı okudum", on: "bg-amber-500 text-white border-amber-500" },
  { key: "none", Icon: X, label: "Okumadım", on: "bg-rose-500 text-white border-rose-500" },
];

/** Eser satırları + tümü için butonlar; hem sohbet kartında hem Bugün kartında kullanılır. */
function ReportControls({ groupId, card, onDone, compact }: { groupId: string; card: Card; onDone?: () => void; compact?: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const me = card.me!;

  function send(fields: Record<string, string>, key: string, toggle = true) {
    setBusy(key);
    setError(null);
    start(async () => {
      const fd = new FormData();
      fd.set("groupId", groupId);
      // Aynı butona tekrar basılırsa sunucu bildirimi geri alır (beklemeye döner)
      if (toggle) fd.set("toggle", "1");
      for (const [k, v] of Object.entries(fields)) fd.set(k, v);
      const res = await reportReading(null, fd);
      setBusy(null);
      if (res?.error) return setError(res.error);
      // Sonuç kartın tepesinde kısa bir bilgiyle görünür, sonra kaybolur
      if (res?.message) showCardNotice(groupId, res.message);
      onDone ? onDone() : router.refresh();
    });
  }

  // Haftalıkta seçili buton bugünün işaretidir (Okudum / Alt sınır / Okumadım o günün okuması)
  const active = me.kefaret > 0 ? "kefaret" : card.weekly ? (card.weekly.today ?? null) : wholeChoice(me.books);
  // Haftalıkta hesap gününden önce butonlar günlük hedefi (alt sınırı) ekler; hesap günü haftanın tamamını doldurur
  const dayMode = !!card.weekly && card.weekly.daysLeft > 0;
  const btnTarget = dayMode ? card.weekly!.daily : me.target;
  const btnMin = dayMode ? card.weekly!.dailyMin : me.min;
  const plan = me.plan;
  // Kefaret okumasında her esere düşen sayfa (sunucu gönderir: her esere en az 5 sayfa, kalanı hedefleri oranında)
  const kefPages = new Map<string, number>();
  if (plan) {
    if (plan.shares) me.books.forEach((b) => kefPages.set(b.id, b.target + (plan.shares?.[b.id] ?? 0)));
    else {
      const sum = me.books.reduce((n, b) => n + b.target, 0) || 1;
      let left = plan.dailyExtra;
      me.books.forEach((b, i) => {
        const share = i === me.books.length - 1 ? left : Math.min(left, Math.floor((plan.dailyExtra * b.target) / sum));
        left -= share;
        kefPages.set(b.id, b.target + share);
      });
    }
  }

  return (
    <div className={compact ? "space-y-1.5" : "space-y-2"} onClick={(e) => e.stopPropagation()}>
      {card.weekly ? (
        // Haftalık kart: hesap günü okunan miktar − / + (5'er) ile girilir ve kendiliğinden kaydedilir; diğer günler yalnızca hedefler görünür
        <WeeklyInput card={card} busy={busy === "week"} saving={pending} onSave={(v) => send({ choice: "pages", bookPages: JSON.stringify(v) }, "week", false)} />
      ) : (
      <ul className="divide-y divide-border rounded-lg border border-border">
        {me.books.map((b) => {
          const st = bookState(b);
          return (
            <li key={b.id} className="flex items-center gap-2 px-2.5 py-1.5">
              <BookOpen className="size-3.5 shrink-0 text-primary" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-[13px] font-semibold leading-snug">{b.title}</p>
                <p className="text-[10px] leading-tight text-muted-foreground">
                  Hedef {b.target}
                  {b.bab ? " bab" : ""} · alt sınır {b.min}
                  {plan && <span className="text-teal-700 dark:text-teal-400"> · kefaret {kefPages.get(b.id)}</span>}
                  {b.pages != null && <b className="text-foreground"> · {formatBookAmount(b.pages, me.unit, b.bab)}</b>}
                </p>
                {b.linked?.length ? (
                  <p className="flex items-center gap-0.5 truncate text-[10px] font-semibold leading-tight text-sky-700 dark:text-sky-400" title="Burada işaretlediğin sayfa o gruplara da yansır (orada hedef kadar)">
                    <Link2 className="size-3 shrink-0" /> {b.linked.join(", ")} ile ortak
                  </p>
                ) : null}
              </div>
              <div className="flex gap-2">
                {plan && (
                  <button
                    title={`Kefaret okuması: bugün toplam ${formatAmount(me.target + plan.dailyExtra, me.unit, true)}`}
                    aria-label={`${b.title}: kefaret okuması`}
                    aria-pressed={active === "kefaret"}
                    disabled={pending}
                    onClick={() => send({ choice: "kefaret" }, `${b.id}-kefaret`)}
                    className={`flex size-7 items-center justify-center rounded-md border disabled:opacity-60 ${press} ${active === "kefaret" ? "border-teal-600 bg-teal-600 text-white" : "border-teal-600/40 text-teal-700 hover:bg-teal-500/10 dark:text-teal-400"}`}
                  >
                    {busy === `${b.id}-kefaret` ? <Spinner /> : <BookHeart className="size-3.5" strokeWidth={2.5} />}
                  </button>
                )}
                {BOOK_BTNS.map(({ key, Icon, label, on }) => (
                  <button
                    key={key}
                    title={label}
                    aria-label={`${b.title}: ${label}`}
                    aria-pressed={st === key}
                    disabled={pending}
                    onClick={() => send({ bookId: b.id, bookChoice: key }, `${b.id}-${key}`)}
                    className={`flex size-7 items-center justify-center rounded-md border disabled:opacity-60 ${press} ${st === key ? on : "border-border text-muted-foreground hover:bg-muted"}`}
                  >
                    {busy === `${b.id}-${key}` ? <Spinner /> : <Icon className="size-3.5" strokeWidth={2.5} />}
                  </button>
                ))}
              </div>
            </li>
          );
        })}
      </ul>
      )}
      {plan && <KefaretOffer plan={plan} today={card.dayKey} dailyPages={me.target + plan.dailyExtra} unit={me.unit} markedToday={me.kefaret > 0} weekly={!!card.weekly} />}
      {/* Kısa etiketli seçim grubu; sayfa / ceza sağ üst çentiklerde */}
      <div className="flex gap-2.5 px-1.5 pb-1.5 pt-1" role="group" aria-label={card.weekly ? "Haftalık okumanı bildir" : "Bugünkü okumanı bildir"}>
        {plan && (
          <ChoiceButton
            className="bg-teal-600 text-white hover:bg-teal-700"
            on={active === "kefaret"}
            busy={busy === "kefaret"}
            disabled={pending}
            Icon={BookHeart}
            label="Kefaret"
            corner={formatAmount(me.target + plan.dailyExtra, me.unit)}
            cornerTone="text-teal-700 ring-teal-600/70 dark:text-teal-300"
            hint={`Kefaret okuması: bugün toplam ${formatAmount(me.target + plan.dailyExtra, me.unit, true)}, ≈${Math.round(plan.discountTotal / plan.days)} TL indirim`}
            onClick={() => send({ choice: "kefaret" }, "kefaret")}
            dense
          />
        )}
        <ChoiceButton
          className="bg-emerald-500 text-white hover:bg-emerald-600"
          on={active === "all"}
          busy={busy === "all"}
          disabled={pending}
          Icon={CheckCheck}
          dense={!!plan}
          label="Okudum"
          toggles={!card.weekly}
          corner={dayMode ? `+${formatAmount(btnTarget, me.unit)}` : formatAmount(btnTarget, me.unit)}
          cornerTone="text-emerald-700 ring-emerald-600/70 dark:text-emerald-300"
          hint={dayMode ? `Bugünkü okuma: haftaya +${formatAmount(btnTarget, me.unit, true)}` : `Hedefin tamamı: ${formatAmount(me.target, me.unit, true)}, ceza yok`}
          onClick={() => (card.weekly ? send({ choice: "all", stack: "1" }, "all", false) : send({ choice: "all" }, "all"))}
        />
        <ChoiceButton
          className="bg-amber-500 text-white hover:bg-amber-600"
          on={active === "min"}
          busy={busy === "min"}
          disabled={pending}
          Icon={Check}
          dense={!!plan}
          label="Alt sınır"
          toggles={!card.weekly}
          corner={dayMode ? `+${formatAmount(btnMin, me.unit)}` : formatAmount(btnMin, me.unit)}
          cornerTone="text-amber-700 ring-amber-500/70 dark:text-amber-300"
          fine={!dayMode && me.fine.min ? `-${me.fine.min} TL` : undefined}
          hint={dayMode ? `Bugün alt sınır: haftaya +${formatAmount(btnMin, me.unit, true)}` : `Alt sınır: ${formatAmount(me.min, me.unit, true)}${me.fine.min ? `, ${me.fine.min} TL ceza` : ""}`}
          onClick={() => (card.weekly ? send({ choice: "min", stack: "1" }, "min", false) : send({ choice: "min" }, "min"))}
        />
        {card.weekly ? (
          // Haftalık: Okumadım yerine Geri al; okumaları sondan başa gün gün siler
          <ChoiceButton
            className="bg-rose-500 text-white hover:bg-rose-600"
            on={false}
            busy={busy === "erase"}
            disabled={pending}
            Icon={Undo2}
            dense={!!plan}
            label="Geri al"
            corner={card.weekly.erase ? `-${formatAmount(card.weekly.erase, me.unit)}` : undefined}
            cornerTone="text-rose-700 ring-rose-500/60 dark:text-rose-300"
            hint={card.weekly.erase ? `Son okumayı sil: haftadan -${formatAmount(card.weekly.erase, me.unit, true)}` : "Silinecek okuma yok"}
            onClick={() => send({ choice: "erase" }, "erase", false)}
          />
        ) : (
          <ChoiceButton
            className="bg-rose-500 text-white hover:bg-rose-600"
            on={active === "none"}
            busy={busy === "none"}
            disabled={pending}
            Icon={X}
            dense={!!plan}
            label="Okumadım"
            fine={`-${me.fine.none} TL`}
            hint={`Okumadım: ${me.fine.none} TL ceza`}
            onClick={() => send({ choice: "none" }, "none")}
          />
        )}
        {card.weekly && (card.weekly.presses ?? 0) > 0 && (
          // Son işlemi geri al: silineni geri getirir, eklemeyi çıkarır
          <button type="button" disabled={pending} onClick={() => send({ choice: "undo" }, "undo", false)} aria-label={card.weekly.lastOp === "erase" ? "Silinen okumayı geri getir" : "Son işlemi geri al"} title={card.weekly.lastOp === "erase" ? "Silinen okumayı geri getir" : "Son işlemi geri al"} className={`flex h-7 min-w-8 shrink-0 items-center justify-center gap-0.5 rounded-md border border-border bg-card px-1 text-[9px] font-bold text-muted-foreground disabled:opacity-50 ${press}`}>
            {busy === "undo" ? <Spinner /> : card.weekly.lastOp === "erase" ? <Redo2 className="size-3.5 text-foreground" /> : <Undo2 className="size-3.5 text-foreground" />}
            {(card.weekly.presses ?? 0) > 1 && card.weekly.presses}
          </button>
        )}
      </div>
      {error && <p className="text-xs font-medium text-destructive">{error}</p>}
    </div>
  );
}

/** Haftalık girişte bir basışın adımı (eserin biriminde): 5 sayfa / 5 bab, saat hesabında 15 dakika */
const weekStep = (unit: string) => (unit === "MINUTES" ? 15 : 5);

/** Haftalık kart: eserlerin günlük / haftalık miktarı ve toplam ilerleme; hesap günü eser eser − [miktar] + ile elle giriş */
function WeeklyInput({ card, busy, saving, onSave }: { card: Card; busy: boolean; saving: boolean; onSave: (v: Record<string, number>) => void }) {
  const me = card.me!;
  const w = card.weekly!;
  const [vals, setVals] = useState<Record<string, number>>(() => Object.fromEntries(me.books.map((b) => [b.id, b.pages ?? 0])));
  const step = weekStep(me.unit);
  const total = me.books.reduce((s, b) => s + toPages(vals[b.id] ?? 0, b.bab), 0);
  // Her eser kendi sınırıyla: bir eserin fazlası diğerinin yerine sayılmaz (sayılan = eserler hedefleriyle sınırlı)
  const counted = me.books.reduce((s, b) => s + toPages(Math.min(vals[b.id] ?? 0, b.target), b.bab), 0);
  const allTarget = me.books.every((b) => (vals[b.id] ?? 0) >= b.target);
  // Sunucudaki değer ile ekrandaki: yalnızca değer değiştiyse kaydedilir (ilk açılışta sıfırlar kaydedilmez)
  const server = me.books.map((b) => b.pages ?? 0).join(",");
  const local = me.books.map((b) => vals[b.id] ?? 0).join(",");
  const dirty = local !== server;
  // Kayıt arka planda: butonlar hiç kilitlenmez. Sunucudan yeni değer gelince yalnızca bekleyen yerel değişiklik
  // yoksa (ekrandaki son gönderilen / son alınan ise) alınır; kayıt sürerken basılanlar ezilmez.
  const [synced, setSynced] = useState(server);
  const [prevServer, setPrevServer] = useState(server);
  if (server !== prevServer) {
    setPrevServer(server);
    if (local === synced) {
      setVals(Object.fromEntries(me.books.map((b) => [b.id, b.pages ?? 0])));
      setSynced(server);
    }
  }
  // Kendiliğinden kayıt: art arda basışlar tek kayıt olsun diye son dokunuştan kısa süre sonra; önceki kayıt bitince
  const save = useRef(onSave);
  useEffect(() => {
    save.current = onSave;
  });
  useEffect(() => {
    if (!dirty || saving) return;
    const t = setTimeout(() => {
      setSynced(me.books.map((b) => vals[b.id] ?? 0).join(","));
      save.current(vals);
    }, 600);
    return () => clearTimeout(t);
  }, [vals, dirty, saving, me.books]);
  const [help, setHelp] = useState(false);
  const dayMode = w.daysLeft > 0;
  const tone = (v: number, b: { target: number; min: number }) => (v >= b.target ? "emerald" : v >= b.min ? "amber" : "rose");
  const set = (id: string, v: number) => setVals((o) => ({ ...o, [id]: Math.max(0, Math.round(v)) }));
  // Eserin haftalık ilerlemesi; hesap gününden önce kırmızı yok
  const bookBar = (b: { target: number; min: number }, v: number) => {
    const t = tone(v, b);
    return (
      <span className="block h-1.5 overflow-hidden rounded-full bg-muted">
        <span className={`block h-full rounded-full ${t === "emerald" ? "bg-emerald-500" : t === "amber" ? "bg-amber-500" : dayMode ? "bg-muted-foreground/60" : "bg-rose-500"}`} style={{ width: `${b.target ? Math.min(100, Math.round((v / b.target) * 100)) : 0}%` }} />
      </span>
    );
  };
  return (
    <div className="space-y-1.5 rounded-lg border border-border p-2">
      <div className="flex items-center gap-1">
        <p className="min-w-0 flex-1 truncate text-[10.5px] leading-tight text-muted-foreground">
          Günlük <b className="text-foreground">{formatAmount(w.daily, me.unit)}</b> · bu hafta <b className="text-foreground">{formatAmount(allTarget ? total : counted, me.unit)}</b> / {formatAmount(me.target, me.unit)} ·{" "}
          {dayMode ? <>{DAY_NAMES[w.weekDay]}&apos;ya <b className="text-foreground">{w.daysLeft} gün</b></> : <b className="text-rose-600 dark:text-rose-400">hesap bugün</b>}
        </p>
        {/* Kayıt durumu (buton yok): kaydediliyor / kaydedildi */}
        <span className="flex w-4 shrink-0 justify-center" title={busy || saving || dirty ? "Kaydediliyor" : "Kaydedildi"}>
          {busy || saving || dirty ? <Spinner /> : me.pages != null ? <Check className="size-3.5 text-emerald-600 dark:text-emerald-400" strokeWidth={3} /> : null}
        </span>
        <button type="button" onClick={() => setHelp((h) => !h)} aria-label="Haftalık kart nasıl çalışır" aria-expanded={help} className={`shrink-0 ${help ? "text-primary" : "text-muted-foreground"}`}>
          <Info className="size-3.5" />
        </button>
      </div>
      {help && (
        <ul className="list-disc rounded-md bg-muted px-4 py-1.5 text-[10px] leading-snug text-muted-foreground">
          {!dayMode && <li>− / + ile hafta boyunca okuduğunu eser eser gir; kendiliğinden kaydedilir.</li>}
          <li>Okudum / Alt sınır {dayMode ? "her basışta bir günlük okumayı haftaya ekler" : "haftanın hedefini / alt sınırını tamamlar"}.</li>
          <li>Geri al okumaları son günden başlayarak gün gün siler; en sağdaki küçük ok son işlemi (ekleme ya da silme) geri çevirir.</li>
          {dayMode && <li>Hesap günü Okudum haftanın tamamını doldurur; o gün sayfalar eser eser elle de girilebilir.</li>}
          <li>Her eser kendi alt sınırına ulaşmalı; bir eserin fazlası diğerinin yerine sayılmaz.</li>
        </ul>
      )}
      <ul className="space-y-1">
        {me.books.map((b) => {
          const v = vals[b.id] ?? 0;
          // Elle giriş yalnızca hesap günü; diğer günler eserden ne kadar okunacağı yazar
          if (dayMode)
            return (
              <li key={b.id} className="flex items-center gap-2">
                <p className="min-w-0 flex-[3] truncate text-[12.5px] font-semibold leading-snug">{b.title}</p>
                <span className="shrink-0 text-[10.5px] tabular-nums text-muted-foreground">
                  günlük <b className="text-foreground">{formatBookAmount(Math.round(b.target / 7), me.unit, b.bab)}</b>
                </span>
                <span className="min-w-0 flex-[3]">{bookBar(b, v)}</span>
                <span className="shrink-0 text-[10.5px] tabular-nums text-muted-foreground">
                  <b className="text-foreground">{me.unit === "MINUTES" && !b.bab ? formatBookAmount(v, me.unit, b.bab) : v}</b>/{formatBookAmount(b.target, me.unit, b.bab)}
                </span>
              </li>
            );
          return (
            <li key={b.id} className="flex items-center gap-2">
              <div className="min-w-0 flex-1">
                <p className="truncate text-[12.5px] font-semibold leading-snug">{b.title}</p>
                <p className="truncate text-[10px] leading-tight text-muted-foreground">
                  {formatBookAmount(b.target, me.unit, b.bab)} · alt {formatBookAmount(b.min, me.unit, b.bab)} ·{" "}
                  {v >= b.target ? (
                    <b className="text-emerald-600 dark:text-emerald-400">hedef ✓</b>
                  ) : v >= b.min ? (
                    <b className="text-amber-600 dark:text-amber-400">alt ✓ · hedefe {formatBookAmount(b.target - v, me.unit, b.bab)}</b>
                  ) : (
                    <b className="text-rose-600 dark:text-rose-400">alt sınıra {formatBookAmount(b.min - v, me.unit, b.bab)}</b>
                  )}
                </p>
                <span className="mt-1 block">{bookBar(b, v)}</span>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <button type="button" aria-label={`${b.title}: ${step} azalt`} disabled={v <= 0} onClick={() => set(b.id, v - step)} className={`flex h-6 w-7 items-center justify-center rounded-md border border-border text-base font-bold disabled:opacity-40 ${press}`}>
                  −
                </button>
                <input
                  type="number"
                  inputMode="numeric"
                  min={0}
                  value={v}
                  onChange={(e) => set(b.id, Number(e.target.value) || 0)}
                  aria-label={`${b.title} okunan`}
                  className="h-6 w-10 rounded-md border border-border bg-background text-center text-[13px] font-bold tabular-nums [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none"
                />
                <button type="button" aria-label={`${b.title}: ${step} artır`} onClick={() => set(b.id, v + step)} className={`flex h-6 w-7 items-center justify-center rounded-md border border-primary/50 text-base font-bold text-primary disabled:opacity-40 ${press}`}>
                  +
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

const MONTHS_SHORT = ["Oca", "Şub", "Mar", "Nis", "May", "Haz", "Tem", "Ağu", "Eyl", "Eki", "Kas", "Ara"];
const shortDay = (k: string) => `${Number(k.slice(8))} ${MONTHS_SHORT[Number(k.slice(5, 7)) - 1]}`;
const addDay = (k: string, n: number) => new Date(Date.parse(k) + n * 86_400_000).toISOString().slice(0, 10);

/** Yöneticinin kefaret teklifi: kaç gün, ne kadar silinecek, ne kadarı silindi ve son günlerde kefaret yapılıp yapılmadığı */
function KefaretOffer({ plan, today, dailyPages, unit, markedToday, weekly }: { plan: NonNullable<NonNullable<Card["me"]>["plan"]>; today: string; dailyPages: number; unit?: "PAGES" | "MINUTES"; markedToday: boolean; weekly?: boolean }) {
  const word = weekly ? "hafta" : "gün";
  const perDay = Math.round(plan.discountTotal / plan.days);
  const used = new Set(plan.usedDays ?? []);
  if (markedToday) used.add(today);
  const pct = plan.discountTotal ? Math.min(100, Math.round((plan.earned / plan.discountTotal) * 100)) : 0;
  // Bugün kefaret okunduysa: payı gün kapanınca düşer, o zamana kadar "bekliyor" olarak görünür
  const pendingPct = markedToday && plan.discountTotal ? Math.min(100 - pct, Math.round((perDay / plan.discountTotal) * 100)) : 0;
  // Son 7 gün (başlangıçtan önceki günler gösterilmez)
  const recent: string[] = [];
  for (let i = 6; i >= 0; i--) {
    const k = addDay(today, -i);
    if (k >= plan.startDay) recent.push(k);
  }
  return (
    <div className="space-y-1 rounded-md bg-teal-500/[0.07] px-2 py-1.5 ring-1 ring-teal-600/20">
      <div className="flex items-center gap-1 text-[10.5px] font-semibold text-teal-700 dark:text-teal-400">
        <BookHeart className="size-3.5 shrink-0" />
        <span className="flex-1 truncate">
          Kefaret teklifi{plan.discountPercent ? ` · %${plan.discountPercent} indirim` : ""}
        </span>
        <span className="tabular-nums">
          {plan.doneDays}
          {markedToday && <span className="opacity-70">+1</span>}/{plan.days} {word}
        </span>
      </div>
      <div className="flex items-center gap-2">
        <span className="flex h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
          <span className="block h-full bg-teal-600" style={{ width: `${pct}%` }} />
          <span className="block h-full bg-teal-600/40" style={{ width: `${pendingPct}%` }} title="Bugünkü kefaret: gün kapanınca borçtan düşer" />
        </span>
        <span className="shrink-0 text-[10px] tabular-nums text-muted-foreground">
          <b className="text-foreground">{plan.earned}</b>/{plan.discountTotal} TL silindi
          {markedToday && <span className="text-teal-700 dark:text-teal-400"> · {weekly ? "bu hafta" : "bugün"} +{perDay} TL</span>}
        </span>
      </div>
      <div className="flex items-center gap-2 text-[10px] text-muted-foreground">
        <span className="min-w-0 flex-1 truncate">
          {weekly ? "Haftada" : "Günde"} <b className="text-foreground">{formatAmount(dailyPages, unit)}</b> · {word} başı <b className="text-foreground">{perDay} TL</b> · kalan {Math.max(0, plan.discountTotal - plan.earned)} TL
        </span>
        <span className="flex shrink-0 gap-[3px]" aria-label="Son günlerde kefaret">
          {recent.map((k) => (
            <span
              key={k}
              title={`${shortDay(k)} · ${used.has(k) ? "kefaret okundu" : k === today ? "bugün" : "kefaret yok"}`}
              className={`size-2 rounded-full ${used.has(k) ? "bg-teal-600" : "bg-muted-foreground/25"} ${k === today ? "ring-1 ring-teal-600 ring-offset-1 ring-offset-card" : ""}`}
            />
          ))}
        </span>
      </div>
    </div>
  );
}

/** Gün kartı butonu: kısa etiket; ayrıntı ipucunda ve yardım satırında. Seçiliyse tekrar basınca geri alınır */
function ChoiceButton({
  className,
  on,
  busy,
  disabled,
  Icon,
  label,
  corner,
  cornerTone,
  fine,
  hint,
  dense,
  toggles = true,
  onClick,
}: {
  className: string;
  on: boolean;
  busy: boolean;
  disabled: boolean;
  Icon: typeof Check;
  label: string;
  corner?: string;
  cornerTone?: string;
  /** Sağ alt çentik: yazılacak ceza ("-10 TL"); sayfa çentiğiyle asla aynı yerde değil */
  fine?: string;
  hint: string;
  /** 4 buton (kefaret) varken bir tık küçük */
  dense?: boolean;
  /** Seçiliyken tekrar basmak geri alır (haftalık kartta hayır) */
  toggles?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      className={`relative inline-flex min-w-0 flex-auto select-none items-center justify-center gap-0.5 whitespace-nowrap rounded-md border-2 font-semibold disabled:pointer-events-none disabled:opacity-50 [&_svg]:shrink-0 ${press} ${dense ? "h-6 px-1 text-[9px] [&_svg]:size-2.5" : "h-7 px-1.5 text-[10px] [&_svg]:size-3"} ${className} ${ring(on)}`}
      aria-pressed={on}
      aria-label={hint}
      title={on && toggles ? `${hint} · tekrar bas: geri al` : hint}
      disabled={disabled}
      onClick={onClick}
    >
      {/* Sağ üst çentik: sayfa / ceza; köşe yuvarlaklığı butonla aynı */}
      {corner && <span className={`absolute -right-0.5 -top-1.5 rounded-md bg-card px-[3px] text-[7.5px] font-bold leading-[10px] ring-1 ${cornerTone ?? ""}`}>{corner}</span>}
      {fine && <span className="absolute -bottom-1.5 -right-0.5 rounded-md bg-card px-[3px] text-[7.5px] font-bold leading-[10px] text-rose-700 ring-1 ring-rose-500/60 dark:text-rose-300">{fine}</span>}
      {busy ? <Spinner /> : <Icon />}
      <span className="truncate">{label}</span>
    </button>
  );
}

/** Tüm eserler için hangi toplu seçim aktif (geri almak için aynı butona basılır) */
function wholeChoice(books: { pages: number | null; target: number; min: number }[]): Choice | null {
  if (!books.length || books.some((b) => b.pages == null)) return null;
  if (books.every((b) => b.pages! >= b.target)) return "all";
  if (books.every((b) => b.pages === 0)) return "none";
  if (books.every((b) => b.pages === b.min)) return "min";
  return null;
}
// Seçili buton belirgin çerçeveli; basınca küçülüp kararır (dokunma geri bildirimi)
// Seçili: dış çerçeve yok; butonun kendi kenar rengi koyulaşır ve içe basık görünür
const ring = (on: boolean) => (on ? "border-black/35 dark:border-white/85 shadow-[inset_0_2px_5px_rgba(0,0,0,0.35)]" : "border-transparent");
// Basınca: yumuşak, tok küçülme + kararma + içe basık gölge
const press =
  "transition-[transform,filter,box-shadow,border-color] duration-150 ease-out active:scale-[0.93] active:brightness-90 active:shadow-[inset_0_2px_6px_rgba(0,0,0,0.35)]";

function Spinner() {
  return <span className="size-3.5 animate-spin rounded-full border-2 border-current border-t-transparent" />;
}

/** Okuyanların oranı: büyük bar + kısa sayı (ayrıntı üzerine gelince) */
function DayProgress({ card }: { card: Card }) {
  const total = card.read.length + card.min.length + card.none.length + card.pending.length;
  const done = card.read.length + card.min.length;
  const kef = card.read.filter((p) => p.kefaret).length;
  if (!total) return null;
  return (
    <div
      className="flex items-center gap-2"
      title={`${card.read.length} okudu${kef ? ` (${kef} kefaret)` : ""} · ${card.min.length} alt sınır · ${card.none.length} okumadı · ${card.pending.length} bekleniyor`}
    >
      {card.weekBar?.length ? (
        <WeekBar bars={card.weekBar} weekKey={card.dayKey} today={card.open && card.weekly ? 6 - card.weekly.daysLeft : -1} />
      ) : (
      <div className="flex h-2.5 flex-1 overflow-hidden rounded-full bg-muted">
        {/* Kefaret okuyanlar ayrı renkte: diğerlerinden fazlasını okudukları belli olsun */}
        <span className="bg-teal-600" style={{ width: `${(kef / total) * 100}%` }} />
        <span className="bg-emerald-500" style={{ width: `${((card.read.length - kef) / total) * 100}%` }} />
        <span className="bg-amber-500" style={{ width: `${(card.min.length / total) * 100}%` }} />
        <span className="bg-rose-500" style={{ width: `${(card.none.length / total) * 100}%` }} />
      </div>
      )}
      <span className="shrink-0 text-xs font-bold tabular-nums">
        {done}
        <span className="font-semibold text-muted-foreground">/{total}</span>
      </span>
    </div>
  );
}

const WEEK_PART: Record<string, string> = { g: "bg-emerald-500", o: "bg-amber-500", r: "bg-rose-500" };
const DOW_SHORT = ["Pz", "Pt", "Sa", "Ça", "Pe", "Cu", "Ct"];
/** Haftalık çubuğun d. bölümünün gün kısaltması (son bölüm hesap günü) */
const weekDow = (weekKey: string, d: number) => DOW_SHORT[(new Date(Date.parse(weekKey)).getUTCDay() + d + 1) % 7];
/** Haftalık çubuk: 7 gün bölümü, her bölümde kişilerin o günkü parçası kişi sırasıyla (yeşil hedef, turuncu alt sınır); altında gün kısaltması */
function WeekBar({ bars, weekKey, today }: { bars: string[]; weekKey: string; today: number }) {
  return (
    <div className="flex flex-1 flex-col gap-0.5">
      <div className="flex h-2.5 gap-[2px] overflow-hidden rounded-full">
        {Array.from({ length: 7 }, (_, d) => (
          <div key={d} className="flex flex-1 bg-muted" title={d === 6 ? `${weekDow(weekKey, d)} · hesap günü` : weekDow(weekKey, d)}>
            {bars.map((b, i) => (
              <span key={i} className={`flex-1 ${WEEK_PART[b[d]] ?? ""} ${i ? "border-l border-card/60" : ""}`} />
            ))}
          </div>
        ))}
      </div>
      <div className="flex gap-[2px]">
        {Array.from({ length: 7 }, (_, d) => (
          <span key={d} className={`flex-1 text-center text-[8.5px] leading-none ${d === today ? "font-bold text-primary" : d === 6 ? "font-semibold text-foreground" : "text-muted-foreground"}`}>
            {weekDow(weekKey, d)}
          </span>
        ))}
      </div>
    </div>
  );
}

/**
 * Günün hasılatı: kasanın o gün alacağı ceza. Kartın üst kenarının ortasında, kenarlığa bitişik küçük çıkıntı.
 * Gün açıkken bildirmeyenler okumadı sayılır (en kötü durum); okudukça düşer.
 */
function RevenueTab({ card, hidden }: { card: Card; hidden?: boolean }) {
  if (card.penaltyTotal == null) return null;
  const v = card.penaltyTotal;
  return (
    <span
      title={card.penaltyFinal ? "Bu gün yazılan cezalar" : "Bildirmeyenler okumadı sayılır; okudukça düşer"}
      className={`absolute -top-2.5 left-1/2 z-[1] -translate-x-1/2 whitespace-nowrap rounded-full border border-border bg-card px-2.5 py-0.5 text-[10px] font-semibold leading-4 text-muted-foreground shadow-xs transition-opacity duration-300 ${hidden ? "opacity-0" : ""}`}
    >
      Günün hasılatı <b className={v ? "text-rose-600 dark:text-rose-400" : "text-emerald-600"}>{v} TL</b>
    </span>
  );
}

/**
 * Kartın üst kenarına bitişik sekme: normalde "Günün hasılatı"; okuma bildirilince bir an kısa bilgi
 * ("Hedefe ulaşıldı ✓", "Bildirim geri alındı"…) belirir, sonra akıcı biçimde kaybolup hasılata döner.
 */
function TopTab({ card, groupId }: { card: Card; groupId: string }) {
  const notice = useCardNotice(groupId);
  return (
    <>
      <RevenueTab card={card} hidden={!!notice} />
      {notice && (
        <span
          key={notice.at}
          role="status"
          className={`notice-pop absolute -top-2.5 left-1/2 z-[2] -translate-x-1/2 whitespace-nowrap rounded-full border bg-card px-2.5 py-0.5 text-[10px] font-semibold leading-4 shadow-xs ${notice.tone === "info" ? "border-border text-muted-foreground" : "border-emerald-500/70 text-emerald-700 dark:text-emerald-400"}`}
        >
          {notice.text}
        </span>
      )}
    </>
  );
}

/** Süre / kapandı göstergesi */
function DeadlinePill({ card, withClock }: { card: Card; withClock?: boolean }) {
  if (!card.open)
    return (
      <span className="badge shrink-0 bg-muted text-muted-foreground">
        <Lock /> Kapandı
      </span>
    );
  return (
    <span className="shrink-0 text-right leading-tight">
      <span className="flex items-center justify-end gap-1 text-xs">
        <Clock className="size-3.5 text-muted-foreground" />
        <Countdown to={card.deadline} className="font-bold" />
      </span>
      {withClock && <span className="block text-[10px] text-muted-foreground">Son bildirim {formatClock(card.deadline)}</span>}
    </span>
  );
}

/** Kategori çipleri: üst üste profil resimleri + sayı; dokununca isimler açılır */
/** Gün kapanmadan önceki son 1 dakika (bildirim süresi) */
function useLastMinute(deadline: string, open: boolean) {
  const [urgent, setUrgent] = useState(false);
  useEffect(() => {
    if (!open) return;
    const end = Date.parse(deadline);
    const tick = () => {
      const left = end - Date.now();
      setUrgent(left > 0 && left <= 60_000);
    };
    const t0 = setTimeout(tick, 0);
    const t1 = setTimeout(tick, Math.max(0, end - 60_000 - Date.now()));
    const t2 = setTimeout(tick, Math.max(0, end - Date.now() + 50));
    return () => {
      clearTimeout(t0);
      clearTimeout(t1);
      clearTimeout(t2);
      setUrgent(false);
    };
  }, [deadline, open]);
  return urgent;
}

/** Son dakikada kartın kırmızı kenarı yanıp söner */
function BlinkBorder({ on }: { on: boolean }) {
  if (!on) return null;
  return <span aria-hidden className="border-blink pointer-events-none absolute -inset-px rounded-[inherit] border-2 border-primary" />;
}

const CHIP_AVATAR = 24;

/** Rozete sığan avatar sayısı: satırın tamamını doldurana kadar avatar, sonra "+N" (rozet boyutu değişmez) */
function chipCapacity(row: number, count: number) {
  const step = CHIP_AVATAR - 8;
  const text = 16 + String(count).length * 7 + 22;
  return Math.max(1, Math.floor((row - text - CHIP_AVATAR) / step) + 1);
}

/** İsmin sağ üst köşesinde hafif eğik alev; içinde küçük gün sayısı (tam seri yeşil). big: sohbette ismin yanında, bir tık büyük */
export function StreakFlame({ s, className = "absolute -right-1.5 -top-2 rotate-12", big }: { s: { n: number; full: boolean; w?: boolean } | null | undefined; className?: string; big?: boolean }) {
  if (!s || s.n < 3) return null;
  return (
    <span className={`pointer-events-none flex shrink-0 items-center justify-center ${big ? "size-5" : "size-4"} ${className}`} title={`${s.n} ${s.w ? "hafta" : "gün"} ${s.full ? "tam seri" : "seri"}`}>
      <Flame className={`absolute ${big ? "size-5" : "size-4"} ${s.full ? "text-emerald-500" : "text-orange-500"}`} fill="currentColor" strokeWidth={1.5} />
      <span className={`relative font-bold leading-none text-white ${big ? "top-[2.5px] text-[8px]" : "top-[2px] text-[6.5px]"}`}>{s.n}</span>
    </span>
  );
}

/**
 * Kim okudu rozetleri: yalnızca avatarlar, simge ve sayı. Rozetler boyutlarını koruyup yan yana dizilir,
 * satırı doldurur; ancak sığmayınca alt satıra geçer. En kalabalık rozet başta.
 * Basınca açılan alanda rozetin adı (Okudu, Bekleniyor…) çerçevenin üstündeki küçük etikette yazar.
 */
function CategoryChips({ card, interactive }: { card: Card; interactive?: boolean }) {
  const [open, setOpen] = useState<CatKey | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(e.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
    // Rozetler sonradan belirirse ölçüm yeniden kurulur
  }, [card.read.length + card.min.length + card.none.length + card.pending.length > 0]);
  const simple = !!(card as { simple?: boolean }).simple;
  // Kefaret okuyanlar "Okudu"dan ayrı, kendi renginde gösterilir
  const lists: Record<CatKey, Card["read"]> = simple
    ? { kefaret: [], read: card.read, min: [], none: [], pending: card.pending }
    : { kefaret: card.read.filter((p) => p.kefaret), read: card.read.filter((p) => !p.kefaret), min: card.min, none: card.none, pending: card.pending };
  const all = simple ? SIMPLE_CATS : CATS;
  // En kalabalık rozet her zaman en üstte (eşitse sabit sıra: okudu, alt sınır, okumadı, bekleniyor)
  const cats = all.filter((c) => lists[c.key].length).sort((a, b) => lists[b.key].length - lists[a.key].length);
  const sel = cats.find((c) => c.key === open);
  if (!cats.length) return null;
  return (
    <div className={sel ? "space-y-2.5" : "space-y-1.5"}>
      <div ref={ref} className="flex flex-wrap justify-center gap-1.5">
        {cats.map(({ key, label, Icon, tone, bg }) => {
          const people = lists[key];
          const cap = width ? chipCapacity(width, people.length) : 6;
          const max = people.length > cap ? Math.max(1, cap - 1) : people.length;
          const body = (
            <>
              <AvatarStack people={people} size={CHIP_AVATAR} max={max} />
              <span className={`flex shrink-0 items-center gap-0.5 text-[11px] font-bold ${tone}`}>
                <Icon className="size-3.5" strokeWidth={2.5} />
                {people.length}
              </span>
            </>
          );
          const cls = `inline-flex items-center gap-1.5 rounded-full py-px pl-0.5 pr-2.5 ${bg}`;
          return interactive ? (
            <button key={key} onClick={() => setOpen((o) => (o === key ? null : key))} aria-expanded={open === key} aria-label={`${label} ${people.length}`} title={label} className={`${cls} transition-colors ${open === key ? "ring-1 ring-inset ring-current " + tone : "hover:brightness-95"}`}>
              {body}
            </button>
          ) : (
            <span key={key} title={label} className={cls}>
              {body}
            </span>
          );
        })}
      </div>
      {sel && (
        // İsimler ortadan dizilir; rozetin adı çerçevenin üst kenarındaki küçük etikette (yer kaplamaz)
        <div className={`relative rounded-lg border border-current/25 px-1.5 pb-1.5 pt-2.5 ${sel.bg} ${sel.tone}`}>
          <span className="absolute -top-2 left-1/2 flex h-4 -translate-x-1/2 items-center gap-0.5 rounded-full border border-current/25 bg-card px-1.5 text-[9px] font-semibold leading-none">
            <sel.Icon className="size-2.5" strokeWidth={3} />
            {sel.label}
          </span>
          <div className="flex flex-wrap justify-center gap-x-1 gap-y-2.5">
            {lists[sel.key].map((p) => (
              // Ekip çerçevesi: tüm kenar ince ve hafif saydam altın / gümüş / bronz; yazı kutunun tam ortasında
              <span
                key={p.id}
                className={`relative inline-flex h-[21px] items-center justify-center gap-1 rounded-full border bg-card/70 px-2 text-center text-[11px] font-semibold leading-none ${p.tier ? "border-[0.4px]" : "border-border"}`}
                style={p.tier ? { borderColor: TIER_COLOR[p.tier] + (p.tier === "silver" ? "" : "cc") } : undefined}
              >
                {p.name}
                {p.kefaret ? <BookHeart className="size-3 text-teal-600 dark:text-teal-400" aria-label="Kefaret okuması" /> : null}
                {p.pages != null && p.pages > 0 && <span className="opacity-70">· {p.unit === "MINUTES" ? formatAmount(p.pages, p.unit) : p.pages}</span>}
                {p.tier && <EdgeNotches tier={p.tier} offset={0.2} d={2.8} />}
                <StreakFlame s={p.streak} />
                <MiniBadge tag={p.badge} />
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/** Kart başlığı: günlükte "4 Kasım Çarşamba", haftalıkta "13 – 19 Aralık" */
const cardTitle = (card: Card) => (card.weekly ? formatWeekRange(card.dayKey) : formatDayLong(card.dayKey));

/** Sohbetin ortasında duran gün kartı */
export function DayCardFull({ card, groupId, onReported }: { card: Card; groupId: string; onReported?: () => void }) {
  const urgent = useLastMinute(card.deadline, card.open);
  return (
    <div id={`gun-${card.dayKey}`} className="relative mx-auto w-full max-w-md scroll-mt-24 space-y-2.5 rounded-2xl border border-border bg-card p-3 pt-3.5 shadow-sm">
      <BlinkBorder on={urgent} />
      <TopTab card={card} groupId={groupId} />
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[10px] font-bold uppercase leading-tight tracking-wider text-primary">{card.weekly ? "Haftalık kart" : "Okuma günü"}</p>
          <h3 className="truncate font-serif text-[15px] font-bold leading-snug">{cardTitle(card)}</h3>
        </div>
        <DeadlinePill card={card} withClock />
      </div>
      <DayProgress card={card} />
      <CategoryChips card={card} interactive />
      {card.open && card.me && (
        <div className="space-y-1.5 border-t border-border pt-2.5">
          {(card.me.teamName || !card.me.eligible) && (
            <p className="text-[11px] text-muted-foreground">
              {card.me.teamName && <b className="text-foreground">{card.me.teamName} ekibi</b>}
              {card.me.teamName && !card.me.eligible && " · "}
              {!card.me.eligible && (card.weekly ? "bu hafta katıldığın için ceza yazılmaz" : "bugün katıldığın için ceza yazılmaz")}
            </p>
          )}
          <ReportControls groupId={groupId} card={card} onDone={onReported} />
        </div>
      )}
    </div>
  );
}

/** Bugün sayfasındaki sade kart; tıklanınca grubun sohbetinde bu güne gider */
export function DayCardMini({ card, groupId, groupName }: { card: Card; groupId: string; groupName: string }) {
  const urgent = useLastMinute(card.deadline, card.open);
  const router = useRouter();
  const href = `/gruplar/${groupId}#gun-${card.dayKey}`;
  return (
    <div
      role="link"
      tabIndex={0}
      onClick={() => router.push(href)}
      onKeyDown={(e) => e.key === "Enter" && router.push(href)}
      onMouseEnter={() => router.prefetch(href)}
      className="card relative mt-2 cursor-pointer space-y-2.5 p-3 pt-3.5 transition-colors hover:border-primary/40"
    >
      <BlinkBorder on={urgent} />
      <TopTab card={card} groupId={groupId} />
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate font-serif text-[15px] font-bold leading-snug">{groupName}</p>
          <p className="text-[11px] leading-tight text-muted-foreground">{card.weekly ? `Haftalık · ${cardTitle(card)}` : formatDayLong(card.dayKey)}</p>
        </div>
        <DeadlinePill card={card} />
      </div>
      <DayProgress card={card} />
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1">
          <CategoryChips card={card} />
        </div>
        <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
      </div>
      {card.open && card.me && (
        <>
          {!card.me.eligible && <p className="text-[11px] text-muted-foreground">Bugün katıldığın için ceza yazılmaz</p>}
          <ReportControls groupId={groupId} card={card} compact />
        </>
      )}
    </div>
  );
}

/** Sohbette gün kartı ekranda değilken başlığın altında duran kısayol: temel bilgi + temel butonlar */
export function DayShortcut({ card, groupId, onJump, onReported }: { card: Card; groupId: string; onJump: () => void; onReported?: () => void }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [busy, setBusy] = useState<string | null>(null);
  const total = card.read.length + card.min.length + card.none.length + card.pending.length;
  const done = card.read.length + card.min.length;
  const me = card.me;
  const weekToday = card.weekly ? ({ all: "read", min: "min", none: "none" } as const)[card.weekly.today ?? "none"] : null;
  const myState = card.weekly && me ? (me.kefaret > 0 ? "kefaret" : card.weekly.today ? weekToday : null) : me?.pages == null ? null : me.kefaret > 0 ? "kefaret" : me.pages >= me.target ? "read" : me.pages >= me.min && me.pages > 0 ? "min" : "none";
  const plan = me?.plan ?? null;

  function send(choice: Choice | "kefaret" | "erase") {
    setBusy(choice);
    start(async () => {
      const fd = new FormData();
      fd.set("groupId", groupId);
      fd.set("choice", choice);
      fd.set(card.weekly && choice !== "kefaret" ? "stack" : "toggle", "1");
      await reportReading(null, fd);
      setBusy(null);
      onReported ? onReported() : router.refresh();
    });
  }

  // Gün kartındaki butonlarla aynı: kefaret (varsa) en başta, sağ üst çentikte sayfa / ceza
  const btns: { key: Choice | "kefaret" | "erase"; state: string; label: string; corner?: string; fine?: string; tone: string; Icon: typeof Check; on: string }[] = [
    ...(plan && me
      ? [{ key: "kefaret" as const, state: "kefaret", label: "Kefaret", corner: formatAmount(me.target + plan.dailyExtra, me.unit), tone: "text-teal-700 ring-teal-600/70", Icon: BookHeart, on: "bg-teal-600 text-white border-teal-600" }]
      : []),
    { key: "all", state: "read", label: "Okudum", corner: me ? (card.weekly && card.weekly.daysLeft > 0 ? `+${formatAmount(card.weekly.daily, me.unit)}` : formatAmount(me.target, me.unit)) : undefined, tone: "text-emerald-700 ring-emerald-600/70", Icon: CheckCheck, on: "bg-emerald-600 text-white border-emerald-600" },
    { key: "min", state: "min", label: "Alt sınır", corner: me ? (card.weekly && card.weekly.daysLeft > 0 ? `+${formatAmount(card.weekly.dailyMin, me.unit)}` : formatAmount(me.min, me.unit)) : undefined, fine: card.weekly && card.weekly.daysLeft > 0 ? undefined : me?.fine?.min ? `-${me.fine.min} TL` : undefined, tone: "text-amber-700 ring-amber-500/70", Icon: Check, on: "bg-amber-500 text-white border-amber-500" },
    card.weekly
      ? { key: "erase", state: "erase", label: "Geri al", corner: card.weekly.erase ? `-${formatAmount(card.weekly.erase, me?.unit)}` : undefined, tone: "text-rose-700 ring-rose-500/60", Icon: Undo2, on: "" }
      : { key: "none", state: "none", label: "Okumadım", fine: me?.fine ? `-${me.fine.none} TL` : undefined, tone: "text-rose-700 ring-rose-500/60", Icon: X, on: "bg-rose-500 text-white border-rose-500" },
  ];

  return (
    <div className="flex items-center gap-2 border-b border-border bg-card/95 px-3 py-0.5 backdrop-blur">
      <button onClick={onJump} className="flex min-w-0 flex-1 items-center gap-2 text-left" aria-label="Gün kartına git">
        <span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
          <BookOpen className="size-3.5" />
        </span>
        <span className="min-w-0 leading-tight">
          <span className="block truncate text-xs font-bold">{card.weekly ? `Hafta · ${cardTitle(card)}` : formatDayLong(card.dayKey)}</span>
          <span className="flex items-center gap-1 text-[11px] text-muted-foreground">
            {card.open ? <Countdown to={card.deadline} className="font-semibold" /> : "Kapandı"}
            <span>·</span>
            <span>
              {done}/{total} okudu
            </span>
          </span>
        </span>
      </button>
      {card.open && me ? (
        <div className="flex shrink-0 gap-2 pb-1 pt-1">
          {btns.map(({ key, state, label, corner, fine, tone, Icon, on }) => (
            <button
              key={key}
              disabled={pending}
              onClick={() => send(key)}
              aria-pressed={myState === state}
              title={label}
              className={`relative flex h-6 items-center gap-1 rounded-md border px-1.5 text-[10px] font-semibold disabled:opacity-60 ${press} ${myState === state ? on : "border-border bg-card hover:bg-muted"}`}
            >
              {corner && <span className={`absolute -right-0.5 -top-1.5 rounded-md bg-card px-[3px] text-[7px] font-bold leading-[9px] ring-1 ${tone}`}>{corner}</span>}
              {fine && <span className="absolute -bottom-1.5 -right-0.5 rounded-md bg-card px-[3px] text-[7px] font-bold leading-[9px] text-rose-700 ring-1 ring-rose-500/60">{fine}</span>}
              {busy === key ? <Spinner /> : <Icon className="size-3" strokeWidth={2.5} />}
              <span className="hidden min-[400px]:inline">{label}</span>
            </button>
          ))}
        </div>
      ) : (
        <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
      )}
    </div>
  );
}

/** Kişiye verilen rozet: ismin sol üst köşesinde küçük ve hafif eğik (iyi: yeşil, latife: turuncu kesik çizgili) */
function MiniBadge({ tag }: { tag?: Card["read"][number]["badge"] }) {
  if (!tag) return null;
  const good = tag.kind === "GOOD";
  return (
    <span
      title={good ? "İyi rozet: 7 gün üst üste tam okudu" : "Latife rozeti: 7 gün tam okuyamadı"}
      className={`pointer-events-none absolute -left-1 -top-1.5 z-[1] inline-flex max-w-16 -rotate-[8deg] items-center gap-px truncate whitespace-nowrap px-[3px] text-[6px] font-semibold leading-[8px] ${good ? "rounded-full bg-emerald-500/90 text-white" : "rounded-[2px] border-[0.5px] border-orange-400 bg-orange-50/90 text-orange-800 dark:bg-orange-950 dark:text-orange-300"}`}
    >
      {good ? <Sparkles className="size-1.5 shrink-0" strokeWidth={3} /> : <Snail className="size-1.5 shrink-0" strokeWidth={3} />}
      <span className="truncate">{tag.label}</span>
    </span>
  );
}
