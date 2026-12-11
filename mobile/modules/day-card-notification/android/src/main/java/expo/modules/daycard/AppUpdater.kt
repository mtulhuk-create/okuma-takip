package expo.modules.daycard

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.FileProvider
import java.io.File
import java.net.HttpURLConnection
import java.net.URL

/**
 * Uygulama içi güncelleme (Play Store'suz): yeni sürümün APK'sı indirilir ve Android'in kurulum ekranı açılır.
 * Kurulumu kullanıcı onaylar (Android sessiz kuruluma izin vermez). İlk seferde "bilinmeyen uygulamaları yükle"
 * izni istenir. İmza aynı olduğundan yeni sürüm eskisinin üzerine kurulur, veriler korunur.
 */
object AppUpdater {
  private fun dir(context: Context) = File(context.cacheDir, "updates").apply { mkdirs() }

  /** Kurulum izni var mı (Android 8+ uygulama başına) */
  fun canInstall(context: Context) = Build.VERSION.SDK_INT < Build.VERSION_CODES.O || context.packageManager.canRequestPackageInstalls()

  /** İzin ekranını açar (kullanıcı izni verip geri döner) */
  fun openInstallPermission(context: Context) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val i = Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${context.packageName}")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    context.startActivity(i)
  }

  /** APK'yı indirir (ilerleme: alınan/toplam bayt); aynı sürüm daha önce indirildiyse yeniden indirmez */
  fun download(context: Context, url: String, version: String, progress: (Long, Long) -> Unit): File {
    val target = File(dir(context), "okuma-takip-$version.apk")
    if (target.exists() && target.length() > 0) return target
    // Eski indirmeler silinir
    dir(context).listFiles()?.forEach { it.delete() }
    val tmp = File(dir(context), "indiriliyor.tmp")
    var conn = URL(url).openConnection() as HttpURLConnection
    var hops = 0
    // GitHub indirmeleri başka bir adrese yönlendirir
    while (true) {
      conn.instanceFollowRedirects = true
      conn.connectTimeout = 15_000
      conn.readTimeout = 30_000
      val code = conn.responseCode
      if (code in 300..399 && hops < 5) {
        val loc = conn.getHeaderField("Location") ?: break
        conn.disconnect()
        conn = URL(URL(url), loc).openConnection() as HttpURLConnection
        hops++
        continue
      }
      if (code !in 200..299) throw IllegalStateException("İndirilemedi ($code)")
      break
    }
    val total = conn.contentLengthLong
    try {
      conn.inputStream.use { input ->
        tmp.outputStream().use { out ->
          val buf = ByteArray(64 * 1024)
          var got = 0L
          var last = 0L
          while (true) {
            val n = input.read(buf)
            if (n < 0) break
            out.write(buf, 0, n)
            got += n
            if (got - last > 256 * 1024) {
              last = got
              progress(got, total)
            }
          }
          progress(got, total)
        }
      }
    } finally {
      conn.disconnect()
    }
    if (!tmp.renameTo(target)) throw IllegalStateException("Dosya kaydedilemedi")
    return target
  }

  /** Android'in kurulum ekranını açar */
  fun install(context: Context, apk: File) {
    val uri = FileProvider.getUriForFile(context, "${context.packageName}.okuma.updates", apk)
    val i = Intent(Intent.ACTION_VIEW)
      .setDataAndType(uri, "application/vnd.android.package-archive")
      .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
    context.startActivity(i)
  }
}
