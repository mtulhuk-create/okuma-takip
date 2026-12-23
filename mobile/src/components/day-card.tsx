import { router } from "expo-router";
import { BookHeart, BookOpen, Flame, Check, CheckCheck, ChevronRight, Clock, CloudOff, Info, Link2, Lock, Redo2, Snail, Sparkles, Undo2, X, type LucideIcon } from "lucide-react-native";
import { memo, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, Text, TextInput, View, Platform, Vibration, Animated, useColorScheme, type StyleProp, type ViewStyle } from "react-native";
import { useAction } from "@/lib/api";
import { setLocalWeek, useLocalCard } from "@/lib/week-bar";
import { useOfflineQueue } from "@/lib/offline";
import { DAY_NAMES, formatDayLong, formatClock, formatWeekRange } from "@/lib/format";
import { fonts, KEFARET, radius, STATE, useColors } from "@/lib/theme";
import { NOTICE_MS, useCardNotice } from "@/lib/card-notice";
import { formatAmount, toPages, type BadgeTag, type DayCard as Card, type ReadUnit, formatBookAmount } from "@/lib/types";
import { Countdown } from "./countdown";
import { Avatar, EdgeNotches, Row, TIER_COLORS } from "./ui";

type Cat = { key: "kefaret" | "read" | "min" | "none" | "pending"; label: string; Icon: LucideIcon; color: (c: ReturnType<typeof useColors>) => string };
const CATS: Cat[] = [
  { key: "kefaret", label: "Kefaret", Icon: BookHeart, color: () => STATE.kefaret },
  { key: "read", label: "Okudu", Icon: CheckCheck, color: () => STATE.read },
  { key: "min", label: "Alt sınır", Icon: Check, color: () => STATE.min },
  { key: "none", label: "Okumadı", Icon: X, color: () => STATE.none },
  { key: "pending", label: "Bekleniyor", Icon: Clock, color: (c) => c.mutedForeground },
];

export function AvatarStack({ people, size = 26, max = 5 }: { people: { id: string; name: string; imageUrl: string | null; initial?: string; tier?: "gold" | "silver" | "bronze" }[]; size?: number; max?: number }) {
  const c = useColors();
  const rest = people.length - max;
  return (
    <View style={{ flexDirection: "row" }}>
      {people.slice(0, max).map((p, i) => (
        <View key={p.id} style={{ marginLeft: i ? -7 : 0, borderWidth: 1.5, borderColor: c.card, borderRadius: size }}>
          <Avatar name={p.name} uri={p.imageUrl} initial={p.initial} seed={p.id} size={size} frame={p.tier} />
        </View>
      ))}
      {rest > 0 && (
        <View style={{ marginLeft: -7, width: size + 3, height: size + 3, borderRadius: size, backgroundColor: c.muted, borderWidth: 1.5, borderColor: c.card, alignItems: "center", justifyContent: "center" }}>
          <Text style={{ fontFamily: fonts.bold, fontSize: 10, color: c.mutedForeground }}>+{rest}</Text>
        </View>
      )}
    </View>
  );
}

type BookChoice = "read" | "min" | "none";

/** Tüm eserler için hangi toplu seçim aktif (geri almak için aynı butona basılır) */
function wholeChoice(books: { pages: number | null; target: number; min: number }[]): "all" | "min" | "none" | null {
  if (!books.length || books.some((b) => b.pages == null)) return null;
  if (books.every((b) => b.pages! >= b.target)) return "all";
  if (books.every((b) => b.pages === 0)) return "none";
  if (books.every((b) => b.pages === b.min)) return "min";
  return null;
}
function bookState(b: { pages: number | null; target: number; min: number }): BookChoice | "partial" | null {
  if (b.pages == null) return null;
  if (b.pages >= b.target) return "read";
  if (b.pages === 0) return "none";
  return b.pages >= b.min ? "min" : "partial";
}

