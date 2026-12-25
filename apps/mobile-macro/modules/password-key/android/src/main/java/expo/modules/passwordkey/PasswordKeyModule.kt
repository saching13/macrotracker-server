package expo.modules.passwordkey

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec

class PasswordKeyModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("PasswordKey")

    AsyncFunction("derive") { password: ByteArray, salt: ByteArray, rounds: Int ->
      derive(password, salt, rounds)
    }
  }

  // By hand: Android's own takes the password as characters, and versions differ in how they're encoded.
  private fun derive(password: ByteArray, salt: ByteArray, rounds: Int): ByteArray {
    require(rounds > 0)
    val mac = Mac.getInstance("HmacSHA256")
    mac.init(SecretKeySpec(password, "HmacSHA256"))
    mac.update(salt)
    var u = mac.doFinal(byteArrayOf(0, 0, 0, 1))
    val key = u.copyOf()
    repeat(rounds - 1) {
      u = mac.doFinal(u)
      for (i in key.indices) key[i] = (key[i].toInt() xor u[i].toInt()).toByte()
    }
    return key
  }
}
