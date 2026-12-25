import ExpoModulesCore
import HealthKit

/// Which record of the app's a sample belongs to: a meal is one sample for each number.
private let recordKey = "MacroTrackerRecord"

/// The meal's name in HealthKit's metadata, as the old app wrote it.
private let mealKey = "HKFoodMeal"

private let gram = HKUnit.gram()
private let kilogram = HKUnit.gramUnit(with: .kilo)

private let weight = HKQuantityType(.bodyMass)
private let energy = HKQuantityType(.dietaryEnergyConsumed)
private let protein = HKQuantityType(.dietaryProtein)
private let carbs = HKQuantityType(.dietaryCarbohydrates)
private let fat = HKQuantityType(.dietaryFatTotal)
private let nutrients = [energy, protein, carbs, fat]

internal struct MealInput: Record {
  @Field var meal: String = ""
  @Field var name: String?
  @Field var kcal: Double = 0
  @Field var protein: Double = 0
  @Field var carbs: Double = 0
  @Field var fat: Double = 0
}

public class MacroHealthModule: Module {
  /// Made on the first use, which never comes in a build without the Health entitlement.
  private lazy var store = HKHealthStore()

  public func definition() -> ModuleDefinition {
    Name("MacroHealth")

    AsyncFunction("state") { () -> String in
      // Asking without these texts in Info.plist stops the app.
      let described = Bundle.main.object(forInfoDictionaryKey: "NSHealthUpdateUsageDescription") != nil
      return described && HKHealthStore.isHealthDataAvailable() ? "available" : "none"
    }

    AsyncFunction("ask") { (readWeight: Bool, writeWeight: Bool, writeMeals: Bool, promise: Promise) in
      var write = Set<HKSampleType>()
      if writeWeight { write.insert(weight) }
      if writeMeals { write.formUnion(nutrients) }
      let read: Set<HKObjectType> = readWeight ? [weight] : []
      if write.isEmpty && read.isEmpty {
        promise.resolve()
        return
      }
      self.store.requestAuthorization(toShare: write, read: read) { _, error in
        settle(promise, error)
      }
    }

    AsyncFunction("weights") { (from: Double, to: Double, promise: Promise) in
      let span = HKQuery.predicateForSamples(withStart: date(from), end: date(to), options: .strictStartDate)
      let query = HKSampleQuery(
        sampleType: weight, predicate: span, limit: HKObjectQueryNoLimit, sortDescriptors: nil
      ) { _, samples, error in
        if let error {
          settle(promise, error)
          return
        }
        let found = (samples ?? []).compactMap { $0 as? HKQuantitySample }
        promise.resolve(
          found.map { sample -> [String: Any] in
            [
              "id": sample.uuid.uuidString,
              "at": sample.startDate.timeIntervalSince1970 * 1000,
              "kg": sample.quantity.doubleValue(for: kilogram),
              "source": sample.sourceRevision.source.bundleIdentifier,
            ]
          })
      }
      self.store.execute(query)
    }

    AsyncFunction("saveWeight") { (key: String, at: Double, kg: Double, promise: Promise) in
      self.replace([weight], key: key, with: [
        self.sample(weight, kg, kilogram, key: key, part: "weight", at: at, more: [:])
      ], promise)
    }

    AsyncFunction("saveMeal") { (key: String, at: Double, meal: MealInput, promise: Promise) in
      var more: [String: Any] = [mealKey: meal.meal]
      if let name = meal.name { more[HKMetadataKeyFoodType] = name }
      let parts: [(HKQuantityType, Double, HKUnit, String)] = [
        (energy, meal.kcal, .kilocalorie(), "energy"),
        (protein, meal.protein, gram, "protein"),
        (carbs, meal.carbs, gram, "carbs"),
        (fat, meal.fat, gram, "fat"),
      ]
      let samples = parts.filter { $0.1 > 0 }.map { type, amount, unit, part in
        self.sample(type, amount, unit, key: key, part: part, at: at, more: more)
      }
      self.replace(nutrients, key: key, with: samples, promise)
    }

    AsyncFunction("remove") { (kind: String, key: String, promise: Promise) in
      self.delete(kind == "weight" ? [weight] : nutrients, key: key) { error in
        settle(promise, error)
      }
    }
  }

  private func sample(
    _ type: HKQuantityType, _ amount: Double, _ unit: HKUnit, key: String, part: String, at: Double,
    more: [String: Any]
  ) -> HKQuantitySample {
    var metadata = more
    metadata[recordKey] = key
    metadata[HKMetadataKeyWasUserEntered] = true
    // With these, Health itself replaces the sample from before, also one that came from another phone.
    metadata[HKMetadataKeySyncIdentifier] = "\(key)/\(part)"
    metadata[HKMetadataKeySyncVersion] = Int(Date().timeIntervalSince1970 * 1000)
    let time = date(at)
    return HKQuantitySample(
      type: type, quantity: HKQuantity(unit: unit, doubleValue: amount), start: time, end: time,
      metadata: metadata)
  }

  /// All of the record's types have to be allowed: with some of them, Health would keep half of an old record.
  private func replace(
    _ types: [HKQuantityType], key: String, with samples: [HKQuantitySample], _ promise: Promise
  ) {
    guard types.allSatisfy({ store.authorizationStatus(for: $0) == .sharingAuthorized }) else {
      promise.reject(DeniedException())
      return
    }
    delete(types, key: key) { error in
      if error != nil || samples.isEmpty {
        settle(promise, error)
        return
      }
      self.store.save(samples) { _, error in
        settle(promise, error)
      }
    }
  }

  /// HealthKit only ever deletes samples that this app saved.
  private func delete(_ types: [HKQuantityType], key: String, then done: @escaping (Error?) -> Void) {
    guard let type = types.first else {
      done(nil)
      return
    }
    let mine = HKQuery.predicateForObjects(withMetadataKey: recordKey, allowedValues: [key])
    store.deleteObjects(of: type, predicate: mine) { _, _, error in
      if let error, (error as? HKError)?.code != .errorNoData {
        done(error)
        return
      }
      self.delete(Array(types.dropFirst()), key: key, then: done)
    }
  }
}

private func date(_ milliseconds: Double) -> Date {
  Date(timeIntervalSince1970: milliseconds / 1000)
}

private func settle(_ promise: Promise, _ error: Error?) {
  guard let error else {
    promise.resolve()
    return
  }
  switch (error as? HKError)?.code {
  case .errorAuthorizationDenied, .errorAuthorizationNotDetermined:
    promise.reject(DeniedException())
  default:
    promise.reject(HealthException())
  }
}

// Neither says more: HealthKit's own texts may name what was being saved.

internal final class DeniedException: Exception, @unchecked Sendable {
  override var reason: String { "Health isn't allowed" }
}

internal final class HealthException: Exception, @unchecked Sendable {
  override var reason: String { "Health couldn't do it" }
}