/** Eser satırları (sağda ikonlu butonlar) + altta yan yana tümü için butonlar */
export function ReportControls({ groupId, card, compact, onDone }: { groupId: string; card: Card; compact?: boolean; onDone?: () => void }) {
  const c = useColors();
  const action = useAction();
  const me = card.me!;
  const busy = (key: string) => action.isPending && action.variables?.body?.key === key;
  // toggle: aynı butona tekrar basılırsa bildirim geri alınır (beklemeye döner)
  // dayKey: internet yoksa işlem bu güne ait olarak sıraya alınır
  // Basışlar sıraya girer: hızlı art arda basışların hiçbiri kaybolmaz, birbirini ezmez (sunucuya sırayla gider)
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const send = (body: Record<string, unknown>, key: string, toggle = true, quiet = false) => {
    if (!quiet) tap();
    const vars = { name: "reportReading", quiet, body: { groupId, dayKey: card.dayKey, ...body, key, ...(toggle ? { toggle: "1" } : {}) } };
    queue.current = queue.current.then(() => action.mutateAsync(vars).then(() => onDone?.(), () => {}));
  };
  // Haftalık kart: Okudum / Alt sınır her basışta ekler (tekrar basmak geri almaz); geri alma ayrı düğmeyle
  const stack = !!card.weekly;
  const presses = card.weekly?.presses ?? 0;
  const erased = card.weekly?.lastOp === "erase";
  const eraseN = card.weekly?.erase ?? 0;
  const BTNS: { key: BookChoice; Icon: LucideIcon; color: string }[] = [
    { key: "read", Icon: CheckCheck, color: STATE.read },
    { key: "min", Icon: Check, color: STATE.min },
    { key: "none", Icon: X, color: STATE.none },
  ];
  // Haftalıkta seçili buton bugünün işaretidir (Okudum / Alt sınır / Okumadım o günün okuması)
  const active = me.kefaret ? "kefaret" : card.weekly ? (card.weekly.today ?? null) : wholeChoice(me.books);
  // Haftalıkta hesap gününden önce butonlar günlük hedefi (alt sınırı) ekler; hesap günü haftanın tamamını doldurur
  const dayMode = !!card.weekly && card.weekly.daysLeft > 0;
  const btnTarget = dayMode ? card.weekly!.daily : me.target;
  const btnMin = dayMode ? card.weekly!.dailyMin : me.min;
  const plan = me.plan ?? null;
  const fine = me.fine;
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
  const dense = !!plan; // 4 buton varken bir tık küçük
  const selectedBorder = useColorScheme() === "dark" ? "rgba(255,255,255,0.85)" : "rgba(0,0,0,0.35)";
  // Kısa etiketler; ayrıntılar butonların altındaki yardım satırında
  // Renkler okuma takip tablosuyla aynı; sağ üst çentik sayfa, sağ alt çentik ceza ("-10 TL")
  const bottom: { key: string; label: string; hint: string; corner?: string; fine?: string; Icon: LucideIcon; color: string; body: Record<string, unknown> }[] = [
    ...(plan
      ? [{ key: "kefaret", label: "Kefaret", hint: `Kefaret okuması: bugün ${formatAmount(me.target + plan.dailyExtra, me.unit, true)}`, corner: formatAmount(me.target + plan.dailyExtra, me.unit), Icon: BookHeart, color: STATE.kefaret, body: { choice: "kefaret" } }]
      : []),
    { key: "all", label: "Okudum", hint: dayMode ? `Bugünkü okuma: haftaya +${formatAmount(btnTarget, me.unit, true)}` : `Okudum: ${formatAmount(btnTarget, me.unit, true)}`, corner: (dayMode ? "+" : "") + formatAmount(btnTarget, me.unit), Icon: CheckCheck, color: STATE.read, body: stack ? { choice: "all", stack: "1" } : { choice: "all" } },
    { key: "min", label: "Alt sınır", hint: dayMode ? `Bugün alt sınır: haftaya +${formatAmount(btnMin, me.unit, true)}` : `Alt sınırı okudum: ${formatAmount(btnMin, me.unit, true)}${fine?.min ? `, ${fine.min} TL ceza` : ""}`, corner: (dayMode ? "+" : "") + formatAmount(btnMin, me.unit), fine: !dayMode && fine?.min ? `-${fine.min} TL` : undefined, Icon: Check, color: STATE.min, body: stack ? { choice: "min", stack: "1" } : { choice: "min" } },
    // Haftalık: Okumadım yerine Geri al; okumaları sondan başa gün gün siler
    stack
      ? { key: "erase", label: "Geri al", hint: eraseN ? `Son okumayı sil: haftadan -${formatAmount(eraseN, me.unit, true)}` : "Silinecek okuma yok", corner: eraseN ? `-${formatAmount(eraseN, me.unit)}` : undefined, Icon: Undo2, color: STATE.none, body: { choice: "erase", stack: "1" } }
      : { key: "none", label: "Okumadım", hint: fine ? `Okumadım: ${fine.none} TL ceza` : "Okumadım", fine: fine ? `-${fine.none} TL` : undefined, Icon: X, color: STATE.none, body: { choice: "none" } },
  ];
  return (
    <View style={{ gap: compact ? 6 : 8 }}>
      {card.weekly ? (
        // Haftalık kart: hesap günü okunan miktar − / + (5'er) ile girilir ve kendiliğinden kaydedilir; diğer günler yalnızca hedefler görünür
        <WeeklyInput storeKey={`${groupId}:${card.dayKey}`} card={card} busy={busy("week")} saving={action.isPending} onSave={(v) => send({ choice: "pages", bookPages: JSON.stringify(v) }, "week", false, true)} />
      ) : (
      <View style={{ borderWidth: 1, borderColor: c.border, borderRadius: 10 }}>
        {me.books.map((b, i) => {
          const st = bookState(b);
          return (
            <Row key={b.id} gap={8} style={{ paddingHorizontal: 10, paddingVertical: 6, borderTopWidth: i ? 1 : 0, borderTopColor: c.border }}>
              <BookOpen size={14} color={c.primary} />
              <View style={{ flex: 1 }}>
                <Text numberOfLines={1} style={{ fontFamily: fonts.semibold, fontSize: 13, color: c.foreground }}>
                  {b.title}
                </Text>
                <Text style={{ fontFamily: fonts.regular, fontSize: 10, color: c.mutedForeground }}>
                  Hedef {b.target}
                  {b.bab ? " bab" : ""} · alt sınır {b.min}
                  {plan ? <Text style={{ color: KEFARET }}> · kefaret {kefPages.get(b.id)}</Text> : null}
                  {b.pages != null ? <Text style={{ fontFamily: fonts.semibold, color: c.foreground }}> · {formatBookAmount(b.pages, me.unit, b.bab)}</Text> : null}
                </Text>
                {b.linked?.length ? (
                  <Row gap={3}>
                    <Link2 size={11} color={c.info} />
                    <Text numberOfLines={1} style={{ flexShrink: 1, fontFamily: fonts.semibold, fontSize: 10, color: c.info }}>
                      {b.linked.join(", ")} ile ortak
                    </Text>
                  </Row>
                ) : null}
              </View>
              {plan && (
                <Pressable
                  accessibilityLabel={`${b.title}: kefaret okuması`}
                  disabled={action.isPending}
                  onPress={() => send({ choice: "kefaret" }, `${b.id}-kefaret`)}
                  style={({ pressed }) => [{ width: 30, height: 30, borderRadius: 7, borderWidth: 1, borderColor: active === "kefaret" ? KEFARET : KEFARET + "66", backgroundColor: active === "kefaret" ? KEFARET : c.card, alignItems: "center", justifyContent: "center" }, pressFx(pressed)]}
                >
                  {busy(`${b.id}-kefaret`) ? <ActivityIndicator size="small" color={active === "kefaret" ? "#fff" : KEFARET} /> : <BookHeart size={15} color={active === "kefaret" ? "#fff" : KEFARET} strokeWidth={2.4} />}
                </Pressable>
              )}
              {BTNS.map(({ key, Icon, color }) => {
                const on = st === key;
                const k = `${b.id}-${key}`;
                return (
                  <Pressable
                    key={key}
                    accessibilityLabel={`${b.title}: ${key === "read" ? "Okudum" : key === "min" ? "Alt sınırı okudum" : "Okumadım"}`}
                    disabled={action.isPending}
                    onPress={() => send({ bookId: b.id, bookChoice: key }, k)}
                    style={({ pressed }) => [{ width: 30, height: 30, borderRadius: 7, borderWidth: 1, borderColor: on ? color : c.border, backgroundColor: on ? color : c.card, alignItems: "center", justifyContent: "center" }, pressFx(pressed)]}
                  >
                    {busy(k) ? <ActivityIndicator size="small" color={on ? "#fff" : color} /> : <Icon size={15} color={on ? "#fff" : c.mutedForeground} strokeWidth={2.6} />}
                  </Pressable>
                );
              })}
            </Row>
          );
        })}
      </View>
      )}
      {plan && <KefaretOffer plan={plan} today={card.dayKey} dailyPages={me.target + plan.dailyExtra} unit={me.unit} markedToday={!!me.kefaret} weekly={!!card.weekly} />}
      {/* Butonlar arası daha geniş, butonlar bir tık dar */}
      <Row gap={10} style={{ paddingTop: 4, paddingBottom: 5, paddingHorizontal: 6 }}>
        {bottom.map((b) => {
          const fg = "#fff";
          return (
            <Tappable
              key={b.key}
              disabled={!stack && action.isPending}
              onPress={() => send(b.body, b.key, !b.body.stack)}
              accessibilityLabel={b.hint}
              selected={active === b.key}
              outerStyle={{ flexGrow: 1, flexShrink: 1 }}
              style={{
                height: dense ? 26 : 30,
                borderRadius: radius,
                // Seçili: dış çerçeve yok, butonun kendi kenar rengi değişir
                borderWidth: 2,
                borderColor: active === b.key ? selectedBorder : "transparent",
                backgroundColor: b.color,
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "center",
                gap: dense ? 2 : 3,
                paddingHorizontal: dense ? 3 : 5,
              }}
            >
              {b.corner && (
                // Sağ üst çentik: sayfa; köşe yuvarlaklığı butonla aynı
                <View style={{ position: "absolute", top: -6, right: -2, backgroundColor: c.card, borderRadius: radius, borderWidth: 0.8, borderColor: b.color, paddingHorizontal: 3 }}>
                  <Text style={{ fontFamily: fonts.bold, fontSize: 7.5, lineHeight: 10, color: b.color }}>{b.corner}</Text>
                </View>
              )}
              {b.fine && (
                // Sağ alt çentik: yazılacak ceza
                <View style={{ position: "absolute", bottom: -6, right: -2, backgroundColor: c.card, borderRadius: radius, borderWidth: 0.8, borderColor: STATE.none, paddingHorizontal: 3 }}>
                  <Text style={{ fontFamily: fonts.bold, fontSize: 7.5, lineHeight: 10, color: STATE.none }}>{b.fine}</Text>
                </View>
              )}
              {busy(b.key) ? <ActivityIndicator size="small" color={fg} /> : <b.Icon size={dense ? 9 : 11} color={fg} />}
              <Text numberOfLines={1} style={{ flexShrink: 1, fontFamily: fonts.semibold, fontSize: dense ? 9 : 10, color: fg }}>
                {b.label}
              </Text>
            </Tappable>
          );
        })}
        {stack && presses > 0 && (
          // Son işlemi geri al: silineni geri getirir, eklemeyi çıkarır (arka arkaya basınca birer birer)
          <Tappable
            onPress={() => send({ choice: "undo", stack: "1" }, "undo", false)}
            accessibilityLabel={erased ? "Silinen okumayı geri getir" : `Son işlemi geri al (${presses} işlem)`}
            outerStyle={{ flexGrow: 0, flexShrink: 0 }}
            style={{ height: dense ? 26 : 30, minWidth: dense ? 30 : 34, borderRadius: radius, borderWidth: 1, borderColor: c.border, backgroundColor: c.card, alignItems: "center", justifyContent: "center", flexDirection: "row", gap: 2, paddingHorizontal: 4 }}
          >
            {busy("undo") ? <ActivityIndicator size="small" color={c.mutedForeground} /> : erased ? <Redo2 size={dense ? 11 : 13} color={c.foreground} /> : <Undo2 size={dense ? 11 : 13} color={c.foreground} />}
            {presses > 1 && <Text style={{ fontFamily: fonts.bold, fontSize: 9, color: c.mutedForeground }}>{presses}</Text>}
          </Tappable>
        )}
      </Row>
      <OfflinePending groupId={groupId} dayKey={card.dayKey} />
    </View>
  );
}

