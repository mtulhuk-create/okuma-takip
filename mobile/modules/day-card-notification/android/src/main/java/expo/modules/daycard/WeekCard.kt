package expo.modules.daycard

import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Typeface
import android.net.Uri
import android.text.SpannableString
import android.text.style.StyleSpan
import android.view.View
import android.widget.RemoteViews
import androidx.core.content.ContextCompat
import org.json.JSONArray
import org.json.JSONObject

/**
 * Haftalık grubun son gün (hesap günü) kartı: sabit bildirim ve widget parçaları. Hafta içi günlerde kart sıradan
 * gün kartıdır. "week" yalnızca haftaya özgü olanı taşır: hafta aralığı, gün adları, kişilerin 7 günlük çubuğu ve
 * bugünkü seçim; hedefler, okunanlar ve cezalar kartın kendisindedir.
 */
object WeekCard {
  private const val READ = 0xFF10B981.toInt()
  private const val MIN = 0xFFF59E0B.toInt()
  private const val NONE = 0xFFF43F5E.toInt()
  private const val TRACK = 0x40808080
  private val DAYS = intArrayOf(R.id.wd_0, R.id.wd_1, R.id.wd_2, R.id.wd_3, R.id.wd_4, R.id.wd_5, R.id.wd_6)

  /** "ends" taşıyan kartlar 3.3.0'dan kalmadır (her gün gösterilen eski haftalık kart): çizilmez */
  fun of(p: JSONObject): JSONObject? = p.optJSONObject("week")?.takeIf { !it.has("ends") }

  private fun unit(p: JSONObject) = p.optString("unit", "PAGES")

  private fun books(p: JSONObject): List<JSONObject> = p.optJSONArray("books").let { a -> (0 until (a?.length() ?: 0)).mapNotNull { a!!.optJSONObject(it) }.filter { it.optString("id") != "*" } }

  /** Tüm eserlerin haftalık toplamı (tek eserde kendisi) */
  private fun total(p: JSONObject): JSONObject = books(p).let { if (it.size == 1) it[0] else DayCardRenderer.combined(JSONArray(it)) }

  private fun totalUnit(p: JSONObject) = books(p).let { if (it.size == 1 && it[0].optBoolean("bab")) "BAB" else unit(p) }

  /** Haftada okunan toplam (bab sayfaya çevrilir) */
  private fun pages(p: JSONObject): Int = books(p).let { l -> if (l.size == 1) l[0].optInt("pages") else l.sumOf { b -> b.optInt("pages").let { n -> if (b.optBoolean("bab")) Math.round(n / 5f) else n } } }

  /** "Bu hafta 120/210 sf · son bildirim 17:00" */
  fun summary(p: JSONObject): String {
    val last = p.optString("subtitle").substringAfter(" · ", "").trim()
    return listOf("Bu hafta ${progress(pages(p), total(p).optInt("target"), totalUnit(p))}", last.ifEmpty { "hesap bugün" }).joinToString(" · ")
  }

  /** Tek bildirimin açık hâlinde kartın üstündeki etiket */
  fun label(p: JSONObject) = "Haftalık kart · ${progress(pages(p), total(p).optInt("target"), totalUnit(p))} · hesap bugün"

