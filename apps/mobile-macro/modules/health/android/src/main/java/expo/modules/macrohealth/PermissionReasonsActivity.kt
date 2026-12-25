package expo.modules.macrohealth

import android.app.Activity
import android.app.AlertDialog
import android.os.Bundle

/** Health Connect opens this for "why does this app want access?". */
class PermissionReasonsActivity : Activity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    AlertDialog.Builder(this)
      .setTitle("MacroTracker and Health Connect")
      .setMessage(
        "MacroTracker reads your weight, so weigh-ins from your scale and other apps count in your " +
          "trend. It saves the weigh-ins and food you log. What it reads goes to your own MacroTracker " +
          "server and nowhere else."
      )
      .setPositiveButton(android.R.string.ok, null)
      .setOnDismissListener { finish() }
      .show()
  }
}