/** Haftalık girişte bir basışın adımı (eserin biriminde): 5 sayfa / 5 bab, saat hesabında 15 dakika */
const weekStep = (unit?: ReadUnit) => (unit === "MINUTES" ? 15 : 5);

/** Haftalık kart: eserlerin günlük / haftalık miktarı ve toplam ilerleme; hesap günü eser eser − [miktar] + ile elle giriş */
function WeeklyInput({ card, busy, saving, onSave, storeKey }: { card: Card; busy: boolean; saving: boolean; onSave: (v: Record<string, number>) => void; storeKey: string }) {
  const c = useColors();
  const me = card.me!;
  const w = card.weekly!;
  const [vals, setVals] = useState<Record<string, number>>(() => Object.fromEntries(me.books.map((b) => [b.id, b.pages ?? 0])));
  const [help, setHelp] = useState(false);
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
  const set = (id: string, v: number) => setVals((o) => ({ ...o, [id]: Math.max(0, Math.round(v)) }));
  // Ekrandaki değerler kartın çubuğuna / listesine anında (kayıt beklenmeden); kart kapanınca bırakılır
  useEffect(() => setLocalWeek(storeKey, vals), [storeKey, vals]);
  useEffect(() => () => setLocalWeek(storeKey, null), [storeKey]);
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
  const tone = (v: number, b: { target: number; min: number }) => (v >= b.target ? STATE.read : v >= b.min ? STATE.min : STATE.none);
  const small = { fontFamily: fonts.regular, fontSize: 10, color: c.mutedForeground } as const;
  const strong = { fontFamily: fonts.bold, color: c.foreground } as const;
  const stepBtn = (on: boolean) => ({ width: 28, height: 26, borderRadius: 6, borderWidth: 1, borderColor: on ? c.primary + "88" : c.border, backgroundColor: c.card, alignItems: "center", justifyContent: "center" }) as const;
  const dayMode = w.daysLeft > 0;
  // Eserin haftalık ilerlemesi; hesap gününden önce kırmızı yok
  const bookBar = (b: { target: number; min: number }, v: number, style: ViewStyle) => (
    <View style={[{ height: 6, borderRadius: 3, backgroundColor: c.muted, overflow: "hidden" }, style]}>
      <View style={{ width: `${b.target ? Math.min(100, Math.round((v / b.target) * 100)) : 0}%`, height: "100%", borderRadius: 3, backgroundColor: dayMode && v < b.min ? c.mutedForeground + "99" : tone(v, b) }} />
    </View>
  );
  return (
    <View style={{ gap: 5, borderWidth: 1, borderColor: c.border, borderRadius: 10, paddingHorizontal: 8, paddingVertical: 6 }}>
      <Row gap={4}>
        <Text numberOfLines={1} style={{ ...small, flex: 1 }}>
          Günlük <Text style={strong}>{formatAmount(w.daily, me.unit)}</Text> · bu hafta <Text style={strong}>{formatAmount(allTarget ? total : counted, me.unit)}</Text> / {formatAmount(me.target, me.unit)} ·{" "}
          {dayMode ? (
            <Text>
              {DAY_NAMES[w.weekDay]}&apos;ya <Text style={strong}>{w.daysLeft} gün</Text>
            </Text>
          ) : (
            <Text style={{ fontFamily: fonts.bold, color: STATE.none }}>hesap bugün</Text>
          )}
        </Text>
        {/* Kayıt durumu (buton yok): kaydediliyor / kaydedildi */}
        <View style={{ width: 16, alignItems: "center" }} accessibilityLabel={busy || saving || dirty ? "Kaydediliyor" : "Kaydedildi"}>
          {busy || saving || dirty ? <ActivityIndicator size="small" color={c.mutedForeground} style={{ height: 14 }} /> : me.pages != null ? <Check size={14} color={STATE.read} strokeWidth={3} /> : null}
        </View>
        {/* Nasıl çalışır: kısa açıklama dokununca açılır (kart yüksekliği artmasın) */}
        <Pressable onPress={() => setHelp((h) => !h)} hitSlop={8} accessibilityLabel="Haftalık kart nasıl çalışır">
          <Info size={14} color={help ? c.primary : c.mutedForeground} />
        </Pressable>
      </Row>
      {help && (
        <Text style={{ ...small, backgroundColor: c.muted, borderRadius: 6, padding: 6 }}>
          {dayMode
            ? "• Okudum / Alt sınır her basışta bir günlük okumayı haftaya ekler; Geri al okumaları son günden başlayarak gün gün siler.\n• En sağdaki küçük ok son işlemi (ekleme ya da silme) geri çevirir.\n• Hesap günü Okudum haftanın tamamını doldurur; o gün sayfalar eser eser elle de girilebilir."
            : "• − / + ile hafta boyunca okuduğunu eser eser gir; kendiliğinden kaydedilir.\n• Okudum / Alt sınır haftanın hedefini / alt sınırını tamamlar."}{"\n"}• Her eser kendi alt sınırına ulaşmalı; bir eserin fazlası diğerinin yerine sayılmaz.
        </Text>
      )}
      {me.books.map((b) => {
        const v = vals[b.id] ?? 0;
        // Elle giriş yalnızca hesap günü; diğer günler eserden ne kadar okunacağı yazar
        if (dayMode)
          return (
            <Row key={b.id} gap={6}>
              <Text numberOfLines={1} style={{ flex: 3, fontFamily: fonts.semibold, fontSize: 12.5, color: c.foreground }}>
                {b.title}
              </Text>
              <Text numberOfLines={1} style={small}>
                günlük <Text style={strong}>{formatBookAmount(Math.round(b.target / 7), me.unit, b.bab)}</Text>
              </Text>
              {bookBar(b, v, { flex: 3 })}
              <Text numberOfLines={1} style={small}>
                <Text style={strong}>{me.unit === "MINUTES" && !b.bab ? formatBookAmount(v, me.unit, b.bab) : v}</Text>/{formatBookAmount(b.target, me.unit, b.bab)}
              </Text>
            </Row>
          );
        return (
          <Row key={b.id} gap={5}>
            <View style={{ flex: 1 }}>
              <Text numberOfLines={1} style={{ fontFamily: fonts.semibold, fontSize: 12.5, color: c.foreground }}>
                {b.title}
              </Text>
              <Text numberOfLines={1} style={small}>
                {formatBookAmount(b.target, me.unit, b.bab)} · alt {formatBookAmount(b.min, me.unit, b.bab)} ·{" "}
                <Text style={{ fontFamily: fonts.bold, color: tone(v, b) }}>
                  {v >= b.target ? "hedef ✓" : v >= b.min ? `alt ✓ · hedefe ${formatBookAmount(b.target - v, me.unit, b.bab)}` : `alt sınıra ${formatBookAmount(b.min - v, me.unit, b.bab)}`}
                </Text>
              </Text>
              {bookBar(b, v, { marginTop: 3 })}
            </View>
            <Pressable accessibilityLabel={`${b.title}: ${step} azalt`} disabled={v <= 0} onPress={() => set(b.id, v - step)} style={({ pressed }) => [stepBtn(false), { opacity: v <= 0 ? 0.4 : 1 }, pressFx(pressed)]}>
              <Text style={{ fontFamily: fonts.bold, fontSize: 15, color: c.foreground }}>−</Text>
            </Pressable>
            <TextInput
              value={String(v)}
              onChangeText={(t) => set(b.id, Number(t.replace(/\D/g, "")) || 0)}
              keyboardType="number-pad"
              selectTextOnFocus
              accessibilityLabel={`${b.title} okunan`}
              style={{ width: 40, height: 26, paddingVertical: 0, borderWidth: 1, borderColor: c.border, borderRadius: 6, textAlign: "center", fontFamily: fonts.bold, fontSize: 13, color: c.foreground, backgroundColor: c.background }}
            />
            <Pressable accessibilityLabel={`${b.title}: ${step} artır`} onPress={() => set(b.id, v + step)} style={({ pressed }) => [stepBtn(true), pressFx(pressed)]}>
              <Text style={{ fontFamily: fonts.bold, fontSize: 15, color: c.primary }}>+</Text>
            </Pressable>
          </Row>
        );
      })}
    </View>
  );
}

