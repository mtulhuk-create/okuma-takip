// Profil › Sabit bildirimler: bildirim panelinde duran kartların hepsi tek yerden açılıp kapanır.
// Kartlar kendi ekranlarından da açılabilir (Kaza, Vakitler); burada aynı ayarlar kullanılır.
import { useQueryClient } from "@tanstack/react-query";
import { BookOpen, Clock, Layers, MoonStar, Timer } from "lucide-react-native";
import { useEffect, useState } from "react";
import { Platform, Switch, Text, View } from "react-native";
import { Card, Muted, Row, Title } from "@/components/ui";
import { useApiFetch } from "@/lib/api";
import { getChronoPref, setChronoPref } from "@/lib/chrono";
import { getEzanCard, getEzanLocation, setEzanCard } from "@/lib/ezan";
import { getKazaStickyPref, setKazaStickyPref, syncKazaCard, type KazaState } from "@/lib/kaza";
import { getStickyPref, SCHEDULE_PATH, setStickyPref, setupNotifications, syncSchedule } from "@/lib/notifications";
import { fonts, useColors } from "@/lib/theme";
import { LITE } from "@/lib/variant";
import { ezanNativeAvailable, getStickyCombined, kazaNotificationAvailable, setStickyCombined, stickyCombineAvailable } from "../../modules/day-card-notification";
import type { LucideIcon } from "lucide-react-native";

type Prefs = { day: boolean; ezan: boolean; kaza: boolean; chrono: boolean; combined: boolean };

function Item({ icon: Icon, color, title, hint, value, onChange, last }: { icon: LucideIcon; color: string; title: string; hint: string; value: boolean; onChange: (v: boolean) => void; last?: boolean }) {
  const c = useColors();
  return (
    <Row gap={10} style={{ alignItems: "flex-start", paddingVertical: 10, borderBottomWidth: last ? 0 : 1, borderBottomColor: c.border }}>
      <View style={{ width: 30, height: 30, borderRadius: 8, backgroundColor: color + "1f", alignItems: "center", justifyContent: "center", marginTop: 2 }}>
        <Icon size={16} color={color} />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={{ fontFamily: fonts.semibold, fontSize: 14, color: c.foreground }}>{title}</Text>
        <Muted style={{ fontSize: 12 }}>{hint}</Muted>
      </View>
      <Switch value={value} onValueChange={onChange} trackColor={{ true: color, false: c.muted }} thumbColor="#fff" />
    </Row>
  );
}

export function StickySettings() {
  const c = useColors();
  const qc = useQueryClient();
  const fetcher = useApiFetch();
  const [p, setP] = useState<Prefs | null>(null);
  const [hasPlace, setHasPlace] = useState(true);
  const [kazaOn, setKazaOn] = useState(true);

  useEffect(() => {
    let alive = true;
    (async () => {
      const next: Prefs = { day: await getStickyPref(), ezan: await getEzanCard(), kaza: await getKazaStickyPref(), chrono: await getChronoPref(), combined: getStickyCombined() };
      const loc = await getEzanLocation();
      const k = qc.getQueryData<KazaState>(["/api/m/kaza"]);
      if (!alive) return;
      setP(next);
      setHasPlace(!!loc);
      if (k) setKazaOn(k.enabled);
    })();
    return () => {
      alive = false;
    };
  }, [qc]);

  if (LITE || Platform.OS !== "android" || !p) return null;
  const set = (k: keyof Prefs, v: boolean) => setP((o) => (o ? { ...o, [k]: v } : o));
  const native = kazaNotificationAvailable;

  return (
    <Card>
      <Row>
        <Layers size={18} color={c.primary} />
        <Title>Sabit bildirimler</Title>
      </Row>
      <Muted>Bildirim panelinde ve kilit ekranında sürekli duran kartlar. İstediğini aç; hepsini tek bildirimde de toplayabilirsin.</Muted>
      <Muted style={{ fontSize: 12 }}>Widget olarak da var (ezan, bugünün kartı, kaza, kronometre): ana ekranda boş yere basılı tut › Widget&apos;lar › Okuma Takip. Kilit ekranı widget&apos;ı destekleyen telefonlarda oraya da eklenebilir.</Muted>
      <View>
        <Item
          icon={BookOpen}
          color={c.primary}
          title="Bugünün kartı"
          hint="Okuma günü boyunca kalan süre, kimin okuduğu ve uygulamayı açmadan bildirme butonları"
          value={p.day}
          onChange={async (v) => {
            set("day", v);
            await setStickyPref(v);
            await setupNotifications().catch(() => {});
            await syncSchedule(() => fetcher(SCHEDULE_PATH)).catch(() => {});
          }}
        />
        {ezanNativeAvailable && (
          <Item
            icon={Clock}
            color="#0f766e"
            title="Ezan vakti"
            hint={hasPlace ? "Sıradaki vakit, geri sayım ve günün vakitleri" : "Önce Namaz › Vakitler'den yerini seç"}
            value={p.ezan}
            onChange={async (v) => {
              set("ezan", v);
              await setEzanCard(v);
            }}
          />
        )}
        {native && (
          <Item
            icon={MoonStar}
            color="#4f46e5"
            title="Namaz kaza"
            hint={kazaOn ? "Kalan kazalar ve vakit butonlarıyla “kıldım” bildirme" : "Önce Namaz › Kaza'dan kaza takibini aç"}
            value={p.kaza}
            onChange={async (v) => {
              set("kaza", v);
              await setKazaStickyPref(v);
              const s = await qc.fetchQuery({ queryKey: ["/api/m/kaza"], queryFn: () => fetcher<KazaState>("/api/m/kaza"), staleTime: 15_000 }).catch(() => undefined);
              if (s) setKazaOn(s.enabled);
              await syncKazaCard(s);
            }}
          />
        )}
        {native && (
          <Item
            icon={Timer}
            color="#9b2c2c"
            title="Kronometre"
            hint="Okuma süreni ölçmek için başlat, durdur, sıfırla"
            value={p.chrono}
            onChange={async (v) => {
              set("chrono", v);
              await setupNotifications().catch(() => {});
              await setChronoPref(v);
            }}
            last={!stickyCombineAvailable}
          />
        )}
        {stickyCombineAvailable && (
          <Item
            icon={Layers}
            color={c.foreground}
            title="Hepsi tek bildirimde"
            hint="Açık kartlar tek bildirimde sayfa sayfa: ‹ › ile ezan → bugün → kronometre → kaza arasında geçilir (30 sn sonra ilk karta döner); bildirim açılınca hepsi alt alta"
            value={p.combined}
            onChange={(v) => {
              set("combined", v);
              setStickyCombined(v);
            }}
            last
          />
        )}
      </View>
    </Card>
  );
}
