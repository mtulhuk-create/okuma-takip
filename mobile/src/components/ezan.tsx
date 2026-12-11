// Ezan vakitleri ekranı: yer seçimi, sıradaki vakit + geri sayım, günün vakitleri, 7 günlük liste, ezan bildirimi
import { useQuery } from "@tanstack/react-query";
import { Bell, ChevronRight, Clock, MapPin, Search, X } from "lucide-react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  FlatList,
  Modal,
  Pressable,
  Switch,
  Text,
  TextInput,
  useColorScheme,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Button, Card, ErrorView, Loading, Muted, Row } from "@/components/ui";
import { useApiFetch } from "@/lib/api";
import { ezanNativeAvailable } from "../../modules/day-card-notification";
import { showAlert } from "@/lib/dialog";
import {
  currentAndNext,
  getEzanLocation,
  getEzanCard,
  getEzanNotify,
  setEzanCard,
  syncEzanNative,
  loadEzan,
  localDate,
  PRAYERS,
  timeOf,
  setEzanLocation,
  setEzanNotify,
  syncEzanNotifications,
  timesPath,
  TURKIYE,
  type EzanLocation,
  type Place,
  type PrayerDay,
} from "@/lib/ezan";
import { fonts, useColors } from "@/lib/theme";
import * as Notifications from "expo-notifications";

export const EZAN = "#0f766e";
const DAY = 86_400_000;

/** Seçili yer (cihazda saklanır) */
function useEzanLocation() {
  const [loc, setLoc] = useState<EzanLocation | null | undefined>(undefined);
  useEffect(() => {
    getEzanLocation().then(setLoc);
  }, []);
  const save = (l: EzanLocation) => {
    setLoc(l);
    setEzanLocation(l);
  };
  return [loc, save] as const;
}

/** Saniyede bir güncellenen saat */
function useNow() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  return now;
}