const addDay = (k: string, n: number) => new Date(Date.parse(k) + n * 86_400_000).toISOString().slice(0, 10);

/** Yöneticinin kefaret teklifi: kaç gün, ne kadar silinecek, ne kadarı silindi ve son günlerde kefaret yapılıp yapılmadığı */
function KefaretOffer({ plan, today, dailyPages, unit, markedToday, weekly }: { plan: NonNullable<NonNullable<Card["me"]>["plan"]>; today: string; dailyPages: number; unit?: ReadUnit; markedToday: boolean; weekly?: boolean }) {
  const c = useColors();
  const word = weekly ? "hafta" : "gün";
  const perDay = Math.round(plan.discountTotal / plan.days);
  const used = new Set(plan.usedDays ?? []);
  if (markedToday) used.add(today);
  const pct = plan.discountTotal ? Math.min(100, Math.round((plan.earned / plan.discountTotal) * 100)) : 0;
  // Bugün kefaret okunduysa payı gün kapanınca düşer; o zamana kadar "bekliyor" görünür
  const pendingPct = markedToday && plan.discountTotal ? Math.min(100 - pct, Math.round((perDay / plan.discountTotal) * 100)) : 0;
  const recent: string[] = [];
  for (let i = 6; i >= 0; i--) {
    const k = addDay(today, -i);
    if (k >= plan.startDay) recent.push(k);
  }
  const small = { fontFamily: fonts.regular, fontSize: 10, color: c.mutedForeground } as const;
  const strong = { fontFamily: fonts.bold, color: c.foreground } as const;
  return (
    <View style={{ gap: 4, backgroundColor: KEFARET + "12", borderWidth: 1, borderColor: KEFARET + "33", borderRadius: radius, paddingHorizontal: 8, paddingVertical: 6 }}>
      <Row gap={4}>
        <BookHeart size={13} color={KEFARET} />
        <Text numberOfLines={1} style={{ flex: 1, fontFamily: fonts.semibold, fontSize: 10.5, color: KEFARET }}>
          Kefaret teklifi{plan.discountPercent ? ` · %${plan.discountPercent} indirim` : ""}
        </Text>
        <Text style={{ fontFamily: fonts.semibold, fontSize: 10.5, color: KEFARET }}>
          {plan.doneDays}
          {markedToday ? "+1" : ""}/{plan.days} {word}
        </Text>
      </Row>
      <Row gap={8}>
        <View style={{ flex: 1, height: 5, borderRadius: 3, backgroundColor: c.muted, overflow: "hidden" }}>
          <View style={{ flexDirection: "row", width: "100%", height: "100%" }}>
            <View style={{ width: `${pct}%`, height: "100%", backgroundColor: KEFARET }} />
            <View style={{ width: `${pendingPct}%`, height: "100%", backgroundColor: KEFARET + "66" }} />
          </View>
        </View>
        <Text style={small}>
          <Text style={strong}>{plan.earned}</Text>/{plan.discountTotal} TL silindi
          {markedToday ? <Text style={{ color: KEFARET }}> · {weekly ? "bu hafta" : "bugün"} +{perDay} TL</Text> : null}
        </Text>
      </Row>
      <Row gap={8}>
        <Text numberOfLines={1} style={{ ...small, flex: 1 }}>
          {weekly ? "Haftada" : "Günde"} <Text style={strong}>{formatAmount(dailyPages, unit)}</Text> · {word} başı <Text style={strong}>{perDay} TL</Text> · kalan {Math.max(0, plan.discountTotal - plan.earned)} TL
        </Text>
        <Row gap={3}>
          {recent.map((k) => (
            <View key={k} style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: used.has(k) ? KEFARET : c.mutedForeground + "40", borderWidth: k === today ? 1 : 0, borderColor: KEFARET }} />
          ))}
        </Row>
      </Row>
    </View>
  );
}

/** Dokunma geri bildirimi: kısa titreşim (Android) */
function tap(): false {
  if (Platform.OS === "android") Vibration.vibrate(12);
  return false;
}
/** Yaylı (spring) basma efekti: basınca tok biçimde küçülür ve kararır, bırakınca yumuşakça geri gelir */
function Tappable({
  children,
  style,
  outerStyle,
  onPress,
  disabled,
  selected,
  accessibilityLabel,
}: {
  children: React.ReactNode;
  style: StyleProp<ViewStyle>;
  outerStyle?: StyleProp<ViewStyle>;
  onPress: () => void;
  disabled?: boolean;
  selected?: boolean;
  accessibilityLabel?: string;
}) {
  const [v] = useState(() => new Animated.Value(0));
  const to = (x: number) => Animated.spring(v, { toValue: x, useNativeDriver: true, speed: 40, bounciness: 7 }).start();
  return (
    <Pressable onPress={onPress} onPressIn={() => to(1)} onPressOut={() => to(0)} disabled={disabled} accessibilityRole="button" accessibilityLabel={accessibilityLabel} accessibilityState={{ selected, disabled }} style={outerStyle}>
      <Animated.View style={[style, { transform: [{ scale: v.interpolate({ inputRange: [0, 1], outputRange: [1, 0.92] }) }], opacity: v.interpolate({ inputRange: [0, 1], outputRange: [1, 0.78] }) }]}>{children}</Animated.View>
    </Pressable>
  );
}

