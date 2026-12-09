import { Tabs } from "expo-router/js-tabs";
import { Bell, BookOpen, MoonStar, User, Users, type LucideIcon } from "lucide-react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { NameSheet } from "@/components/name-sheet";
import { useApi } from "@/lib/api";
import { fonts, useColors } from "@/lib/theme";
import type { MeResponse } from "@/lib/types";

const icon = (Icon: LucideIcon) =>
  function TabIcon({ color, focused }: { color: unknown; focused: boolean }) {
    return <Icon size={23} color={String(color)} strokeWidth={focused ? 2.4 : 2} />;
  };

export default function TabsLayout() {
  const c = useColors();
  const me = useApi<MeResponse>("/api/m/me");
  // Uygulama kenardan kenara çizilir: alt menü, sistemin gezinme çubuğu (3 tuş / hareket çubuğu) kadar yükseltilir
  const insets = useSafeAreaInsets();
  return (
    <>
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: c.primary,
        tabBarInactiveTintColor: c.mutedForeground,
        tabBarStyle: { backgroundColor: c.card, borderTopColor: c.border, height: 58 + insets.bottom, paddingTop: 6 },
        tabBarLabelStyle: { fontFamily: fonts.semibold, fontSize: 11 },
        tabBarBadgeStyle: { backgroundColor: c.destructive, fontFamily: fonts.semibold, fontSize: 10 },
      }}
    >
      <Tabs.Screen name="index" options={{ title: "Bugün", tabBarIcon: icon(BookOpen) }} />
      {/* Okunmamış mesajı olan grup sayısı */}
      <Tabs.Screen name="groups" options={{ title: "Gruplar", tabBarIcon: icon(Users), tabBarBadge: me.data?.unreadGroups || undefined, tabBarBadgeStyle: { backgroundColor: c.primary, color: c.primaryForeground, fontFamily: fonts.semibold, fontSize: 10 } }} />
      <Tabs.Screen name="kaza" options={{ title: "Namaz", tabBarIcon: icon(MoonStar) }} />
      <Tabs.Screen name="notifications" options={{ title: "Bildirimler", tabBarIcon: icon(Bell), tabBarBadge: me.data?.badge || undefined }} />
      <Tabs.Screen name="profile" options={{ title: "Profil", tabBarIcon: icon(User) }} />
    </Tabs>
      {/* Ad soyad girilmemişse uygulamayı kullanmadan önce istenir */}
      {me.data && <NameSheet visible={me.data.user.nameConfirmed === false} name={me.data.user.name} required />}
    </>
  );
}
