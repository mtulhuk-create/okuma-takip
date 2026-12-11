// Profil › Bildirimler: "Bugün işaretleme yapmadın" saatlik hatırlatması (son bildirimden N saat önce başlar)
import { useEffect, useRef, useState } from "react";
import { Pressable, Switch, Text, View } from "react-native";
import { Muted, Row } from "@/components/ui";
import { useApiFetch } from "@/lib/api";
import { getNagHours, NAG_DEFAULT, NAG_MAX, SCHEDULE_PATH, setNagHours, syncSchedule } from "@/lib/notifications";
import { fonts, useColors } from "@/lib/theme";

export function NagSetting() {
  const c = useColors();
  const fetcher = useApiFetch();
  const [hours, setHours] = useState<number | null>(null);
  const last = useRef(NAG_DEFAULT);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    getNagHours().then((h) => {
      if (h > 0) last.current = h;
      setHours(h);
    });
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);

  if (hours === null) return null;
  const save = (h: number) => {
    if (h > 0) last.current = h;
    setHours(h);
    // Art arda basışlarda plan bir kez yenilenir
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(async () => {
      await setNagHours(h);
      await syncSchedule(() => fetcher(SCHEDULE_PATH)).catch(() => {});
    }, 600);
  };
  const on = hours > 0;
  return (
    <View style={{ gap: 8, borderTopWidth: 1, borderTopColor: c.border, paddingTop: 10 }}>
      <Row style={{ justifyContent: "space-between" }}>
        <View style={{ flex: 1 }}>
          <Text style={{ fontFamily: fonts.semibold, fontSize: 14, color: c.foreground }}>İşaretleme hatırlatması</Text>
          <Muted>Okumanı işaretlemediysen son bildirim saatinden önceki saatlerde her saat “Bugün işaretleme yapmadın” bildirimi gelir. İşaretleyince durur.</Muted>
        </View>
        <Switch value={on} onValueChange={(v) => save(v ? last.current : 0)} trackColor={{ true: c.primary, false: c.muted }} thumbColor="#fff" />
      </Row>
      {on && (
        <Row gap={8}>
          <Muted style={{ flex: 1 }}>Son bildirimden kaç saat önce başlasın</Muted>
          <Step label="−" onPress={() => save(hours - 1)} disabled={hours <= 1} />
          <Text style={{ minWidth: 52, textAlign: "center", fontFamily: fonts.bold, fontSize: 14, color: c.foreground }}>{hours} saat</Text>
          <Step label="+" onPress={() => save(hours + 1)} disabled={hours >= NAG_MAX} />
        </Row>
      )}
    </View>
  );
}

function Step({ label, onPress, disabled }: { label: string; onPress: () => void; disabled: boolean }) {
  const c = useColors();
  return (
    <Pressable onPress={onPress} disabled={disabled} hitSlop={4} style={{ width: 36, height: 32, borderRadius: 8, borderWidth: 1, borderColor: c.border, backgroundColor: c.card, alignItems: "center", justifyContent: "center", opacity: disabled ? 0.4 : 1 }}>
      <Text style={{ fontFamily: fonts.bold, fontSize: 16, color: c.foreground, lineHeight: 20 }}>{label}</Text>
    </Pressable>
  );
}