/** Basılıyken küçülüp kararır (kısayol ve eser düğmeleri) */
/** Kart başlığı: günlükte "4 Kasım Çarşamba", haftalıkta "13 – 19 Aralık" */
const cardTitle = (card: Card) => (card.weekly ? formatWeekRange(card.dayKey) : formatDayLong(card.dayKey));

const pressFx = (pressed: boolean) => (pressed ? { transform: [{ scale: 0.9 }], opacity: 0.7 } : null);

/** Çevrimdışı kaydedilip henüz gönderilmemiş işlemler */
function OfflinePending({ groupId, dayKey }: { groupId: string; dayKey: string }) {
  const c = useColors();
  const items = useOfflineQueue().filter((i) => i.groupId === groupId && i.dayKey === dayKey);
  if (!items.length) return null;
  const last = items[items.length - 1];
  return (
    <Row gap={6} style={{ backgroundColor: c.warning + "1f", borderRadius: 8, paddingHorizontal: 8, paddingVertical: 5 }}>
      <CloudOff size={13} color={c.warning} />
      <Text style={{ flex: 1, fontFamily: fonts.semibold, fontSize: 11, color: c.warning }}>
        Çevrimdışı kaydedildi: {last.label}
        {items.length > 1 ? ` (+${items.length - 1})` : ""} · internet gelince işlem saatiyle gönderilecek
      </Text>
    </Row>
  );
}

const WEEK_DOW = ["Pz", "Pt", "Sa", "Ça", "Pe", "Cu", "Ct"];
/** Okuyanların oranı: büyük bar + kısa sayı */
function DayProgress({ card }: { card: Card }) {
  const c = useColors();
  const total = card.read.length + card.min.length + card.none.length + card.pending.length;
  const done = card.read.length + card.min.length;
  const kef = card.read.filter((p) => p.kefaret).length;
  if (!total) return null;
  const seg = (n: number, color: string) => (n ? <View style={{ flex: n, backgroundColor: color }} /> : null);
  return (
    <Row gap={8}>
      {card.weekBar?.length ? (
        // Haftalık: 7 gün bölümü, her bölümde kişilerin o günkü parçası kişi sırasıyla
        <View style={{ flex: 1, gap: 2 }}>
          <View style={{ height: 10, borderRadius: 5, overflow: "hidden", flexDirection: "row", gap: 2 }}>
            {Array.from({ length: 7 }, (_, d) => (
              <View key={d} style={{ flex: 1, flexDirection: "row", backgroundColor: c.muted }}>
                {card.weekBar!.map((b, i) => (
                  <View key={i} style={{ flex: 1, backgroundColor: b[d] === "g" ? STATE.read : b[d] === "o" ? STATE.min : b[d] === "r" ? STATE.none : "transparent", borderLeftWidth: i ? 0.5 : 0, borderLeftColor: c.card + "99" }} />
                ))}
              </View>
            ))}
          </View>
          {/* Gün kısaltmaları: son bölüm hesap günü, bugün vurgulu */}
          <View style={{ flexDirection: "row", gap: 2 }}>
            {Array.from({ length: 7 }, (_, d) => {
              const today = card.open && card.weekly ? 6 - card.weekly.daysLeft : -1;
              return (
                <Text key={d} style={{ flex: 1, textAlign: "center", fontSize: 8.5, lineHeight: 10, fontFamily: d === today ? fonts.bold : d === 6 ? fonts.semibold : fonts.regular, color: d === today ? c.primary : d === 6 ? c.foreground : c.mutedForeground }}>
                  {WEEK_DOW[(new Date(Date.parse(card.dayKey)).getUTCDay() + d + 1) % 7]}
                </Text>
              );
            })}
          </View>
        </View>
      ) : (
      <View style={{ flex: 1, height: 10, borderRadius: 5, overflow: "hidden", flexDirection: "row", backgroundColor: c.muted }}>
        {/* Kefaret okuyanlar ayrı renkte */}
        {seg(kef, STATE.kefaret)}
        {seg(card.read.length - kef, STATE.read)}
        {seg(card.min.length, STATE.min)}
        {seg(card.none.length, STATE.none)}
        {seg(card.pending.length, c.muted)}
      </View>
      )}
      <Text style={{ fontFamily: fonts.bold, fontSize: 12, color: c.foreground }}>
        {done}
        <Text style={{ fontFamily: fonts.semibold, color: c.mutedForeground }}>/{total}</Text>
      </Text>
    </Row>
  );
}

/**
 * Günün hasılatı: kasanın o gün alacağı ceza. Kartın üst kenarının ortasında, kenarlığa bitişik küçük çıkıntı.
 * Gün açıkken bildirmeyenler okumadı sayılır (en kötü durum); okudukça düşer.
 */
/**
 * Kartın üst kenarına bitişik sekme: normalde "Günün hasılatı"; okuma bildirilince bir an kısa bilgi
 * ("Hedefe ulaşıldı ✓", "Bildirim geri alındı"…) belirir, sonra akıcı biçimde kaybolup hasılata döner.
 */
function TopTab({ card, groupId }: { card: Card; groupId: string }) {
  const c = useColors();
  const notice = useCardNotice(groupId);
  const [anim] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (!notice) return;
    anim.setValue(0);
    const run = Animated.sequence([
      Animated.timing(anim, { toValue: 1, duration: 220, useNativeDriver: true }),
      Animated.delay(NOTICE_MS - 650),
      Animated.timing(anim, { toValue: 0, duration: 380, useNativeDriver: true }),
    ]);
    run.start();
    return () => run.stop();
  }, [notice, anim]);
  const tone = notice?.tone === "info" ? c.mutedForeground : c.success;
  return (
    <>
      <Animated.View pointerEvents="none" style={{ position: "absolute", top: -10, left: 0, right: 0, zIndex: 2, opacity: anim.interpolate({ inputRange: [0, 1], outputRange: [1, 0] }) }}>
        <RevenueTab card={card} />
      </Animated.View>
      {notice && (
        <Animated.View
          pointerEvents="none"
          accessibilityLiveRegion="polite"
          style={{ position: "absolute", top: -10, left: 0, right: 0, alignItems: "center", zIndex: 3, opacity: anim, transform: [{ translateY: anim.interpolate({ inputRange: [0, 1], outputRange: [4, 0] }) }] }}
        >
          <View style={{ flexDirection: "row", alignItems: "center", backgroundColor: c.card, borderWidth: 1, borderColor: tone, borderRadius: 99, paddingHorizontal: 10, paddingVertical: 2 }}>
            <Text numberOfLines={1} style={{ fontFamily: fonts.semibold, fontSize: 10, color: tone }}>
              {notice.text}
            </Text>
          </View>
        </Animated.View>
      )}
    </>
  );
}

function RevenueTab({ card }: { card: Card }) {
  const c = useColors();
  if (card.penaltyTotal == null) return null; // eski sunucu
  const v = card.penaltyTotal;
  return (
    <View pointerEvents="none" style={{ alignItems: "center" }}>
      <View style={{ flexDirection: "row", alignItems: "center", backgroundColor: c.card, borderWidth: 1, borderColor: c.border, borderRadius: 99, paddingHorizontal: 10, paddingVertical: 2 }}>
        <Text style={{ fontFamily: fonts.semibold, fontSize: 10, color: c.mutedForeground }}>
          Günün hasılatı <Text style={{ fontFamily: fonts.bold, color: v ? c.destructive : c.success }}>{v} TL</Text>
        </Text>
      </View>
    </View>
  );
}

