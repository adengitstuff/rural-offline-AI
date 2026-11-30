package expo.modules.sathisms

import android.Manifest
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.os.Build
import android.provider.Telephony
import android.telephony.SmsManager
import android.util.Base64
import android.util.Log
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * Real SMS for the Aiyo sender: send through the phone's own SMS radio and
 * hear incoming texts while the app is open (they also stay in the normal
 * Messages inbox — the user never has to leave Aiyo to read them).
 */
class SathiSmsModule : Module() {
  private var receiver: BroadcastReceiver? = null

  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  override fun definition() = ModuleDefinition {
    Name("SathiSms")

    Events("onSms")

    /** Sends one text (split into parts by the radio if needed). Resolves with the part count. */
    AsyncFunction("send") { to: String, body: String ->
      if (context.checkSelfPermission(Manifest.permission.SEND_SMS) != PackageManager.PERMISSION_GRANTED) {
        throw Exceptions.MissingPermissions(Manifest.permission.SEND_SMS)
      }
      // The laptop "tower" in the emulator demo reads this exact line from logcat:
      // OUT <tab> destination <tab> base64(body)
      Log.i(TAG, "OUT\t$to\t" + Base64.encodeToString(body.toByteArray(Charsets.UTF_8), Base64.NO_WRAP))
      val sms = smsManager()
      val parts = sms.divideMessage(body)
      if (parts.size > 1) {
        sms.sendMultipartTextMessage(to, null, parts, null, null)
      } else {
        sms.sendTextMessage(to, null, body, null, null)
      }
      parts.size
    }

    AsyncFunction("hasPermissions") {
      listOf(Manifest.permission.SEND_SMS, Manifest.permission.RECEIVE_SMS).all {
        context.checkSelfPermission(it) == PackageManager.PERMISSION_GRANTED
      }
    }

    OnStartObserving("onSms") { startListening() }
    OnStopObserving("onSms") { stopListening() }
    OnDestroy { stopListening() }
  }

  private fun smsManager(): SmsManager =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      context.getSystemService(SmsManager::class.java)
    } else {
      @Suppress("DEPRECATION")
      SmsManager.getDefault()
    }

  private fun startListening() {
    if (receiver != null) return
    val r = object : BroadcastReceiver() {
      override fun onReceive(c: Context, intent: Intent) {
        val messages = Telephony.Sms.Intents.getMessagesFromIntent(intent) ?: return
        // The parts of one long text arrive together; join them per sender.
        messages.groupBy { it.originatingAddress ?: "" }.forEach { (from, parts) ->
          sendEvent(
            "onSms",
            mapOf(
              "from" to from,
              "body" to parts.joinToString("") { it.messageBody ?: "" },
              "timestamp" to (parts.firstOrNull()?.timestampMillis ?: System.currentTimeMillis()).toDouble(),
            ),
          )
        }
      }
    }
    val filter = IntentFilter(Telephony.Sms.Intents.SMS_RECEIVED_ACTION)
    // Only the system (holder of BROADCAST_SMS) may deliver to this receiver.
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      context.registerReceiver(r, filter, Manifest.permission.BROADCAST_SMS, null, Context.RECEIVER_EXPORTED)
    } else {
      context.registerReceiver(r, filter, Manifest.permission.BROADCAST_SMS, null)
    }
    receiver = r
  }

  private fun stopListening() {
    receiver?.let { runCatching { context.unregisterReceiver(it) } }
    receiver = null
  }

  companion object {
    const val TAG = "SathiSms"
  }
}
