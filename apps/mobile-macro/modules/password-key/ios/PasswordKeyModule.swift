import CommonCrypto
import ExpoModulesCore

public class PasswordKeyModule: Module {
  public func definition() -> ModuleDefinition {
    Name("PasswordKey")

    AsyncFunction("derive") { (password: Data, salt: Data, rounds: Int) throws -> Data in
      guard !password.isEmpty, !salt.isEmpty, let rounds = UInt32(exactly: rounds), rounds > 0 else {
        throw DeriveException()
      }
      var key = Data(count: kCCKeySizeAES256)
      let status = key.withUnsafeMutableBytes { key in
        password.withUnsafeBytes { password in
          salt.withUnsafeBytes { salt in
            CCKeyDerivationPBKDF(
              CCPBKDFAlgorithm(kCCPBKDF2),
              password.bindMemory(to: CChar.self).baseAddress, password.count,
              salt.bindMemory(to: UInt8.self).baseAddress, salt.count,
              CCPseudoRandomAlgorithm(kCCPRFHmacAlgSHA256), rounds,
              key.bindMemory(to: UInt8.self).baseAddress, key.count
            )
          }
        }
      }
      guard status == kCCSuccess else { throw DeriveException() }
      return key
    }
  }
}

internal final class DeriveException: Exception, @unchecked Sendable {
  override var reason: String { "The key could not be made" }
}