/** Süre / kapandı göstergesi */
function DeadlinePill({ card, withClock }: { card: Card; withClock?: boolean }) {
  const c = useColors();
  if (!card.open)
    return (
      <Row gap={4} style={{ backgroundColor: c.muted, borderRadius: 99, paddingHorizontal: 8, paddingVertical: 3 }}>
        <Lock size={11} color={c.mutedForeground} />
        <Text style={{ fontFamily: fonts.semibold, fontSize: 11, color: c.mutedForeground }}>Kapandı</Text>
      </Row>
    );
  return (
    <View style={{ alignItems: "flex-end" }}>
      <Row gap={4}>
        <Clock size={13} color={c.mutedForeground} />
        <Countdown to={card.deadline} style={{ fontSize: 12 }} />
      </Row>
      {withClock && <Text style={{ fontFamily: fonts.regular, fontSize: 10, color: c.mutedForeground }}>Son bildirim {formatClock(card.deadline)}</Text>}
    </View>
  );
}

/** Kategori çipleri: üst üste profil resimleri + sayı; dokununca isimler açılır */
/** Gün kartında ayrıntı kapalıysa (grup ayarı): yalnızca bildirdi / bildirmedi */
const SIMPLE_CATS: Cat[] = [
  { key: "read", label: "Bildirdi", Icon: Check, color: () => STATE.read },
  { key: "pending", label: "Bildirmedi", Icon: Clock, color: (c) => c.mutedForeground },
];

/** İsmin sağ üst köşesinde hafif eğik alev; içinde küçük gün sayısı (tam seri yeşil). inline: ismin hemen sağında, dik */
export function StreakFlame({ s, top = -9, right = -5, inline }: { s: { n: number; full: boolean; w?: boolean } | null | undefined; top?: number; right?: number; inline?: boolean }) {
  if (!s || s.n < 3) return null;
  const color = s.full ? "#10b981" : "#f97316";
  // Sohbette: ismin hemen sağında, isimle aynı hizada, bir tık büyük
  if (inline)
    return (
      // Alev simgesinin solunda boşluk var: -4 ile isme yaklaştırılır; ağırlık merkezi ismin ortasına gelecek şekilde yerleşir
      <View pointerEvents="none" accessibilityLabel={`${s.n} ${s.w ? "hafta" : "gün"} ${s.full ? "tam seri" : "seri"}`} style={{ width: 20, height: 16, marginLeft: -4, alignItems: "center", justifyContent: "center" }}>
        <View style={{ position: "absolute", top: -3, width: 20, height: 20, alignItems: "center", justifyContent: "center" }}>
          <Flame size={20} color={color} fill={color} strokeWidth={1.5} />
          <Text style={{ position: "absolute", top: 7, fontFamily: fonts.bold, fontSize: 8, lineHeight: 10, includeFontPadding: false, color: "#fff" }}>{s.n}</Text>
        </View>
      </View>
    );
  return (
    <View pointerEvents="none" style={{ position: "absolute", top, right, width: 16, height: 16, alignItems: "center", justifyContent: "center", transform: [{ rotate: "12deg" }] }}>
      <Flame size={16} color={color} fill={color} strokeWidth={1.5} />
      <Text style={{ position: "absolute", top: 5, fontFamily: fonts.bold, fontSize: 6.5, lineHeight: 8, color: "#fff" }}>{s.n}</Text>
    </View>
  );
}

const CHIP_AVATAR = 22;

/**
 * Bir rozete sığan avatar sayısı: rozet avatar eklendikçe genişler; satırın tamamını doldurunca
 * kalanlar "+N" ile gösterilir (rozet boyutu değişmez).
 */
function chipCapacity(row: number, count: number) {
  const step = CHIP_AVATAR - 7 + 3; // üst üste binen avatarın kapladığı
  const first = CHIP_AVATAR + 3;
  const text = 14 + String(count).length * 7.5 + 22; // simge, sayı, iç boşluk
  return Math.max(1, Math.floor((row - text - first) / step) + 1);
}

/**
 * Kim okudu rozetleri: yalnızca avatarlar, simge ve sayı. Rozetler boyutlarını koruyup yan yana dizilir,
 * satırı doldurur; ancak sığmayınca alt satıra geçer. En kalabalık rozet başta.
 * Basınca açılan alanda rozetin adı (Okudu, Bekleniyor…) çerçevenin üstündeki küçük etikette yazar.
 */
