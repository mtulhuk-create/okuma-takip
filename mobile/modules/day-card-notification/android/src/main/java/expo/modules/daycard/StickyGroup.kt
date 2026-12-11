package expo.modules.daycard

import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat

/**
 * Sabit kartları (bugünün kartı, ezan, kaza, kronometre) tek bildirimde birleştirir (ayardan açılır, varsayılan kapalı).
 * Android'in bildirim grubu kullanılır: kapalı hâlde tek bildirim her kartın bir satırlık özetini gösterir,
 * açılınca kartlar butonlarıyla birlikte alt alta tam hâlleriyle görünür.
 */
object StickyGroup {
  private const val PREFS = "okuma_sticky"
  private const val CHANNEL = "sabit_kartlar"
  const val GROUP = "okuma_sabit_kartlar"
  const val SUMMARY_ID = 6990

  // Kartların sırası (grup açılınca yukarıdan aşağı)
  const val ORDER_DAY = "1"
  const val ORDER_EZAN = "2"
  const val ORDER_KAZA = "3"
  const val ORDER_CHRONO = "4"

  fun isCombined(context: Context) = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean("combined", false)

  /** Birleşik mod açıksa kart gruba katılır */
  fun apply(context: Context, builder: NotificationCompat.Builder, order: String): NotificationCompat.Builder {
    builder.setSortKey(order)
    if (isCombined(context)) builder.setGroup(GROUP).setGroupAlertBehavior(NotificationCompat.GROUP_ALERT_CHILDREN)
    return builder
  }

  /** Ayar değişince tüm kartlar yeniden çizilir (gruba girer ya da gruptan çıkar) */
  fun setCombined(context: Context, on: Boolean) {
    context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putBoolean("combined", on).apply()
    val nm = NotificationManagerCompat.from(context)
    // Grup değişikliği bazı sürümlerde yerinde güncellenmiyor: kartlar kaldırılıp yeniden gösterilir
    for (id in DayCardRenderer.ids(context)) {
      nm.cancel(DayCardRenderer.notificationId(id))
      DayCardRenderer.load(context, id)?.let { runCatching { DayCardRenderer.render(context, it, silent = true) } }
    }
    if (KazaCard.isShown(context)) {
      nm.cancel(KazaCard.NOTIFICATION_ID)
      KazaCard.load(context)?.let { runCatching { KazaCard.render(context, it) } }
    }
    if (ChronoCard.isEnabled(context)) {
      nm.cancel(ChronoCard.NOTIFICATION_ID)
      runCatching { ChronoCard.render(context) }
    }
    nm.cancel(EzanCard.NOTIFICATION_ID)
    runCatching { EzanCard.refresh(context) }
    refresh(context)
  }

  /** Özet bildirimi: grupta kart varsa gösterilir (her kart bir satır), yoksa kaldırılır */
  fun refresh(context: Context) {
    val nm = NotificationManagerCompat.from(context)
    if (!isCombined(context) || Build.VERSION.SDK_INT < Build.VERSION_CODES.M) {
      nm.cancel(SUMMARY_ID)
      return
    }
    val sys = context.getSystemService(NotificationManager::class.java)
    val children = runCatching { sys.activeNotifications.toList() }.getOrDefault(emptyList())
      .filter { it.id != SUMMARY_ID && it.notification.group == GROUP }
      .sortedBy { it.notification.sortKey ?: "9" }
    if (children.isEmpty()) {
      nm.cancel(SUMMARY_ID)
      return
    }
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && sys.getNotificationChannel(CHANNEL) == null) {
      sys.createNotificationChannel(NotificationChannel(CHANNEL, "Sabit kartlar (tek bildirim)", NotificationManager.IMPORTANCE_LOW).apply {
        description = "Açık sabit kartları tek bildirimde toplar"
        setSound(null, null)
        enableVibration(false)
        setShowBadge(false)
      })
    }
    val lines = children.map { sbn ->
      val e = sbn.notification.extras
      val title = e.getCharSequence(NotificationCompat.EXTRA_TITLE)?.toString().orEmpty()
      val text = (e.getCharSequence(NotificationCompat.EXTRA_SUB_TEXT) ?: e.getCharSequence(NotificationCompat.EXTRA_TEXT))?.toString().orEmpty()
      listOf(title, text).filter { it.isNotBlank() }.joinToString(" · ")
    }
    val style = NotificationCompat.InboxStyle().setSummaryText("${children.size} sabit kart")
    lines.forEach { style.addLine(it) }
    val icon = context.resources.getIdentifier("notification_icon", "drawable", context.packageName).takeIf { it != 0 } ?: android.R.drawable.ic_dialog_info
    val builder = NotificationCompat.Builder(context, CHANNEL)
      .setSmallIcon(icon)
      .setContentTitle("Okuma Takip")
      .setContentText(lines.firstOrNull().orEmpty())
      .setStyle(style)
      .setGroup(GROUP)
      .setGroupSummary(true)
      .setGroupAlertBehavior(NotificationCompat.GROUP_ALERT_CHILDREN)
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .setSilent(true)
      .setShowWhen(false)
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
      .setColor(0xFF9B2C2C.toInt())
    context.packageManager.getLaunchIntentForPackage(context.packageName)?.let {
      builder.setContentIntent(android.app.PendingIntent.getActivity(context, SUMMARY_ID, it, android.app.PendingIntent.FLAG_IMMUTABLE or android.app.PendingIntent.FLAG_UPDATE_CURRENT))
    }
    try {
      nm.notify(SUMMARY_ID, builder.build())
    } catch (_: SecurityException) {
      // Bildirim izni yok
    }
  }
}
