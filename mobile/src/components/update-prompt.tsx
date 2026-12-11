import { Download, RefreshCw, Sparkles } from "lucide-react-native";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, Modal, Pressable, ScrollView, Text, View } from "react-native";
import { showAlert } from "@/lib/dialog";
import { fonts, useColors } from "@/lib/theme";
import { applyQuickUpdate, checkAppUpdate, currentVersion, fetchQuickUpdate, snoozeAppUpdate, type AppRelease } from "@/lib/updater";
import { installAppUpdate } from "../../modules/day-card-notification";
import { Button, Muted, Row } from "./ui";

const CHECK_EVERY = 3 * 3_600_000;
const listeners = new Set<() => void>();

/** Profildeki "Güncellemeleri denetle" */
export function requestUpdateCheck() {
  listeners.forEach((f) => f());
}

type Pending = { kind: "apk"; release: AppRelease } | { kind: "quick"; message: string };

/**
 * Güncelleme penceresi (uygulama açıkken hep bağlı):
 * - Küçük güncelleme: arka planda iner; "Yükle" ile uygulama birkaç saniyede yeni hâliyle açılır.
 * - Yeni sürüm (APK): "Güncelle" ile iner, Android'in kurulum ekranında "Yükle" onaylanır.
 */
export function UpdatePrompt() {
  const c = useColors();
  const [pending, setPending] = useState<Pending | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [permission, setPermission] = useState(false);
  const [applying, setApplying] = useState(false);
  const lastCheck = useRef(0);

  const check = useCallback(async (manual = false) => {
    lastCheck.current = Date.now();
    try {
      // Yeni sürüm öncelikli (küçük güncellemeleri de içerir)
      const r = await checkAppUpdate(manual);
      if (r) return setPending({ kind: "apk", release: r });
      const q = await fetchQuickUpdate().catch(() => null);
      if (q) return setPending({ kind: "quick", message: q.message });
      if (manual) showAlert("Güncelsin", `Okuma Takip ${currentVersion()} en son sürüm.`);
    } catch {
      if (manual) showAlert("Denetlenemedi", "İnternet bağlantını kontrol edip tekrar dene.");
    }
  }, []);

  useEffect(() => {
    const t = setTimeout(() => check(), 3000);
    const manual = () => check(true);
    listeners.add(manual);
    const sub = AppState.addEventListener("change", (s) => {
      if (s === "active" && Date.now() - lastCheck.current > CHECK_EVERY) check();
    });
    return () => {
      clearTimeout(t);
      listeners.delete(manual);
      sub.remove();
    };
  }, [check]);

  if (!pending) return null;
  const busy = progress !== null || applying;
  const mb = (n: number) => (n / 1_048_576).toFixed(1).replace(".", ",");
  const close = () => {
    if (pending.kind === "apk") snoozeAppUpdate(pending.release.version);
    setPending(null);
    setPermission(false);
  };

  const run = async () => {
    if (pending.kind === "quick") {
      setApplying(true);
      try {
        await applyQuickUpdate();
      } catch (e) {
        setApplying(false);
        showAlert("Güncelleme yüklenemedi", (e as Error).message);
      }
      return;
    }
    setProgress(0);
    try {
      const r = await installAppUpdate(pending.release.url, pending.release.version, (got, total) => setProgress(total > 0 ? got / total : 0));
      setProgress(null);
      setPermission(r === "permission");
    } catch (e) {
      setProgress(null);
      showAlert("Güncelleme indirilemedi", (e as Error).message);
    }
  };

  const apk = pending.kind === "apk";
  const notes = apk ? pending.release.notes : pending.message;
  return (
    <Modal transparent animationType="fade" visible onRequestClose={() => (busy ? undefined : close())}>
      <View style={{ flex: 1, backgroundColor: "#0007", justifyContent: "center", padding: 24 }}>
        <View style={{ backgroundColor: c.card, borderRadius: 20, padding: 20, gap: 12, borderWidth: 1, borderColor: c.border }}>
          <Row gap={10}>
            <View style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: c.primary + "1f", alignItems: "center", justifyContent: "center" }}>
              <Sparkles size={20} color={c.primary} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={{ fontFamily: fonts.bold, fontSize: 17, color: c.foreground }}>{apk ? "Yeni sürüm hazır" : "Yeni güncelleme hazır"}</Text>
              <Muted>{apk ? `${currentVersion()} → ${pending.release.version} · ${mb(pending.release.size)} MB` : "İndirildi · yüklemek birkaç saniye sürer"}</Muted>
            </View>
          </Row>
          {!!notes && (
            <ScrollView style={{ maxHeight: 220, backgroundColor: c.muted, borderRadius: 12 }} contentContainerStyle={{ padding: 12 }}>
              <Text style={{ fontFamily: fonts.regular, fontSize: 13, lineHeight: 19, color: c.foreground }}>{notes}</Text>
            </ScrollView>
          )}
          {permission && (
            <Muted style={{ fontSize: 12 }}>
              Açılan ekranda &quot;Bu kaynaktan izin ver&quot;i aç, geri dön ve tekrar Güncelle&apos;ye bas. Bu izin yalnızca ilk seferde istenir.
            </Muted>
          )}
          {progress !== null && (
            <View style={{ gap: 6 }}>
              <View style={{ height: 6, borderRadius: 3, backgroundColor: c.muted, overflow: "hidden" }}>
                <View style={{ width: `${Math.round(progress * 100)}%`, height: 6, backgroundColor: c.primary }} />
              </View>
              <Muted style={{ fontSize: 12, textAlign: "center" }}>İndiriliyor… %{Math.round(progress * 100)}</Muted>
            </View>
          )}
          <Button
            title={applying ? "Yükleniyor…" : progress !== null ? "İndiriliyor…" : apk ? "Güncelle" : "Yükle"}
            icon={apk ? Download : RefreshCw}
            onPress={run}
            loading={busy}
            disabled={busy}
          />
          {!busy && (
            <Pressable onPress={close} style={{ alignSelf: "center", padding: 6 }}>
              <Text style={{ fontFamily: fonts.semibold, fontSize: 13, color: c.mutedForeground }}>Sonra</Text>
            </Pressable>
          )}
          <Muted style={{ fontSize: 11, textAlign: "center" }}>
            {apk ? "Verilerin korunur; yeni sürüm mevcut uygulamanın üzerine kurulur." : "Verilerin korunur. Sonra dersen bir sonraki açılışta kendiliğinden yüklenir."}
          </Muted>
        </View>
      </View>
    </Modal>
  );
}