function CategoryChips({ card, interactive }: { card: Card; interactive?: boolean }) {
  const c = useColors();
  const [open, setOpen] = useState<Cat["key"] | null>(null);
  const [width, setWidth] = useState(0);
  const simple = !!card.simple;
  // Kefaret okuyanlar "Okudu"dan ayrı, kendi renginde
  const lists: Record<Cat["key"], Card["read"]> = simple
    ? { kefaret: [], read: card.read, min: [], none: [], pending: card.pending }
    : { kefaret: card.read.filter((p) => p.kefaret), read: card.read.filter((p) => !p.kefaret), min: card.min, none: card.none, pending: card.pending };
  // En kalabalık rozet her zaman başta (eşitse sabit sıra: okudu, alt sınır, okumadı, bekleniyor)
  const cats = (simple ? SIMPLE_CATS : CATS).filter((cat) => lists[cat.key].length).sort((a, b) => lists[b.key].length - lists[a.key].length);
  if (!cats.length) return null;
  const sel = cats.find((cat) => cat.key === open);
  return (
    <View style={{ gap: sel ? 11 : 6 }}>
      <View onLayout={(e) => setWidth(e.nativeEvent.layout.width)} style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "center", columnGap: 6, rowGap: 6 }}>
        {cats.map((cat) => {
          const color = cat.color(c);
          const people = lists[cat.key];
          const on = open === cat.key;
          const cap = width ? chipCapacity(width, people.length) : 6;
          const max = people.length > cap ? Math.max(1, cap - 1) : people.length;
          const body = (
            <>
              <AvatarStack people={people} size={CHIP_AVATAR} max={max} />
              <cat.Icon size={13} color={color} strokeWidth={2.6} />
              <Text style={{ fontFamily: fonts.bold, fontSize: 12, lineHeight: 16, color }}>{people.length}</Text>
            </>
          );
          const style = {
            flexDirection: "row" as const,
            alignItems: "center" as const,
            gap: 5,
            backgroundColor: color + "1f",
            borderRadius: 99,
            paddingLeft: 2,
            paddingRight: 10,
            paddingVertical: 1,
            borderWidth: 1,
            borderColor: on ? color : "transparent",
          };
          return interactive ? (
            <Pressable key={cat.key} onPress={() => setOpen((o) => (o === cat.key ? null : cat.key))} accessibilityLabel={`${cat.label} ${people.length}`} style={({ pressed }) => [style, { opacity: pressed ? 0.7 : 1 }]}>
              {body}
            </Pressable>
          ) : (
            <View key={cat.key} accessibilityLabel={`${cat.label} ${people.length}`} style={style}>
              {body}
            </View>
          );
        })}
      </View>
      {sel && (
        // İsimler ortadan dizilir; rozetin adı çerçevenin üst kenarındaki küçük etikette (yer kaplamaz)
        <View style={{ borderWidth: 1, borderColor: sel.color(c) + "55", backgroundColor: sel.color(c) + "12", borderRadius: 10, paddingHorizontal: 6, paddingTop: 11, paddingBottom: 7 }}>
          <View pointerEvents="none" style={{ position: "absolute", top: -8, left: 0, right: 0, alignItems: "center" }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 3, backgroundColor: c.card, borderRadius: 99, borderWidth: 1, borderColor: sel.color(c) + "55", paddingHorizontal: 7, height: 15 }}>
              <sel.Icon size={9} color={sel.color(c)} strokeWidth={3} />
              <Text style={{ fontFamily: fonts.semibold, fontSize: 9, lineHeight: 12, includeFontPadding: false, color: sel.color(c) }}>{sel.label}</Text>
            </View>
          </View>
          <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "center", columnGap: 4, rowGap: 9 }}>
            {lists[sel.key].map((p) => (
              // Ekip çerçevesi: tüm kenar ince ve hafif saydam altın / gümüş / bronz
              <View
                key={p.id}
                style={{ flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 3, height: 21, backgroundColor: c.card, borderRadius: 99, paddingHorizontal: 8, borderWidth: p.tier ? 0.4 : 1, borderColor: p.tier ? TIER_COLORS[p.tier] + (p.tier === "silver" ? "" : "cc") : c.border }}
              >
                {/* Yazı kutunun tam ortasında: yazı tipi iç boşluğu kapalı, satır yüksekliği sabit */}
                <Text style={{ fontFamily: fonts.semibold, fontSize: 11, lineHeight: 15, includeFontPadding: false, textAlignVertical: "center", textAlign: "center", color: sel.color(c) }}>
                  {p.name}
                  {p.pages ? ` · ${p.unit === "MINUTES" ? formatAmount(p.pages, p.unit) : p.pages}` : ""}
                </Text>
                {p.kefaret ? <BookHeart size={11} color={KEFARET} /> : null}
                {p.tier && <EdgeNotches tier={p.tier} bw={0.4} d={2.8} />}
                <StreakFlame s={p.streak} top={-8} />
                <MiniBadge tag={p.badge} />
              </View>
            ))}
          </View>
        </View>
      )}
    </View>
  );
}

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
function BlinkBorder({ on, radius }: { on: boolean; radius: number }) {
  const c = useColors();
  const [v] = useState(() => new Animated.Value(1));
  useEffect(() => {
    if (!on) return;
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(v, { toValue: 0.15, duration: 450, useNativeDriver: true }),
        Animated.timing(v, { toValue: 1, duration: 450, useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [on, v]);
  if (!on) return null;
  return <Animated.View pointerEvents="none" style={{ position: "absolute", top: -1, left: -1, right: -1, bottom: -1, borderRadius: radius + 1, borderWidth: 2, borderColor: c.primary, opacity: v }} />;
}

/** Sohbetin ortasındaki gün kartı */
export const DayCardFull = memo(function DayCardFull({ card, groupId, onReported, highlight }: { card: Card; groupId: string; onReported?: () => void; highlight?: boolean }) {
  const c = useColors();
  const urgent = useLastMinute(card.deadline, card.open);
  // Haftalık kartta − / + ile girilen değerler kaydı beklemeden çubuğa ve listeye yansır
  const view = useLocalCard(card, groupId);
  return (
    <View
      style={{
        alignSelf: "center",
        width: "100%",
        maxWidth: 440,
        backgroundColor: c.card,
        borderRadius: 16,
        borderWidth: highlight ? 2 : 1,
        borderColor: highlight ? c.primary : c.border,
        padding: 12,
        paddingTop: 14,
        gap: 8,
        marginVertical: 14,
        elevation: 2,
        shadowColor: "#4a1010",
        shadowOpacity: 0.1,
        shadowRadius: 8,
        shadowOffset: { width: 0, height: 2 },
      }}
    >
      <BlinkBorder on={urgent} radius={16} />
      <TopTab card={card} groupId={groupId} />
      <Row style={{ justifyContent: "space-between", alignItems: "flex-start" }}>
        <View style={{ flex: 1 }}>
          <Text style={{ fontFamily: fonts.bold, fontSize: 9, letterSpacing: 1, color: c.primary }}>{card.weekly ? "HAFTALIK KART" : "OKUMA GÜNÜ"}</Text>
          <Text numberOfLines={1} style={{ fontFamily: fonts.serif, fontSize: 15, color: c.foreground }}>
            {cardTitle(card)}
          </Text>
        </View>
        <DeadlinePill card={card} withClock />
      </Row>
      <DayProgress card={view} />
      <CategoryChips card={view} interactive />
      {card.open && card.me && (
        <View style={{ gap: 6, borderTopWidth: 1, borderTopColor: c.border, paddingTop: 8 }}>
          {(card.me.teamName || !card.me.eligible) && (
            <Text style={{ fontFamily: fonts.regular, fontSize: 11, color: c.mutedForeground }}>
              {card.me.teamName ? <Text style={{ fontFamily: fonts.semibold, color: c.foreground }}>{card.me.teamName} ekibi</Text> : null}
              {card.me.teamName && !card.me.eligible ? " · " : ""}
              {!card.me.eligible ? card.weekly ? "bu hafta katıldığın için ceza yazılmaz" : "bugün katıldığın için ceza yazılmaz" : ""}
            </Text>
          )}
          <ReportControls groupId={groupId} card={card} onDone={onReported} />
        </View>
      )}
    </View>
  );
});

/** Bugün ekranındaki sade kart; dokununca grubun sohbetinde bu güne gider */
export function DayCardMini({ card, groupId, groupName }: { card: Card; groupId: string; groupName: string }) {
  const c = useColors();
  const urgent = useLastMinute(card.deadline, card.open);
  const view = useLocalCard(card, groupId);
  return (
    <Pressable
      onPress={() => router.push({ pathname: "/group/[id]", params: { id: groupId, day: card.dayKey } })}
      style={({ pressed }) => [{ backgroundColor: c.card, borderColor: c.border, borderWidth: 1, borderRadius: radius + 6, padding: 12, paddingTop: 14, marginTop: 8, gap: 8, opacity: pressed ? 0.85 : 1 }]}
    >
      <BlinkBorder on={urgent} radius={radius + 6} />
      <TopTab card={card} groupId={groupId} />
      <Row style={{ justifyContent: "space-between", alignItems: "flex-start" }}>
        <View style={{ flex: 1 }}>
          <Text numberOfLines={1} style={{ fontFamily: fonts.serif, fontSize: 15, color: c.foreground }}>
            {groupName}
          </Text>
          <Text style={{ fontFamily: fonts.regular, fontSize: 11, color: c.mutedForeground }}>{card.weekly ? `Haftalık · ${cardTitle(card)}` : formatDayLong(card.dayKey)}</Text>
        </View>
        <DeadlinePill card={card} />
      </Row>
      <DayProgress card={view} />
      <Row gap={6}>
        <View style={{ flex: 1 }}>
          <CategoryChips card={view} />
        </View>
        <ChevronRight size={16} color={c.mutedForeground} />
      </Row>
      {card.open && card.me && (
        <>
          {!card.me.eligible && <Text style={{ fontFamily: fonts.regular, fontSize: 11, color: c.mutedForeground }}>{card.weekly ? "Bu hafta katıldığın için ceza yazılmaz" : "Bugün katıldığın için ceza yazılmaz"}</Text>}
          <ReportControls groupId={groupId} card={card} compact />
        </>
      )}
    </Pressable>
  );
}

/** Sohbette gün kartı ekranda değilken başlığın altında duran kısayol: temel bilgi + temel butonlar */
export function DayShortcut({ card, groupId, onJump, onReported }: { card: Card; groupId: string; onJump: () => void; onReported?: () => void }) {
  const c = useColors();
  const action = useAction();
  const total = card.read.length + card.min.length + card.none.length + card.pending.length;
  const done = card.read.length + card.min.length;
  const me = card.me;
  const dayMode = !!card.weekly && card.weekly.daysLeft > 0;
  // Haftalıkta seçili durum bugünün işaretidir
  const myState = card.weekly && me ? (me.kefaret ? "kefaret" : card.weekly.today ? ({ all: "read", min: "min", none: "none" } as const)[card.weekly.today] : null) : me?.pages == null ? null : me.kefaret ? "kefaret" : me.pages >= me.target ? "read" : me.pages >= me.min && me.pages > 0 ? "min" : "none";
  const plan = me?.plan ?? null;
  const fine = me?.fine;
  // Gün kartındaki butonlarla aynı: kefaret (varsa) en başta, sağ üst çentikte sayfa / ceza
  const btns: { choice: string; state: string; label: string; corner?: string; fine?: string; Icon: LucideIcon; color: string }[] = [
    ...(plan && me ? [{ choice: "kefaret", state: "kefaret", label: "Kefaret okuması", corner: formatAmount(me.target + plan.dailyExtra, me.unit), Icon: BookHeart, color: KEFARET }] : []),
    { choice: "all", state: "read", label: "Okudum", corner: me ? (dayMode ? `+${formatAmount(card.weekly!.daily, me.unit)}` : formatAmount(me.target, me.unit)) : undefined, Icon: CheckCheck, color: STATE.read },
    { choice: "min", state: "min", label: "Alt sınır", corner: me ? (dayMode ? `+${formatAmount(card.weekly!.dailyMin, me.unit)}` : formatAmount(me.min, me.unit)) : undefined, fine: !dayMode && fine?.min ? `-${fine.min} TL` : undefined, Icon: Check, color: STATE.min },
    card.weekly
      ? { choice: "erase", state: "erase", label: "Geri al", corner: card.weekly.erase ? `-${formatAmount(card.weekly.erase, me?.unit)}` : undefined, Icon: Undo2, color: STATE.none }
      : { choice: "none", state: "none", label: "Okumadım", fine: fine ? `-${fine.none} TL` : undefined, Icon: X, color: STATE.none },
  ];
  const busy = (k: string) => action.isPending && action.variables?.body?.key === `sc-${k}`;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 8, backgroundColor: c.card, borderBottomWidth: 1, borderBottomColor: c.border, paddingHorizontal: 10, paddingVertical: 2 }}>
      <Pressable onPress={onJump} style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 7 }} accessibilityLabel="Gün kartına git">
        <View style={{ width: 24, height: 24, borderRadius: 7, backgroundColor: c.primary + "1a", alignItems: "center", justifyContent: "center" }}>
          <BookOpen size={13} color={c.primary} />
        </View>
        <View style={{ flex: 1 }}>
          <Text numberOfLines={1} style={{ fontFamily: fonts.bold, fontSize: 11.5, lineHeight: 15, includeFontPadding: false, color: c.foreground }}>
            {card.weekly ? `Hafta · ${cardTitle(card)}` : formatDayLong(card.dayKey)}
          </Text>
          <Row gap={4}>
            {card.open ? <Countdown to={card.deadline} style={{ fontSize: 10.5, lineHeight: 14, includeFontPadding: false }} /> : <Text style={{ fontFamily: fonts.regular, fontSize: 10.5, lineHeight: 14, includeFontPadding: false, color: c.mutedForeground }}>Kapandı</Text>}
            <Text style={{ fontFamily: fonts.regular, fontSize: 10.5, lineHeight: 14, includeFontPadding: false, color: c.mutedForeground }}>
              · {done}/{total} okudu
            </Text>
          </Row>
        </View>
      </Pressable>
      {card.open && me ? (
        <Row gap={4} style={{ paddingTop: 4, paddingBottom: 4 }}>
          {btns.map((b) => {
            const on = myState === b.state;
            return (
              <Pressable
                key={b.choice}
                disabled={action.isPending}
                accessibilityLabel={b.label}
                onPress={() => tap() || action.mutate({ name: "reportReading", body: { groupId, dayKey: card.dayKey, choice: b.choice, key: `sc-${b.choice}`, ...(card.weekly && b.choice !== "kefaret" ? { stack: "1" } : { toggle: "1" }) } }, { onSuccess: () => onReported?.() })}
                style={({ pressed }) => [{ height: 27, minWidth: 32, paddingHorizontal: 6, borderRadius: 7, borderWidth: 1, borderColor: on ? b.color : c.border, backgroundColor: on ? b.color : c.card, alignItems: "center", justifyContent: "center", flexDirection: "row", gap: 3 }, pressFx(pressed)]}
              >
                {b.corner && (
                  <View style={{ position: "absolute", top: -6, right: -3, backgroundColor: c.card, borderRadius: radius, borderWidth: 0.8, borderColor: b.color, paddingHorizontal: 2 }}>
                    <Text style={{ fontFamily: fonts.bold, fontSize: 7, lineHeight: 9, color: b.color }}>{b.corner}</Text>
                  </View>
                )}
                {b.fine && (
                  <View style={{ position: "absolute", bottom: -6, right: -3, backgroundColor: c.card, borderRadius: radius, borderWidth: 0.8, borderColor: STATE.none, paddingHorizontal: 2 }}>
                    <Text style={{ fontFamily: fonts.bold, fontSize: 7, lineHeight: 9, color: STATE.none }}>{b.fine}</Text>
                  </View>
                )}
                {busy(b.choice) ? <ActivityIndicator size="small" color={on ? "#fff" : b.color} /> : <b.Icon size={14} color={on ? "#fff" : b.color} strokeWidth={2.6} />}
              </Pressable>
            );
          })}
        </Row>
      ) : (
        <ChevronRight size={16} color={c.mutedForeground} />
      )}
    </View>
  );
}

