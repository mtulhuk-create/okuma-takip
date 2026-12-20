package expo.modules.daycard

import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.SystemClock
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.RectF
import android.view.View
import android.widget.RemoteViews
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import org.json.JSONArray
import org.json.JSONObject

/**
 * Kilit ekranında duran gün kartı: uygulamadaki gün kartının özü (başlık, kalan süre, ilerleme,
 * kefaret satırı ve renkli butonlar + sayfa/ceza çentikleri). Veriler JS'ten JSON olarak gelir.
 */
object DayCardRenderer {
  private const val PREFS = "okuma_day_card"
  private const val CHANNEL = "today"

  fun notificationId(id: String) = 7000 + (id.hashCode() and 0x7fffffff) % 100000

  /** Miktar: sayfa hesabında "50 sf", saat hesabında "1 sa 15 dk" (short: çentiğe sığsın diye "1sa15") */
  fun amount(n: Int, unit: String, short: Boolean = false): String {
    if (unit == "BAB") return "$n bab"
    if (unit != "MINUTES") return "$n sf"
    val h = n / 60
    val m = n % 60
    return when {
      h == 0 -> "$m dk"
      m == 0 -> "$h sa"
      short -> "${h}sa$m"
      else -> "$h sa $m dk"
    }
  }

  fun save(context: Context, p: JSONObject) {
    context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(p.getString("id"), p.toString()).apply()
  }

  fun load(context: Context, id: String): JSONObject? =
    context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(id, null)?.let { runCatching { JSONObject(it) }.getOrNull() }