const pad = (n: number) => String(n).padStart(2, "0");
function countdown(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  return h
    ? `${h}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`
    : `${pad(Math.floor(s / 60))}:${pad(s % 60)}`;
}
const WEEKDAYS = [
  "Pazar",
  "Pazartesi",
  "Salı",
  "Çarşamba",
  "Perşembe",
  "Cuma",
  "Cumartesi",
];
const MONTHS = [
  "Ocak",
  "Şubat",
  "Mart",
  "Nisan",
  "Mayıs",
  "Haziran",
  "Temmuz",
  "Ağustos",
  "Eylül",
  "Ekim",
  "Kasım",
  "Aralık",
];
function dayLabel(date: string, today: string) {
  const d = new Date(date + "T00:00:00Z");
  const diff = Math.round(
    (d.getTime() - new Date(today + "T00:00:00Z").getTime()) / DAY,
  );
  if (diff === 0) return "Bugün";
  if (diff === 1) return "Yarın";
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()].slice(0, 3)} ${WEEKDAYS[d.getUTCDay()].slice(0, 3)}`;
}

/** Bugün sekmesindeki ince şerit: yer · sıradaki vakit · geri sayım (yer seçilmediyse görünmez) */
export function EzanStrip() {
  const [loc, setLoc] = useState<EzanLocation | null>(null);
  // Namaz sekmesinde yer değişince geri dönüldüğünde güncellensin
  useFocusEffect(
    useCallback(() => {
      getEzanLocation().then(setLoc);
    }, []),
  );
  return loc ? <StripBody loc={loc} /> : null;
}

function StripBody({ loc }: { loc: EzanLocation }) {
  const c = useColors();
  const dark = useColorScheme() === "dark";
  const router = useRouter();
  const fetcher = useApiFetch();
  const path = timesPath(loc.district.id);
  const q = useQuery<PrayerDay[]>({ queryKey: [path], queryFn: () => loadEzan(path, fetcher<PrayerDay[]>), staleTime: 3_600_000 });
  const now = useNow();
  if (!q.data) return null;
  const { current, next } = currentAndNext(q.data, now);
  if (!next) return null;
  // Gösterilen gün: sıradaki vaktin günü (yatsıdan sonra yarının vakitleri)
  const day = next.day;
  const tomorrow = day.date !== localDate(now, day.tz);
  const progress = current ? Math.min(1, Math.max(0, (now - current.t) / (next.t - current.t))) : 0;
  // Temaya uygun yumuşak tonlar: açıkta açık yeşil zemin, koyuda kartla uyumlu koyu yeşil yüzey
  const accent = dark ? "#5fb3a8" : EZAN;
  const bg = dark ? "#1d2a28" : "#eaf3f1";
  const border = dark ? "#2c3f3c" : "#cfe5e0";
  return (
    <Pressable onPress={() => router.push("/kaza?view=vakit")} style={{ borderRadius: 14, paddingHorizontal: 12, paddingVertical: 10, gap: 7, backgroundColor: bg, borderWidth: 1, borderColor: border }}>
      <Row gap={6}>
        <Clock size={14} color={accent} />
        <Text style={{ flex: 1, fontFamily: fonts.medium, fontSize: 12, color: c.mutedForeground }} numberOfLines={1}>
          {loc.district.name === loc.city.name ? loc.city.name : `${loc.district.name}, ${loc.city.name}`} · {day.hijri}
        </Text>
      </Row>
      <Row style={{ alignItems: "flex-end" }}>
        <View style={{ flex: 1 }}>
          <Text style={{ fontFamily: fonts.regular, fontSize: 11, color: c.mutedForeground }} numberOfLines={1}>
            {current ? `Şu an ${current.label.toLocaleLowerCase("tr")} · ` : ""}sıradaki{tomorrow ? " (yarın)" : ""}
          </Text>
          <Text style={{ fontFamily: fonts.bold, fontSize: 17, color: c.foreground, lineHeight: 22 }} numberOfLines={1}>
            {next.label} {day[next.key]}
          </Text>
        </View>
        <Text style={{ fontFamily: fonts.bold, fontSize: 20, color: accent, fontVariant: ["tabular-nums"], lineHeight: 24 }}>
          {countdown(next.t - now)}
          <Text style={{ fontFamily: fonts.medium, fontSize: 11, color: c.mutedForeground }}> kaldı</Text>
        </Text>
      </Row>
      <View style={{ height: 3, borderRadius: 2, backgroundColor: accent + "2e", overflow: "hidden" }}>
        <View style={{ width: `${progress * 100}%`, height: 3, backgroundColor: accent }} />
      </View>
      <Row gap={3}>
        {PRAYERS.map((p) => {
          const isNext = p.key === next.key;
          const past = !tomorrow && timeOf(day, p.key) <= now && !isNext;
          return (
            <View key={p.key} style={{ flex: 1, alignItems: "center", paddingVertical: 3, borderRadius: 7, backgroundColor: isNext ? accent + (dark ? "33" : "1f") : "transparent", opacity: past ? 0.5 : 1 }}>
              <Text style={{ fontFamily: fonts.medium, fontSize: 10, color: isNext ? accent : c.mutedForeground }} numberOfLines={1}>
                {p.label}
              </Text>
              <Text style={{ fontFamily: isNext ? fonts.bold : fonts.semibold, fontSize: 12, color: isNext ? accent : c.foreground, fontVariant: ["tabular-nums"] }}>{day[p.key]}</Text>
            </View>
          );
        })}
      </Row>
    </Pressable>
  );
}

export function EzanView() {
  const [loc, setLoc] = useEzanLocation();
  const [picking, setPicking] = useState(false);
  if (loc === undefined) return <Loading />;
  return (
    <>
      {loc ? (
        <Times loc={loc} onChangePlace={() => setPicking(true)} />
      ) : (
        <Welcome onPick={() => setPicking(true)} />
      )}
      {picking && (
        <LocationPicker
          initial={loc}
          onClose={() => setPicking(false)}
          onPick={(l) => {
            setLoc(l);
            setPicking(false);
          }}
        />
      )}
    </>
  );
}

function Welcome({ onPick }: { onPick: () => void }) {
  const c = useColors();
  return (
    <Card>
      <Row gap={12}>
        <View
          style={{
            width: 40,
            height: 40,
            borderRadius: 20,
            backgroundColor: EZAN + "1a",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <MapPin size={20} color={EZAN} />
        </View>
        <View style={{ flex: 1 }}>
          <Text
            style={{
              fontFamily: fonts.semibold,
              fontSize: 15,
              color: c.foreground,
            }}
          >
            Ezan vakitleri
          </Text>
          <Muted>
            Diyanet İşleri Başkanlığı verisiyle. Vakitleri görmek için
            bulunduğun yeri seç.
          </Muted>
        </View>
      </Row>
      <Button title="Yer seç" onPress={onPick} />
    </Card>
  );
}

function Times({
  loc,
  onChangePlace,
}: {
  loc: EzanLocation;
  onChangePlace: () => void;
}) {
  const c = useColors();
  const fetcher = useApiFetch();
  const path = timesPath(loc.district.id);
  const q = useQuery<PrayerDay[]>({ queryKey: [path], queryFn: () => loadEzan(path, fetcher<PrayerDay[]>), staleTime: 3_600_000 });
  const now = useNow();
  const days = q.data;
  const place =
    loc.district.name === loc.city.name
      ? loc.city.name
      : `${loc.district.name}, ${loc.city.name}`;

  // Ezan bildirimi planı vakitler gelince güncellenir
  useEffect(() => {
    if (!days) return;
    syncEzanNotifications(days, loc.district.name).catch(() => {});
    syncEzanNative(days, loc.district.name).catch(() => {});
  }, [days, loc.district.name]);

  const header = (
    <Pressable onPress={onChangePlace} hitSlop={6}>
      <Row gap={6}>
        <MapPin size={15} color={EZAN} />
        <Text
          style={{
            flex: 1,
            fontFamily: fonts.semibold,
            fontSize: 14,
            color: c.foreground,
          }}
          numberOfLines={1}
        >
          {place}
          {loc.country.id !== TURKIYE.id ? ` · ${loc.country.name}` : ""}
        </Text>
        <Text style={{ fontFamily: fonts.medium, fontSize: 12, color: EZAN }}>
          Değiştir
        </Text>
        <ChevronRight size={14} color={EZAN} />
      </Row>
    </Pressable>
  );

  if (!days) {
    return (
      <>
        {header}
        {q.isLoading ? (
          <Loading />
        ) : (
          <ErrorView
            message={q.error?.message ?? "Vakitler yüklenemedi"}
            onRetry={q.refetch}
          />
        )}
      </>
    );
  }
  const tz = days[0]?.tz ?? 3;
  const todayKey = localDate(now, tz);
  const today = days.find((d) => d.date === todayKey);
  const upcoming = days.filter((d) => d.date >= todayKey);
  const { current, next } = currentAndNext(days, now);

  if (!today || !next) {
    return (
      <>
        {header}
        <ErrorView
          message="Güncel vakitler yok. İnternete bağlanınca yenilenecek."
          onRetry={q.refetch}
        />
      </>
    );
  }
  const d = new Date(todayKey + "T00:00:00Z");
  const miladi = `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()} ${WEEKDAYS[d.getUTCDay()]}`;
  const progress = current
    ? Math.min(1, Math.max(0, (now - current.t) / (next.t - current.t)))
    : 0;

  return (
    <>
      {header}

      {/* Sıradaki vakit */}
      <View
        style={{ borderRadius: 14, padding: 16, backgroundColor: EZAN, gap: 6 }}
      >
        <Text
          style={{ fontFamily: fonts.medium, fontSize: 12, color: "#ffffffcc" }}
        >
          {next.label} vaktine kalan
          {next.day.date !== todayKey ? " (yarın)" : ""}
        </Text>
        <Text
          style={{
            fontFamily: fonts.bold,
            fontSize: 38,
            color: "#fff",
            fontVariant: ["tabular-nums"],
            lineHeight: 46,
          }}
        >
          {countdown(next.t - now)}
        </Text>
        <View
          style={{
            height: 4,
            borderRadius: 2,
            backgroundColor: "#ffffff33",
            overflow: "hidden",
          }}
        >
          <View
            style={{
              width: `${progress * 100}%`,
              height: 4,
              backgroundColor: "#fff",
            }}
          />
        </View>
        <Row style={{ justifyContent: "space-between" }}>
          <Text
            style={{
              fontFamily: fonts.regular,
              fontSize: 12,
              color: "#ffffffcc",
            }}
          >
            {miladi}
          </Text>
          <Text
            style={{
              fontFamily: fonts.regular,
              fontSize: 12,
              color: "#ffffffcc",
            }}
          >
            {today.hijri}
          </Text>
        </Row>
      </View>

      {/* Günün vakitleri */}
      <Row gap={6}>
        {PRAYERS.map((p) => {
          const active =
            current?.day.date === todayKey && current.key === p.key;
          const isNext = next.day.date === todayKey && next.key === p.key;
          return (
            <View
              key={p.key}
              style={{
                flex: 1,
                alignItems: "center",
                paddingVertical: 10,
                borderRadius: 10,
                borderWidth: 1,
                borderColor: active ? EZAN : isNext ? EZAN + "66" : c.border,
                backgroundColor: active ? EZAN + "1f" : c.card,
              }}
            >
              <Text
                style={{
                  fontFamily: fonts.medium,
                  fontSize: 11,
                  color: active ? EZAN : c.mutedForeground,
                }}
              >
                {p.label}
              </Text>
              <Text
                style={{
                  fontFamily: fonts.semibold,
                  fontSize: 14,
                  color: c.foreground,
                  fontVariant: ["tabular-nums"],
                }}
              >
                {today[p.key]}
              </Text>
            </View>
          );
        })}
      </Row>

      <NotifyToggle days={days} place={loc.district.name} />
      {ezanNativeAvailable && <CardToggle />}

      {/* 7 günlük liste */}
      <Card style={{ paddingHorizontal: 10, gap: 0 }}>
        <Row gap={0} style={{ paddingBottom: 6 }}>
          <Text
            style={{
              width: 76,
              fontFamily: fonts.semibold,
              fontSize: 11,
              color: c.mutedForeground,
            }}
          >
            Gün
          </Text>
          {PRAYERS.map((p) => (
            <Text
              key={p.key}
              style={{
                flex: 1,
                textAlign: "center",
                fontFamily: fonts.semibold,
                fontSize: 10,
                color: c.mutedForeground,
              }}
            >
              {p.label}
            </Text>
          ))}
        </Row>
        {upcoming.slice(0, 7).map((day) => (
          <Row
            key={day.date}
            gap={0}
            style={{
              paddingVertical: 7,
              borderTopWidth: 1,
              borderTopColor: c.border,
            }}
          >
            <Text
              style={{
                width: 76,
                fontFamily:
                  day.date === todayKey ? fonts.semibold : fonts.regular,
                fontSize: 11,
                color: day.date === todayKey ? EZAN : c.foreground,
              }}
              numberOfLines={1}
            >
              {dayLabel(day.date, todayKey)}
            </Text>
            {PRAYERS.map((p) => (
              <Text
                key={p.key}
                style={{
                  flex: 1,
                  textAlign: "center",
                  fontFamily: fonts.regular,
                  fontSize: 11,
                  color: c.foreground,
                  fontVariant: ["tabular-nums"],
                }}
              >
                {day[p.key]}
              </Text>
            ))}
          </Row>
        ))}
      </Card>
      <Muted style={{ fontSize: 11, textAlign: "center" }}>
        Kaynak: Diyanet İşleri Başkanlığı
      </Muted>
    </>
  );
}

/** Bildirim panelinde duran ezan kartı (varsayılan kapalı) + widget hatırlatması */
function CardToggle() {
  const c = useColors();
  const [on, setOn] = useState<boolean | null>(null);
  useEffect(() => {
    getEzanCard().then(setOn);
  }, []);
  const toggle = async (v: boolean) => {
    if (v) {
      const perm = await Notifications.requestPermissionsAsync().catch(() => null);
      if (perm && !perm.granted) return showAlert("Bildirim izni gerekli", "Kalıcı kart için telefon ayarlarından bildirimlere izin ver.");
    }
    setOn(v);
    await setEzanCard(v);
  };
  return (
    <Card>
      <Row gap={10}>
        <Clock size={18} color={EZAN} />
        <View style={{ flex: 1 }}>
          <Text style={{ fontFamily: fonts.semibold, fontSize: 14, color: c.foreground }}>Bildirim panelinde ezan kartı</Text>
          <Muted style={{ fontSize: 12 }}>Sıradaki vakit ve geri sayım panelde sürekli durur</Muted>
        </View>
        <Switch value={!!on} disabled={on === null} onValueChange={toggle} trackColor={{ true: EZAN }} />
      </Row>
      <Muted style={{ fontSize: 11 }}>{"İpucu: ana ekrana uzun basıp Widget'lar › Okuma Takip › “Ezan vakitleri”ni de ekleyebilirsin."}</Muted>
    </Card>
  );
}

function NotifyToggle({ days, place }: { days: PrayerDay[]; place: string }) {
  const c = useColors();
  const [on, setOn] = useState<boolean | null>(null);
  useEffect(() => {
    getEzanNotify().then(setOn);
  }, []);
  const toggle = async (v: boolean) => {
    if (v) {
      const perm = await Notifications.requestPermissionsAsync().catch(
        () => null,
      );
      if (perm && !perm.granted)
        return showAlert(
          "Bildirim izni gerekli",
          "Ezan bildirimi için telefon ayarlarından bildirimlere izin ver.",
        );
    }
    setOn(v);
    await setEzanNotify(v);
    await syncEzanNotifications(days, place).catch(() => {});
  };
  return (
    <Card>
      <Row gap={10}>
        <Bell size={18} color={EZAN} />
        <View style={{ flex: 1 }}>
          <Text
            style={{
              fontFamily: fonts.semibold,
              fontSize: 14,
              color: c.foreground,
            }}
          >
            Ezan vakti bildirimi
          </Text>
          <Muted style={{ fontSize: 12 }}>
            Sabah, öğle, ikindi, akşam ve yatsı vakti girince haber verir
          </Muted>
        </View>
        <Switch
          value={!!on}
          disabled={on === null}
          onValueChange={toggle}
          trackColor={{ true: EZAN }}
        />
      </Row>
    </Card>
  );
}

// ---------- Yer seçimi ----------
type Step = "country" | "city" | "district";

function LocationPicker({
  initial,
  onClose,
  onPick,
}: {
  initial: EzanLocation | null;
  onClose: () => void;
  onPick: (l: EzanLocation) => void;
}) {
  const c = useColors();
  const insets = useSafeAreaInsets();
  const fetcher = useApiFetch();
  const [country, setCountry] = useState<Place>(initial?.country ?? TURKIYE);
  const [city, setCity] = useState<Place | null>(null);
  const [step, setStep] = useState<Step>("city");
  const [term, setTerm] = useState("");

  const path =
    step === "country"
      ? "/api/ezan/ulkeler"
      : step === "city"
        ? `/api/ezan/sehirler?id=${country.id}`
        : `/api/ezan/ilceler?id=${city?.id}`;
  const list = useQuery<Place[]>({
    queryKey: [path],
    queryFn: () => loadEzan(path, fetcher<Place[]>),
    staleTime: DAY,
  });
  const items = useMemo(() => {
    const t = term.trim().toLocaleLowerCase("tr");
    const all = list.data ?? [];
    return t
      ? all.filter((p) => p.name.toLocaleLowerCase("tr").includes(t))
      : all;
  }, [list.data, term]);

  const choose = (p: Place) => {
    setTerm("");
    if (step === "country") {
      setCountry(p);
      setStep("city");
    } else if (step === "city") {
      setCity(p);
      setStep("district");
    } else if (city) onPick({ country, city, district: p });
  };
  const back = () => {
    setTerm("");
    if (step === "district") setStep("city");
    else if (step === "city") setStep("country");
    else onClose();
  };
  const title =
    step === "country"
      ? "Ülke seç"
      : step === "city"
        ? `İl seç · ${country.name}`
        : `İlçe seç · ${city?.name}`;

  return (
    <Modal visible animationType="slide" onRequestClose={back}>
      <View
        style={{
          flex: 1,
          backgroundColor: c.background,
          paddingTop: insets.top + 8,
        }}
      >
        <Row style={{ paddingHorizontal: 16, paddingBottom: 10 }} gap={10}>
          <Text
            style={{
              flex: 1,
              fontFamily: fonts.bold,
              fontSize: 17,
              color: c.foreground,
            }}
            numberOfLines={1}
          >
            {title}
          </Text>
          <Pressable onPress={onClose} hitSlop={10}>
            <X size={22} color={c.mutedForeground} />
          </Pressable>
        </Row>
        <View style={{ paddingHorizontal: 16, paddingBottom: 8 }}>
          <Row
            gap={8}
            style={{
              borderWidth: 1,
              borderColor: c.border,
              backgroundColor: c.card,
              borderRadius: 10,
              paddingHorizontal: 10,
            }}
          >
            <Search size={16} color={c.mutedForeground} />
            <TextInput
              value={term}
              onChangeText={setTerm}
              placeholder="Ara"
              placeholderTextColor={c.mutedForeground}
              style={{
                flex: 1,
                paddingVertical: 10,
                fontFamily: fonts.regular,
                color: c.foreground,
              }}
            />
          </Row>
          {step !== "country" && (
            <Pressable onPress={back} hitSlop={6} style={{ marginTop: 8 }}>
              <Text
                style={{ fontFamily: fonts.medium, fontSize: 13, color: EZAN }}
              >
                {step === "city"
                  ? `Ülke: ${country.name} · değiştir`
                  : "‹ İl seçimine dön"}
              </Text>
            </Pressable>
          )}
        </View>
        {list.isLoading ? (
          <Loading />
        ) : !list.data ? (
          <ErrorView
            message={list.error?.message ?? "Liste yüklenemedi"}
            onRetry={list.refetch}
          />
        ) : (
          <FlatList
            data={items}
            keyExtractor={(p) => p.id}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{
              paddingHorizontal: 16,
              paddingBottom: insets.bottom + 24,
            }}
            renderItem={({ item }) => (
              <Pressable
                onPress={() => choose(item)}
                style={{
                  paddingVertical: 13,
                  borderBottomWidth: 1,
                  borderBottomColor: c.border,
                }}
              >
                <Row>
                  <Text
                    style={{
                      flex: 1,
                      fontFamily: fonts.regular,
                      fontSize: 15,
                      color: c.foreground,
                    }}
                  >
                    {item.name}
                  </Text>
                  <ChevronRight size={16} color={c.mutedForeground} />
                </Row>
              </Pressable>
            )}
          />
        )}
      </View>
    </Modal>
  );
}