/** Kişiye verilen rozet: ismin sol üst köşesinde küçük ve hafif eğik (iyi: yeşil, latife: turuncu kesik çizgili) */
function MiniBadge({ tag }: { tag?: BadgeTag | null }) {
  if (!tag) return null;
  const good = tag.kind === "GOOD";
  // Sistem yazı boyutu büyütülse de küçük kalır; uzun lakap kısaltılır
  return (
    <View
      pointerEvents="none"
      style={[
        { position: "absolute", top: -5, left: -3, zIndex: 1, maxWidth: 64, flexDirection: "row", alignItems: "center", gap: 1, paddingHorizontal: 2.5, height: 8, transform: [{ rotate: "-8deg" }] },
        good ? { backgroundColor: "rgba(16,185,129,0.9)", borderRadius: 99 } : { backgroundColor: "rgba(255,247,237,0.92)", borderRadius: 2, borderWidth: 0.5, borderColor: "#fb923c" },
      ]}
    >
      {good ? <Sparkles size={5} color="#fff" strokeWidth={3} /> : <Snail size={5} color="#c2410c" strokeWidth={3} />}
      <Text allowFontScaling={false} numberOfLines={1} style={{ fontFamily: fonts.semibold, fontSize: 5.5, lineHeight: 7, includeFontPadding: false, flexShrink: 1, color: good ? "#fff" : "#9a3412" }}>
        {tag.label}
      </Text>
    </View>
  );
}