  /** Eserlerin haftalık ilerlemesi tek satırda: "Sözler 80/140 sf · Tarih 40/70 sf" */
  fun bookLine(p: JSONObject) = books(p).joinToString(" · ") { b -> "${b.optString("title").substringBefore(" (")} ${progress(b.optInt("pages"), b.optInt("target"), if (b.optBoolean("bab")) "BAB" else unit(p))}" }

  private fun progress(n: Int, of: Int, unit: String) = if (unit == "MINUTES") "${DayCardRenderer.amount(n, unit)} / ${DayCardRenderer.amount(of, unit)}" else "$n/${DayCardRenderer.amount(of, unit)}"

  /** 7 gün bölümü; her bölümde kişilerin o günkü parçası sabit sırayla (uygulamadaki çubuğun aynısı) */
  private fun barBitmap(w: JSONObject): Bitmap {
    val bars = w.optJSONArray("bars") ?: JSONArray()
    val n = maxOf(1, bars.length())
    val width = 700
    val height = 20
    val gap = 6f
    val bmp = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
    val c = Canvas(bmp)
    val paint = Paint()
    val day = (width - gap * 6) / 7f
    for (d in 0 until 7) {
      val x = d * (day + gap)
      paint.color = TRACK
      c.drawRect(x, 0f, x + day, height.toFloat(), paint)
      val part = day / n
      for (i in 0 until bars.length()) {
        paint.color = when (bars.optString(i).getOrNull(d)) {
          'g' -> READ
          'o' -> MIN
          'r' -> NONE
          else -> continue
        }
        // Kişiler arasında ince boşluk (çok kişide kalkar)
        val line = if (i > 0 && part > 6f) 1.5f else 0f
        c.drawRect(x + i * part + line, 0f, x + (i + 1) * part, height.toFloat(), paint)
      }
    }
    return bmp
  }

  /** Eserin haftalık ilerlemesi: yeşil hedef, turuncu alt sınır, kırmızı alt sınırın altı */
  private fun progressBitmap(pages: Int, target: Int, min: Int): Bitmap {
    val bmp = Bitmap.createBitmap(200, 12, Bitmap.Config.ARGB_8888)
    val c = Canvas(bmp)
    val paint = Paint()
    paint.color = TRACK
    c.drawRect(0f, 0f, 200f, 12f, paint)
    paint.color = if (pages >= target) READ else if (pages >= min) MIN else NONE
    if (target > 0) c.drawRect(0f, 0f, 200f * minOf(1f, pages / target.toFloat()), 12f, paint)
    return bmp
  }

  /** Çubuk ve (varsa) gün adları: son gün (bugün) kalın ve vurgulu */
  fun fillBar(context: Context, v: RemoteViews, w: JSONObject, days: Boolean) {
    v.setImageViewBitmap(R.id.week_bar, barBitmap(w))
    v.setViewVisibility(R.id.week_bar, View.VISIBLE)
    if (!days) return
    v.setViewVisibility(R.id.week_days, View.VISIBLE)
    val labels = w.optJSONArray("labels") ?: return
    for ((i, id) in DAYS.withIndex()) {
      val t = labels.optString(i)
      if (i == 6) {
        v.setTextViewText(id, SpannableString(t).apply { setSpan(StyleSpan(Typeface.BOLD), 0, t.length, 0) })
        v.setTextColor(id, ContextCompat.getColor(context, R.color.okuma_primary))
      } else v.setTextViewText(id, t)
    }
  }

  class Button(val key: String, val choice: String, val amount: String?, val fine: Int, val on: Boolean)

  /** Uygulamadaki haftalık kartın butonları: (Kefaret) Okudum, Alt sınır, Okumadım; seçili olan bugünkü seçimdir */
  fun buttons(p: JSONObject, w: JSONObject): List<Button> {
    val t = total(p)
    val u = totalUnit(p)
    val kef = p.optBoolean("kefaretOn")
    val sel = if (kef || w.isNull("today")) null else w.optString("today")
    val f = { n: Int -> DayCardRenderer.amount(n, u, short = true) }
    return listOfNotNull(
      if (p.optBoolean("plan")) Button("kefaret", "kefaret", f(if (t.has("kefPages")) t.optInt("kefPages") else t.optInt("target")), 0, kef) else null,
      Button("read", "all", f(t.optInt("target")), 0, sel == "all"),
      Button("min", "min", f(t.optInt("min")), p.optInt("fineMin"), sel == "min"),
      Button("none", "none", null, p.optInt("fineNone"), sel == "none"),
    )
  }

  /**
   * Basılan buton sunucu yanıtı beklenmeden karta işlenir (kural sunucudakiyle aynı): Okudum / Alt sınır eksik
   * kalanı tamamlar, Okumadım okunanlara dokunmaz, aynı seçime tekrar basmak bugünkü seçimi kaldırır.
   */
  fun press(p: JSONObject, w: JSONObject, choice: String) {
    if (choice == "kefaret") {
      val on = !p.optBoolean("kefaretOn")
      p.put("kefaretOn", on)
      if (on) for (b in books(p)) b.put("pages", if (b.has("kefPages")) b.optInt("kefPages") else b.optInt("target"))
      return
    }
    val undo = !p.optBoolean("kefaretOn") && !w.isNull("today") && w.optString("today") == choice
    p.put("kefaretOn", false)
    w.put("today", if (undo) JSONObject.NULL else choice)
    if (!undo && choice != "none") for (b in books(p)) b.put("pages", maxOf(b.optInt("pages"), b.optInt(if (choice == "all") "target" else "min")))
    val bars = w.optJSONArray("bars") ?: return
    val me = w.optInt("me", -1)
    val mine = if (me >= 0) bars.optString(me) else ""
    if (mine.length == 7) bars.put(me, if (!undo && choice == "all") "ggggggg" else mine.dropLast(1) + (if (undo) '.' else if (choice == "min") 'o' else 'r'))
  }

  /** Sunucudan gelen güncel çubuk ve bugünkü seçim ("" = seçim yok) */
  fun merge(p: JSONObject, bars: JSONArray?, today: String?) {
    val w = of(p) ?: return
    if (bars != null) w.put("bars", bars)
    if (today != null) w.put("today", today.ifEmpty { null } ?: JSONObject.NULL)
  }

  fun click(context: Context, id: String, choice: String): PendingIntent {
    val i = Intent(context, DayCardReceiver::class.java).apply {
      action = DayCardReceiver.ACTION
      putExtra("id", id)
      putExtra("choice", choice)
      data = Uri.parse("okumatakip://weekcard/$id/$choice")
    }
    return PendingIntent.getBroadcast(context, ("week$id$choice").hashCode(), i, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
  }

  /** Kapalı hâl: solda ad ve çubuk, sağda butonlar */
  fun small(context: Context, p: JSONObject, w: JSONObject): RemoteViews {
    val v = RemoteViews(context.packageName, R.layout.okuma_day_card_small)
    v.setTextViewText(R.id.title, p.optString("title"))
    v.setViewVisibility(R.id.bar_box, View.GONE)
    fillBar(context, v, w, days = false)
    v.setTextViewText(R.id.count, count(p))
    v.removeAllViews(R.id.books)
    v.addView(R.id.books, buttonRow(context, p, w, wide = false))
    return v
  }

  fun big(context: Context, p: JSONObject, w: JSONObject): RemoteViews {
    val v = RemoteViews(context.packageName, R.layout.okuma_week_card_big)
    v.setTextViewText(R.id.title, "${p.optString("title")} · Haftalık · ${w.optString("range")}")
    v.setTextViewText(R.id.count, count(p))
    fillBar(context, v, w, days = true)
    v.setTextViewText(R.id.subtitle, summary(p))
    val line = p.optString("kefaretLine").takeIf { it.isNotEmpty() && it != "null" }
    v.setViewVisibility(R.id.kefaret_line, if (line != null) View.VISIBLE else View.GONE)
    if (line != null) v.setTextViewText(R.id.kefaret_line, line)
    v.removeAllViews(R.id.week_books)
    // Açık bildirimin yüksekliği sınırlı: en çok 4 eser, kalanlar toplamda
    for (b in books(p).take(4)) {
      val u = if (b.optBoolean("bab")) "BAB" else unit(p)
      val row = RemoteViews(context.packageName, R.layout.okuma_week_book)
      row.setTextViewText(R.id.wb_title, b.optString("title"))
      row.setTextViewText(R.id.wb_daily, "alt ${DayCardRenderer.amount(b.optInt("min"), u)}")
      row.setImageViewBitmap(R.id.wb_bar, progressBitmap(b.optInt("pages"), b.optInt("target"), b.optInt("min")))
      row.setTextViewText(R.id.wb_amount, progress(b.optInt("pages"), b.optInt("target"), u))
      v.addView(R.id.week_books, row)
    }
    v.removeAllViews(R.id.books)
    v.addView(R.id.books, buttonRow(context, p, w, wide = true))
    return v
  }

  private fun count(p: JSONObject): String {
    val s = DayCardRenderer.segments(p)
    return "${s.getValue("kef") + s.getValue("read") + s.getValue("min")}/${s.values.sum()}"
  }

  private class Ids(val cell: Int, val button: Int, val icon: Int, val label: Int, val notch: Int, val fine: Int, val chip: Int, val chipOn: Int, val iconOff: Int, val iconOn: Int, val color: Int)
  private val IDS = mapOf(
    "kefaret" to Ids(R.id.c_kefaret, R.id.b_kefaret, R.id.i_kefaret, R.id.l_kefaret, R.id.n_kefaret, 0, R.drawable.okuma_chip_kefaret, R.drawable.okuma_chip_kefaret_on, R.drawable.okuma_ic_kefaret, R.drawable.okuma_ic_kefaret_on, R.color.okuma_kefaret),
    "read" to Ids(R.id.c_read, R.id.b_read, R.id.i_read, R.id.l_read, R.id.n_read, 0, R.drawable.okuma_chip_read, R.drawable.okuma_chip_read_on, R.drawable.okuma_ic_read, R.drawable.okuma_ic_read_on, R.color.okuma_read),
    "min" to Ids(R.id.c_min, R.id.b_min, R.id.i_min, R.id.l_min, R.id.n_min, R.id.f_min, R.drawable.okuma_chip_min, R.drawable.okuma_chip_min_on, R.drawable.okuma_ic_min, R.drawable.okuma_ic_min_on, R.color.okuma_min),
    "none" to Ids(R.id.c_none, R.id.b_none, R.id.i_none, R.id.l_none, 0, R.id.f_none, R.drawable.okuma_chip_none, R.drawable.okuma_chip_none_on, R.drawable.okuma_ic_none, R.drawable.okuma_ic_none_on, R.color.okuma_none),
  )

  private fun buttonRow(context: Context, p: JSONObject, w: JSONObject, wide: Boolean): RemoteViews {
    val row = RemoteViews(context.packageName, if (wide) R.layout.okuma_book_row else R.layout.okuma_book_chips)
    if (wide) {
      row.setViewVisibility(R.id.book_title, View.GONE)
      row.setViewVisibility(R.id.book_info, View.GONE)
    }
    val list = buttons(p, w)
    for ((key, ids) in IDS) {
      val b = list.firstOrNull { it.key == key }
      row.setViewVisibility(ids.cell, if (b != null) View.VISIBLE else View.GONE)
      if (b == null) continue
      row.setInt(ids.button, "setBackgroundResource", if (b.on) ids.chipOn else ids.chip)
      val icon = if (b.on) ids.iconOn else ids.iconOff
      if (wide) {
        row.setImageViewResource(ids.icon, icon)
        row.setViewVisibility(ids.icon, if (list.size > 3) View.GONE else View.VISIBLE)
        row.setTextColor(ids.label, if (b.on) Color.WHITE else ContextCompat.getColor(context, ids.color))
      } else row.setImageViewResource(ids.button, icon)
      // Uygulamadaki gibi: sağ üst çentikte miktar, sağ altta ceza
      if (ids.notch != 0) {
        row.setViewVisibility(ids.notch, if (b.amount != null) View.VISIBLE else View.GONE)
        if (b.amount != null) row.setTextViewText(ids.notch, b.amount)
      }
      if (ids.fine != 0) {
        row.setViewVisibility(ids.fine, if (b.fine > 0) View.VISIBLE else View.GONE)
        if (b.fine > 0) row.setTextViewText(ids.fine, "-${b.fine} TL")
      }
      row.setOnClickPendingIntent(ids.button, click(context, p.getString("id"), b.choice))
    }
    return row
  }
}
