package expo.modules.daycard

import android.app.AlarmManager
import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.SystemClock
import android.view.View
import android.widget.RemoteViews
import androidx.core.content.ContextCompat

/**
 * Sabit kartların ana ekran (ve destekleyen sürümlerde kilit ekranı) widget'ları: bugünün kartı, namaz kaza, kronometre.
 * Ezan vakti widget'ı EzanCard'dadır. Kartlar bildirimle aynı veriden çizilir; butonlar bildirimdeki gibi
 * uygulama açılmadan çalışır. Kart değişince (buton, uygulama, anlık bildirim) widget'lar da tazelenir.
 */
object CardWidgets {
  private fun ids(context: Context, cls: Class<*>): IntArray =
    runCatching { AppWidgetManager.getInstance(context).getAppWidgetIds(ComponentName(context, cls)) }.getOrDefault(IntArray(0))

  /**
   * Bildirim yazı stilleri widget'ta temaya uymayabilir: yazı renkleri açık/koyu temaya göre verilir
   * (Android 12+ renk kaynağı widget'ı gösteren tarafta çözülür, tema değişince de doğru kalır).
   */
  fun tint(context: Context, v: RemoteViews, fg: List<Int>, muted: List<Int>) {
    for ((list, color) in listOf(fg to R.color.okuma_fg, muted to R.color.okuma_muted)) for (id in list) {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) v.setColorStateList(id, "setTextColor", color)
      else v.setTextColor(id, ContextCompat.getColor(context, color))
    }
  }

  private fun open(context: Context, uri: String, code: Int): PendingIntent? {
    val i = context.packageManager.getLaunchIntentForPackage(context.packageName)?.apply {
      action = Intent.ACTION_VIEW
      data = Uri.parse(uri)
      flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
    } ?: return null
    return PendingIntent.getActivity(context, code, i, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
  }

  private fun frame(context: Context, label: String, color: Int): RemoteViews {
    val v = RemoteViews(context.packageName, R.layout.okuma_card_widget)
    v.setTextViewText(R.id.wg_label, label)
    v.setTextColor(R.id.wg_label, color)
    v.removeAllViews(R.id.wg_body)
    v.setViewVisibility(R.id.wg_count, View.GONE)
    return v
  }

  private fun empty(v: RemoteViews, text: String) {
    v.setViewVisibility(R.id.wg_body, View.GONE)
    v.setViewVisibility(R.id.wg_empty, View.VISIBLE)
    v.setTextViewText(R.id.wg_empty, text)
  }

  fun updateDay(context: Context) {
    val ids = ids(context, DayWidget::class.java)
    if (ids.isEmpty()) return
    runCatching {
      val p = DayCardRenderer.widgetCard(context)
      val v = frame(context, "Bugünün kartı", 0xFF9B2C2C.toInt())
      if (p == null) {
        empty(v, "Şu an açık okuma günü yok")
        open(context, "okumatakip://", 7101)?.let { v.setOnClickPendingIntent(R.id.wg_root, it) }
      } else {
        val deadline = p.optLong("deadline")
        v.setViewVisibility(R.id.wg_count, View.VISIBLE)
        v.setChronometer(R.id.wg_count, SystemClock.elapsedRealtime() + (deadline - System.currentTimeMillis()), null, true)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) v.setChronometerCountDown(R.id.wg_count, true)
        v.addView(R.id.wg_body, DayCardRenderer.widgetView(context, p))
        open(context, "okumatakip://group/${p.optString("id")}", 7101)?.let { v.setOnClickPendingIntent(R.id.wg_root, it) }
        // Gün kapanınca widget sıradaki karta / boş hâle geçsin
        val am = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        val pi = PendingIntent.getBroadcast(context, "widgets-day".hashCode(), Intent(context, StickyReceiver::class.java).setAction(StickyGroup.ACTION_WIDGETS), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        am.cancel(pi)
        am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, deadline + 1000, pi)
      }
      AppWidgetManager.getInstance(context).updateAppWidget(ids, v)
    }
  }

  fun updateKaza(context: Context) {
    val ids = ids(context, KazaWidget::class.java)
    if (ids.isEmpty()) return
    runCatching {
      val p = KazaCard.load(context)
      val v = frame(context, "Namaz kaza", 0xFF4F46E5.toInt())
      if (p == null) empty(v, "Kaza takibi kapalı: uygulamada Namaz › Kaza'dan aç")
      else {
        val body = KazaCard.bigView(context, p, null)
        tint(context, body, listOf(R.id.kc_sabah, R.id.kc_ogle, R.id.kc_ikindi, R.id.kc_aksam, R.id.kc_yatsi, R.id.kc_vitir), listOf(R.id.k_status, R.id.k_undo))
        v.addView(R.id.wg_body, body)
      }
      open(context, "okumatakip://kaza?view=kaza", 7102)?.let { v.setOnClickPendingIntent(R.id.wg_root, it) }
      AppWidgetManager.getInstance(context).updateAppWidget(ids, v)
    }
  }

  fun updateChrono(context: Context) {
    val ids = ids(context, ChronoWidget::class.java)
    if (ids.isEmpty()) return
    runCatching {
      val v = frame(context, "Kronometre · ${ChronoCard.statusText(context)}", 0xFF9B2C2C.toInt())
      val body = ChronoCard.view(context)
      tint(context, body, listOf(R.id.ch_time), emptyList())
      v.addView(R.id.wg_body, body)
      AppWidgetManager.getInstance(context).updateAppWidget(ids, v)
    }
  }

  fun updateAll(context: Context) {
    updateDay(context)
    updateKaza(context)
    updateChrono(context)
  }
}

class DayWidget : AppWidgetProvider() {
  override fun onUpdate(context: Context, appWidgetManager: AppWidgetManager, appWidgetIds: IntArray) {
    CardWidgets.updateDay(context)
  }
}

class KazaWidget : AppWidgetProvider() {
  override fun onUpdate(context: Context, appWidgetManager: AppWidgetManager, appWidgetIds: IntArray) {
    CardWidgets.updateKaza(context)
  }
}

class ChronoWidget : AppWidgetProvider() {
  override fun onUpdate(context: Context, appWidgetManager: AppWidgetManager, appWidgetIds: IntArray) {
    CardWidgets.updateChrono(context)
  }
}
