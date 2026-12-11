import { Download, Sparkles } from "lucide-react-native";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, Modal, Pressable, ScrollView, Text, View } from "react-native";
import { showAlert } from "@/lib/dialog";
import { fonts, useColors } from "@/lib/theme";
import { applySilentUpdate, checkAppUpdate, currentVersion, fetchSilentUpdate, snoozeAppUpdate, type AppRelease } from "@/lib/updater";
import { installAppUpdate } from "../../modules/day-card-notification";
import { Button, Muted, Row } from "./ui";

const CHECK_EVERY = 6 * 3_600_000;
const listeners = new Set<() => void>();

/** Profildeki "Güncellemeleri denetle": pencere açıksa elle denetim yapar */
export function requestUpdateCheck() {
  listeners.forEach((f) => f());
}

/**
 * Güncelleme yöneticisi (uygulama açıkken hep bağlı):
 * - Sessiz güncellemeyi arka planda indirir, uygulama arka plana geçince uygular.
 * - Yeni sürüm (APK) varsa "Güncelle" penceresi gösterir: indirip Android'in kurulum ekranını açar.
 */
export function UpdatePrompt() {
  const c = useColors();
  const [release, setRelease] = useState<AppRelease | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [permission, setPermission] = useState(false);
  const lastCheck = useRef(0);

  const check = useCallback(async (manual = false) => {
    lastCheck.current = Date.now();
    fetchSilentUpdate().catch(() => {});
    try {
      const r = await checkAppUpdate(manual);
      if (r) setRelease(r);
      else if (manual) showAlert("Güncelsin", `Okuma Takip ${currentVersion()} en son sürüm.`);
    } catch {
      if (manual) showAlert("Denetlenemedi", "İnternet bağlantını kontrol edip tekrar dene.");
    }
  }, []);

  useEffect(() => {
    const t = setTimeout(() => check(), 3000);
    const manual = () => check(true);
    listeners.add(manual);
    const sub = AppState.addEventListener("change", (s) => {
      // Arka plana geçerken inmiş sessiz güncelleme uygulanır; öne gelince (seyrek) yeniden denetlenir
      if (s === "background") applySilentUpdate().catch(() => {});
      if (s === "active" && Date.now() - lastCheck.current > CHECK_EVERY) check();
    });
    return () => {
      clearTimeout(t);
      listeners.delete(manual);
      sub.remove();
    };
  }, [check]);

  if (!release) return null;
  const busy = progress !== null;
  const mb = (n: number) => (n / 1_048_576).toFixed(1).replace(".", ",");

  const install = async () => {
    setProgress(0);
    try {
      const r = await installAppUpdate(release.url, release.version, (got, total) => setProgress(total > 0 ? got / total : 0));
      setProgress(null);
      setPermission(r === "permission");
    } catch (e) {
      setProgress(null);
      showAlert("Güncelleme indirilemedi", (e as Error).message);
    }
  };

  return (
    <Modal transparent animationType="fade" visible onRequestClose={() => {
        if (!busy) setRelease(null);
      }}>
      <View style={{ flex: 1, backgroundColor: "#0007", justifyContent: "center", padding: 24 }}>
        <View style={{ backgroundColor: c.card, borderRadius: 20, padding: 20, gap: 12, borderWidth: 1, borderColor: c.border }}>
          <Row gap={10}>
            <View style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: c.primary + "1f", alignItems: "center", justifyContent: "center" }}>
              <Sparkles size={20} color={c.primary} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={{ fontFamily: fonts.bold, fontSize: 17, color: c.foreground }}>Yeni sürüm hazır</Text>
              <Muted>
                {currentVersion()} → {release.version} · {mb(release.size)} MB
              </Muted>
            </View>
          </Row>
          {!!release.notes && (
            <ScrollView style={{ maxHeight: 220, backgroundColor: c.muted, borderRadius: 12 }} contentContainerStyle={{ padding: 12 }}>
              <Text style={{ fontFamily: fonts.regular, fontSize: 13, lineHeight: 19, color: c.foreground }}>{release.notes}</Text>
            </ScrollView>
          )}
          {permission && (
            <Muted style={{ fontSize: 12 }}>
              Açılan ekranda &quot;Bu kaynaktan izin ver&quot;i aç, geri dön ve tekrar Güncelle&apos;ye bas. Bu izin yalnızca ilk güncellemede istenir.
            </Muted>
          )}
          {busy && (
            <View style={{ gap: 6 }}>
              <View style={{ height: 6, borderRadius: 3, backgroundColor: c.muted, overflow: "hidden" }}>
                <View style={{ width: `${Math.round((progress ?? 0) * 100)}%`, height: 6, backgroundColor: c.primary }} />
              </View>
              <Muted style={{ fontSize: 12, textAlign: "center" }}>İndiriliyor… %{Math.round((progress ?? 0) * 100)}</Muted>
            </View>
          )}
          <Button title={busy ? "İndiriliyor…" : "Güncelle"} icon={Download} onPress={install} loading={busy} disabled={busy} />
          {!busy && (
            <Pressable
              onPress={() => {
                snoozeAppUpdate(release.version);
                setRelease(null);
                setPermission(false);
              }}
              style={{ alignSelf: "center", padding: 6 }}
            >
              <Text style={{ fontFamily: fonts.semibold, fontSize: 13, color: c.mutedForeground }}>Sonra</Text>
            </Pressable>
          )}
          <Muted style={{ fontSize: 11, textAlign: "center" }}>Verilerin korunur; yeni sürüm mevcut uygulamanın üzerine kurulur.</Muted>
        </View>
      </View>
    </Modal>
  );
}