  fun ids(context: Context): Set<String> = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).all.keys

  private fun cfg(context: Context) = context.getSharedPreferences("okuma_day_card_cfg", Context.MODE_PRIVATE)

  /** Sabit bildirim açık mı (kapalıyken kart verisi yine tutulur: widget kullanır) */
  fun notifyOn(context: Context) = cfg(context).getBoolean("notify", true)

  fun setNotify(context: Context, on: Boolean) {
    cfg(context).edit().putBoolean("notify", on).apply()
    if (!on) {
      val nm = NotificationManagerCompat.from(context)
      for (id in ids(context)) nm.cancel(notificationId(id))
    }
  }

  /** Widget: süresi geçmemiş ilk grubun kartı */
  fun widgetCard(context: Context): JSONObject? {
    val now = System.currentTimeMillis()
    return ids(context).sorted().mapNotNull { load(context, it) }.firstOrNull { it.optLong("deadline") > now }
  }

  fun widgetView(context: Context, p: JSONObject): RemoteViews {
    val id = p.getString("id")
    return RemoteViews(context.packageName, R.layout.okuma_day_card_big).also {
      fill(context, it, p, statuses[id], p.optLong("deadline") - System.currentTimeMillis(), big = true, widget = true)
      // Grup adı widget'ın başlığında: çubuk satırın tamamını kaplar
      it.setViewVisibility(R.id.title, View.GONE)
    }
  }

  fun statusOf(id: String): String? = statuses[id]

  fun forget(context: Context, id: String) {
    context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().remove(id).apply()
  }

  /** status: butona basıldıktan sonra kısa durum metni ("Gönderiliyor…", "Kaydedildi ✓" ...) */
  fun render(context: Context, p: JSONObject, status: String? = null, silent: Boolean = false) {
    val id = p.getString("id")
    val deadline = p.optLong("deadline")
    val left = deadline - System.currentTimeMillis()
    val nm = NotificationManagerCompat.from(context)
    if (left <= 0) {
      nm.cancel(notificationId(id))
      forget(context, id)
      StickyGroup.refresh(context)
      CardWidgets.updateDay(context)
      return
    }
    save(context, p)
    if (status != null) statuses[id] = status else statuses.remove(id)
    CardWidgets.updateDay(context)
    if (!notifyOn(context) || StickyGroup.isCombined(context)) {
      nm.cancel(notificationId(id))
      StickyGroup.refresh(context)
      return
    }
    val small = RemoteViews(context.packageName, R.layout.okuma_day_card_small)
    val big = RemoteViews(context.packageName, R.layout.okuma_day_card_big)
    fill(context, small, p, status, left, big = false)
    fill(context, big, p, status, left, big = true)

    val icon = context.resources.getIdentifier("notification_icon", "drawable", context.packageName).takeIf { it != 0 } ?: android.R.drawable.ic_dialog_info
    val open = context.packageManager.getLaunchIntentForPackage(context.packageName)?.apply {
      action = Intent.ACTION_VIEW
      data = Uri.parse("okumatakip://group/$id")
      flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
    }
    val builder = NotificationCompat.Builder(context, CHANNEL)
      .setSmallIcon(icon)
      .setContentTitle(p.optString("title"))
      .setContentText(p.optString("subtitle"))
      .setCustomContentView(small)
      .setCustomBigContentView(big)
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .setSilent(silent)
      // Geri sayım ve durum sistem başlığında: uygulama adı · "2/5 okudu" · kalan süre
      .setSubText(status ?: segments(p).let { "${it.getValue("kef") + it.getValue("read") + it.getValue("min")}/${it.values.sum()} okudu" })
      .setUsesChronometer(true)
      .setChronometerCountDown(true)
      .setWhen(deadline)
      .setShowWhen(true)
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
      .setCategory(NotificationCompat.CATEGORY_REMINDER)
      .setTimeoutAfter(left)
      .setColor(0xFF9B2C2C.toInt())
      // Sistem çerçevesi her sürümde: arka plan bildirim panelinin temasından gelir (Samsung temaları dahil)
      .setStyle(NotificationCompat.DecoratedCustomViewStyle())
    if (open != null) builder.setContentIntent(PendingIntent.getActivity(context, notificationId(id), open, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT))
    try {
      nm.notify(notificationId(id), builder.build())
    } catch (_: SecurityException) {
      // Bildirim izni yok
    }
    StickyGroup.refresh(context)
  }

  // Butona basınca kısa durum metni (tek bildirimde başlıkta)
  private val statuses = HashMap<String, String>()

  /** Tek bildirimdeki sayfaları: süresi geçmemiş her grubun kartı */
  fun pages(context: Context): List<StickyGroup.Page> {
    if (!notifyOn(context)) return emptyList()
    val now = System.currentTimeMillis()
    return ids(context).sorted().mapNotNull { id ->
      val p = load(context, id) ?: return@mapNotNull null
      val deadline = p.optLong("deadline")
      if (deadline <= now) {
        forget(context, id)
        return@mapNotNull null
      }
      val s = segments(p)
      val title = listOf(p.optString("title"), statuses[id] ?: "${s.getValue("kef") + s.getValue("read") + s.getValue("min")}/${s.values.sum()} okudu").filter { it.isNotEmpty() }.joinToString(" · ")
      StickyGroup.Page("day:$id", "Bugünün kartı", title, 0xFF9B2C2C.toInt(), deadline) {
        RemoteViews(context.packageName, R.layout.okuma_day_card_small).also { fill(context, it, p, statuses[id], deadline - System.currentTimeMillis(), big = false) }
      }
    }
  }

  private fun fill(context: Context, v: RemoteViews, p: JSONObject, status: String?, left: Long, big: Boolean, widget: Boolean = false) {
    if (widget) CardWidgets.tint(context, v, listOf(R.id.title), listOf(R.id.count, R.id.subtitle))
    val id = p.getString("id")
    v.setTextViewText(R.id.title, p.optString("title"))
    val subtitle = p.optString("subtitle")
    v.setTextViewText(R.id.subtitle, subtitle)
    // Gün çubuğu uygulamadaki gibi bölümlü: kefaret, okudu, alt sınır, okumadı (katmanlar üst üste, birikimli)
    val s = segments(p)
    val total = maxOf(s.values.sum(), 1)
    val kef = s.getValue("kef")
    val read = s.getValue("read")
    val atMin = s.getValue("min")
    val none = s.getValue("none")
    v.setTextViewText(R.id.count, "${kef + read + atMin}/${s.values.sum()}")
    // Haftalık grupta çubuk kişi başına 7 parça (gün gün); widget'ın kendi düzeni var, orada eski çubuk kalır
    val week = if (widget) emptyList() else p.optString("bar").split(",").filter { it.isNotEmpty() }
    val bars = listOf(R.id.bar_none, R.id.bar_min, R.id.bar_read, R.id.bar_kef)
    if (week.isNotEmpty()) {
      bars.forEach { v.setViewVisibility(it, View.GONE) }
      v.setViewVisibility(R.id.bar_week, View.VISIBLE)
      v.setImageViewBitmap(R.id.bar_week, weekBitmap(context, week, big))
    } else {
      if (!widget) v.setViewVisibility(R.id.bar_week, View.GONE)
      bars.forEach { v.setViewVisibility(it, View.VISIBLE) }
      // Yalnızca resmi RemoteViews API'si (desteklenmeyen çağrı bildirimi bozar)
      v.setProgressBar(R.id.bar_none, total, kef + read + atMin + none, false)
      v.setProgressBar(R.id.bar_min, total, kef + read + atMin, false)
      v.setProgressBar(R.id.bar_read, total, kef + read, false)
      v.setProgressBar(R.id.bar_kef, total, kef, false)
    }
    val line = p.optString("kefaretLine").takeIf { it.isNotEmpty() && it != "null" }
    v.setViewVisibility(R.id.kefaret_line, if (line != null) View.VISIBLE else View.GONE)
    if (line != null) v.setTextViewText(R.id.kefaret_line, line)

    // Eserler ve küçük butonları (kapalı kartta yalnızca ilk eser)
    v.removeAllViews(R.id.books)
    val all = p.optJSONArray("books") ?: return
    // Kapalı kartta birden çok eser varsa tek satır "tüm eserler": toplam hedef / alt sınır / kefaret,
    // butonlar tüm eserleri birlikte işaretler
    val books = if (!big && all.length() > 1) JSONArray().put(combined(all)) else all
    val plan = p.optBoolean("plan")
    val kefaretOn = p.optBoolean("kefaretOn")
    // Ceza tek satırda butona yazılır (günün cezası toplam okumaya göre; açık kartta eser satırlarında yazılmaz)
    val fines = if (books.length() == 1) mapOf("min" to p.optInt("fineMin"), "none" to p.optInt("fineNone")) else emptyMap()
    val count = if (big) books.length() else minOf(1, books.length())
    for (i in 0 until count) {
      val b = books.getJSONObject(i)
      // Kapalı kartta yalnızca butonlar; açık kartta tek eser geniş, birden çok eser sığsın diye satır satır
      val layout = if (!big) R.layout.okuma_book_chips else if (books.length() == 1) R.layout.okuma_book_row else R.layout.okuma_book_row_small
      val row = RemoteViews(context.packageName, layout)
      val wide = big && books.length() == 1
      val bookId = b.getString("id")
      val target = b.optInt("target")
      val min = b.optInt("min")
      val kefPages = if (b.has("kefPages")) b.optInt("kefPages") else target
      val pages = if (b.isNull("pages")) null else b.optInt("pages")
      // Bab eseri (Cevşen): miktarlar bab yazılır
      val unit = if (b.optBoolean("bab")) "BAB" else p.optString("unit", "PAGES")
      row.setTextViewText(R.id.book_title, b.optString("title"))
      if (widget) CardWidgets.tint(context, row, listOf(R.id.book_title), if (wide) listOf(R.id.book_info) else emptyList())
      if (wide) {
        val info = buildString {
          append("Hedef ${amount(target, unit)} · alt sınır ${amount(min, unit)}")
          if (pages != null) append(" · okunan ${amount(pages, unit)}")
        }
        row.setTextViewText(R.id.book_info, info)
      }
      val state = stateOf(kefaretOn, pages, target, min)
      for (btn in BUTTONS) {
        if (btn.key == "kefaret" && !plan) {
          row.setViewVisibility(btn.cell, View.GONE)
          continue
        }
        // Seçili buton dolu ve kenarlı; basılıyken koyulaşır (seçici arka plan)
        val on = state == btn.key || (btn.key == "read" && state == "kefaret")
        row.setInt(btn.button, "setBackgroundResource", if (on) btn.chipOn else btn.chip)
        if (wide) {
          row.setImageViewResource(btn.icon, if (on) btn.iconOn else btn.iconOff)
          // 4 buton varken ikon gizlenir, yazı sığsın
          row.setViewVisibility(btn.icon, if (plan) View.GONE else View.VISIBLE)
          row.setTextColor(btn.label, if (on) Color.WHITE else ContextCompat.getColor(context, btn.color))
        } else {
          row.setImageViewResource(btn.button, if (on) btn.iconOn else btn.iconOff)
        }
        // Uygulamadaki gün kartı gibi: sağ üst köşeden çıkan çentik sayfa, sağ alttan çıkan çentik ceza
        val corner = when (btn.key) {
          "kefaret" -> amount(kefPages, unit, short = true)
          "read" -> amount(target, unit, short = true)
          "min" -> amount(min, unit, short = true)
          else -> null
        }
        if (btn.notch != 0) {
          row.setViewVisibility(btn.notch, if (corner != null) View.VISIBLE else View.GONE)
          if (corner != null) row.setTextViewText(btn.notch, corner)
        }
        if (btn.fine != 0) {
          val fine = fines[btn.key] ?: 0
          row.setViewVisibility(btn.fine, if (fine > 0) View.VISIBLE else View.GONE)
          if (fine > 0) row.setTextViewText(btn.fine, "-$fine TL")
        }
        val intent = Intent(context, DayCardReceiver::class.java).apply {
          action = DayCardReceiver.ACTION
          putExtra("id", id)
          when {
            btn.key == "kefaret" -> putExtra("choice", "kefaret")
            // Eser kimliği bilinmiyor (uygulama henüz açılmadı): seçim tüm eserler için gönderilir
            bookId.isEmpty() -> putExtra("choice", if (btn.key == "read") "all" else btn.key)
            else -> {
              putExtra("choice", "all")
              putExtra("bookId", bookId)
              putExtra("bookChoice", btn.key)
            }
          }
          data = Uri.parse("okumatakip://daycard/$id/$bookId/${btn.key}")
        }
        val code = (id + bookId + btn.key).hashCode()
        row.setOnClickPendingIntent(btn.button, PendingIntent.getBroadcast(context, code, intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT))
      }
      v.addView(R.id.books, row)
    }
  }

  /** Tüm eserlerin toplamı (kimliksiz: butonlar "all" / "min" / "none" olarak tüm eserlere gönderilir) */
  fun combined(books: JSONArray): JSONObject {
    var target = 0
    var min = 0
    var kef = 0
    var pages = 0
    var known = true
    var anyKef = false
    for (i in 0 until books.length()) {
      val b = books.getJSONObject(i)
      // Bab eseri toplamda sayfaya çevrilir (5 bab = 1 sayfa)
      val pg = { n: Int -> if (b.optBoolean("bab")) Math.round(n / 5f) else n }
      val t = pg(b.optInt("target"))
      target += t
      min += pg(b.optInt("min"))
      if (b.has("kefPages")) anyKef = true
      kef += if (b.has("kefPages")) pg(b.optInt("kefPages")) else t
      if (b.isNull("pages") || !b.has("pages")) known = false else pages += pg(b.optInt("pages"))
    }
    return JSONObject().apply {
      put("id", "")
      put("title", "Tüm eserler · ${books.length()} eser")
      put("target", target)
      put("min", min)
      if (anyKef) put("kefPages", kef)
      put("pages", if (known) pages else JSONObject.NULL)
    }
  }

  /** Haftalık çubuk resmi: kişi blokları arasında boşluk, her blokta 7 gün (G yeşil, O turuncu, R kırmızı, E boş) */
  private fun weekBitmap(context: Context, week: List<String>, big: Boolean): Bitmap {
    val d = context.resources.displayMetrics.density
    val w = (if (big) 240 else 200) * d
    val h = (if (big) 7 else 6) * d
    val bmp = Bitmap.createBitmap(w.toInt().coerceAtLeast(1), h.toInt().coerceAtLeast(1), Bitmap.Config.ARGB_8888)
    val c = Canvas(bmp)
    val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    val color = mapOf(
      'G' to ContextCompat.getColor(context, R.color.okuma_read),
      'O' to ContextCompat.getColor(context, R.color.okuma_min),
      'R' to ContextCompat.getColor(context, R.color.okuma_none),
    )
    val track = ContextCompat.getColor(context, R.color.okuma_track)
    val gap = 3 * d
    val cellGap = 1 * d
    val blockW = (w - gap * (week.size - 1)) / week.size
    week.forEachIndexed { i, cells ->
      val x0 = i * (blockW + gap)
      val cellW = (blockW - cellGap * (cells.length - 1).coerceAtLeast(0)) / cells.length.coerceAtLeast(1)
      // Blok yuvarlak köşeli zemin, günler üstüne
      c.save()
      val clip = android.graphics.Path().apply { addRoundRect(RectF(x0, 0f, x0 + blockW, h), h / 2, h / 2, android.graphics.Path.Direction.CW) }
      c.clipPath(clip)
      cells.forEachIndexed { j, ch ->
        paint.color = color[ch] ?: track
        val x = x0 + j * (cellW + cellGap)
        c.drawRect(x, 0f, x + cellW, h, paint)
      }
      c.restore()
    }
    return bmp
  }

  /** Grubun günlük durumu; eski kartlarda (seg yok) okuyan sayısından çıkarılır */
  fun segments(p: JSONObject): MutableMap<String, Int> {
    val seg = p.optJSONObject("seg")
    if (seg != null) return linkedMapOf("kef" to seg.optInt("kef"), "read" to seg.optInt("read"), "min" to seg.optInt("min"), "none" to seg.optInt("none"), "pending" to seg.optInt("pending"))
    val kef = p.optInt("kefCount")
    val read = maxOf(0, p.optInt("done") - kef)
    return linkedMapOf("kef" to kef, "read" to read, "min" to 0, "none" to 0, "pending" to maxOf(0, p.optInt("total") - kef - read))
  }

  fun stateOf(kefaretOn: Boolean, pages: Int?, target: Int, min: Int): String? = when {
    kefaretOn -> "kefaret"
    pages == null -> null
    pages >= target -> "read"
    pages == 0 -> "none"
    pages >= min -> "min"
    else -> null
  }

  /**
   * Kaynaklar doğrudan R ile anılır: yayın derlemesinde kaynak küçültme yalnızca adla aranan
   * (getIdentifier) çizimleri siler; seçili butonun kaybolması bundandı.
   */
  private class Btn(val key: String, val cell: Int, val button: Int, val icon: Int, val label: Int, val notch: Int, val fine: Int, val chip: Int, val chipOn: Int, val iconOff: Int, val iconOn: Int, val color: Int)
  private val BUTTONS = listOf(
    Btn("kefaret", R.id.c_kefaret, R.id.b_kefaret, R.id.i_kefaret, R.id.l_kefaret, R.id.n_kefaret, 0, R.drawable.okuma_chip_kefaret, R.drawable.okuma_chip_kefaret_on, R.drawable.okuma_ic_kefaret, R.drawable.okuma_ic_kefaret_on, R.color.okuma_kefaret),
    Btn("read", R.id.c_read, R.id.b_read, R.id.i_read, R.id.l_read, R.id.n_read, 0, R.drawable.okuma_chip_read, R.drawable.okuma_chip_read_on, R.drawable.okuma_ic_read, R.drawable.okuma_ic_read_on, R.color.okuma_read),
    Btn("min", R.id.c_min, R.id.b_min, R.id.i_min, R.id.l_min, R.id.n_min, R.id.f_min, R.drawable.okuma_chip_min, R.drawable.okuma_chip_min_on, R.drawable.okuma_ic_min, R.drawable.okuma_ic_min_on, R.color.okuma_min),
    Btn("none", R.id.c_none, R.id.b_none, R.id.i_none, R.id.l_none, 0, R.id.f_none, R.drawable.okuma_chip_none, R.drawable.okuma_chip_none_on, R.drawable.okuma_ic_none, R.drawable.okuma_ic_none_on, R.color.okuma_none),
  )
}
