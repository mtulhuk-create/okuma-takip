package expo.modules.daycard

import android.content.ComponentName
import android.content.pm.PackageManager
import androidx.core.app.NotificationManagerCompat
import com.google.firebase.FirebaseApp
import com.google.firebase.messaging.FirebaseMessaging
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import org.json.JSONArray
import org.json.JSONObject

class DayCardNotificationModule : Module() {
  private val context get() = requireNotNull(appContext.reactContext) { "React context yok" }

  override fun definition() = ModuleDefinition {
    Name("DayCardNotification")

    Events("onUpdateProgress")

    // Uygulama içi güncelleme: "ready" (kurulum ekranı açıldı) ya da "permission" (önce izin ekranı açıldı)
    AsyncFunction("installUpdate") { url: String, version: String, promise: Promise ->
      val ctx = context
      Thread {
        try {
          val apk = AppUpdater.download(ctx, url, version) { got, total ->
            runCatching { sendEvent("onUpdateProgress", mapOf("received" to got.toDouble(), "total" to total.toDouble())) }
          }
          if (!AppUpdater.canInstall(ctx)) {
            AppUpdater.openInstallPermission(ctx)
            promise.resolve("permission")
          } else {
            AppUpdater.install(ctx, apk)
            promise.resolve("ready")
          }
        } catch (e: Throwable) {
          promise.reject("ERR_UPDATE", e.message ?: "Güncelleme indirilemedi", e)
        }
      }.start()
    }

    Function("show") { json: String ->
      DayCardRenderer.render(context, JSONObject(json))
    }

    // Sonraki okuma günlerinin kartları: gün başında uygulama açılmadan gösterilir
    Function("schedule") { json: String ->
      DayCardScheduler.schedule(context, JSONArray(json))
    }

    // Namaz kaza kartı: son geri alınabilir kılınan (last) korunur
    Function("showKaza") { json: String ->
      val p = JSONObject(json)
      // Kartta son işlem (geri al) ve seçili mod uygulama yenilese de korunur
      KazaCard.load(context)?.let { old ->
        for (k in listOf("last", "lastOp", "mode")) old.optString(k).takeIf { it.isNotEmpty() }?.let { p.put(k, it) }
      }
      KazaCard.render(context, p)
    }

    // Uygulama kapalıyken grup mesajı kontrolü (yerel; JS başlatmaz)
    Function("configureInbox") { apiUrl: String, token: String, enabled: Boolean ->
      InboxPoller.configure(context, apiUrl, token, enabled)
    }

    Function("setInboxAfter") { iso: String ->
      InboxPoller.setAfter(context, iso)
    }

    // Grup mesajı bildirimi (WhatsApp grubu tarzı); uygulama açıkken JS de bunu kullanır
    Function("showMessages") { json: String, skipGroupId: String ->
      // Avatar fotoğrafı indirilebilir: arka planda
      val ctx = context
      Thread { runCatching { InboxPoller.showAll(ctx, JSONArray(json), skipGroupId.ifEmpty { null }) } }.start()
    }

    Function("dismissMessages") { groupId: String ->
      InboxPoller.dismiss(context, groupId)
    }

    // Anlık bildirim çalışıyor mu (yedek mesaj kontrolünün sıklığı buna göre)
    Function("setPushActive") { on: Boolean ->
      InboxPoller.setPushActive(context, on)
    }

    // Ekranda açık olan sohbet: onun anlık mesajları bildirilmez
    Function("setOpenChat") { groupId: String ->
      InboxPoller.openChat = groupId.ifEmpty { null }
    }

    // Anlık bildirim (Firebase) cihaz kaydı; Firebase ayarlı değilse boş döner
    AsyncFunction("getPushToken") { promise: Promise ->
      try {
        if (FirebaseApp.getApps(context).isEmpty()) {
          promise.resolve("")
        } else {
          FirebaseMessaging.getInstance().token
            .addOnSuccessListener { promise.resolve(it ?: "") }
            .addOnFailureListener { promise.resolve("") }
        }
      } catch (_: Throwable) {
        promise.resolve("")
      }
    }

    // Kronometre (saat hesabıyla okuyanlar için, ayardan açılır)
    Function("showChrono") {
      ChronoCard.show(context)
    }

    Function("hideChrono") {
      ChronoCard.hide(context)
    }

    // Ezan vakitleri: kart ve widget bu kayıttan çizilir
    Function("setEzanData") { json: String ->
      EzanCard.setData(context, json)
    }

    Function("setEzanCard") { on: Boolean ->
      EzanCard.setCardEnabled(context, on)
    }

    // Sabit kartları tek bildirimde birleştir (Android bildirim grubu)
    Function("setStickyCombined") { on: Boolean ->
      StickyGroup.setCombined(context, on)
    }

    Function("getStickyCombined") {
      StickyGroup.isCombined(context)
    }

    // Sabit bildirim kapalıyken kart verisi yine gelir (widget için); bildirim gösterilmez
    Function("setDayNotify") { on: Boolean ->
      DayCardRenderer.setNotify(context, on)
      StickyGroup.refresh(context)
    }

    Function("setKazaNotify") { on: Boolean ->
      KazaCard.setNotify(context, on)
      StickyGroup.refresh(context)
    }

    Function("hideKaza") {
      KazaCard.hide(context)
    }

    // Uygulama simgesi: başlatıcı takma adlarından biri açılır, diğeri kapatılır (light / dark)
    Function("getAppIcon") {
      val pm = context.packageManager
      val dark = ComponentName(context.packageName, "${context.packageName}.IconDark")
      if (pm.getComponentEnabledSetting(dark) == PackageManager.COMPONENT_ENABLED_STATE_ENABLED) "dark" else "light"
    }

    Function("setAppIcon") { name: String ->
      val pm = context.packageManager
      val on = if (name == "dark") "IconDark" else "IconLight"
      val off = if (name == "dark") "IconLight" else "IconDark"
      // Önce yenisi açılır ki başlatıcıda simgesiz an olmasın
      pm.setComponentEnabledSetting(ComponentName(context.packageName, "${context.packageName}.$on"), PackageManager.COMPONENT_ENABLED_STATE_ENABLED, PackageManager.DONT_KILL_APP)
      pm.setComponentEnabledSetting(ComponentName(context.packageName, "${context.packageName}.$off"), PackageManager.COMPONENT_ENABLED_STATE_DISABLED, PackageManager.DONT_KILL_APP)
    }

    Function("hide") { id: String ->
      NotificationManagerCompat.from(context).cancel(DayCardRenderer.notificationId(id))
      DayCardRenderer.forget(context, id)
      StickyGroup.refresh(context)
      CardWidgets.updateDay(context)
    }

    Function("hideAll") {
      val nm = NotificationManagerCompat.from(context)
      for (id in DayCardRenderer.ids(context)) {
        nm.cancel(DayCardRenderer.notificationId(id))
        DayCardRenderer.forget(context, id)
      }
      StickyGroup.refresh(context)
      CardWidgets.updateDay(context)
    }
  }
}
