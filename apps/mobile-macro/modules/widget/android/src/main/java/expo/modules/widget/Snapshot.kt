package expo.modules.widget

import android.content.Context
import android.util.AtomicFile
import org.json.JSONObject
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/** A day's texts, as src/widget/figures.ts makes them. */
internal class Day(json: JSONObject) {
  val number: String = json.getString("number")
  val words: String = json.getString("words")
  val detail: String? = if (json.isNull("detail")) null else json.getString("detail")
  val percent: Int? = if (json.isNull("percent")) null else json.getInt("percent")
  val macros: List<Pair<String, String>> =
    json.getJSONArray("macros").let { all ->
      List(all.length()) { all.getJSONArray(it).run { getString(0) to getString(1) } }
    }
  val spoken: String = json.getString("spoken")
}

/** What the app last said to show. Outside Android's backups, so another phone never starts with it. */
internal object Snapshot {
  private fun file(context: Context) = AtomicFile(File(context.noBackupFilesDir, "widget.json"))

  fun save(context: Context, json: String?) {
    val file = file(context)
    if (json == null) return file.delete()
    val out = file.startWrite()
    try {
      out.write(json.toByteArray())
      file.finishWrite(out)
    } catch (e: Exception) {
      file.failWrite(out)
      throw e
    }
  }

  /** The day it is by the phone's clock; null when the app hasn't said anything about it. */
  fun today(context: Context): Day? =
    try {
      val date = SimpleDateFormat("yyyy-MM-dd", Locale.US).format(Date())
      val days = JSONObject(String(file(context).readFully())).getJSONObject("days")
      days.optJSONObject(date)?.let(::Day)
    } catch (e: Exception) {
      null // no file, or one from another version of the app
    }
}
