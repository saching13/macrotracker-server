package expo.modules.macrohealth

import android.content.Context
import android.content.Intent
import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.PermissionController
import androidx.health.connect.client.permission.HealthPermission
import androidx.health.connect.client.records.MealType
import androidx.health.connect.client.records.NutritionRecord
import androidx.health.connect.client.records.Record as HealthRecord
import androidx.health.connect.client.records.WeightRecord
import androidx.health.connect.client.records.metadata.Metadata
import androidx.health.connect.client.request.ReadRecordsRequest
import androidx.health.connect.client.time.TimeRangeFilter
import androidx.health.connect.client.units.Energy
import androidx.health.connect.client.units.Mass
import expo.modules.kotlin.activityresult.AppContextActivityResultContract
import expo.modules.kotlin.activityresult.AppContextActivityResultLauncher
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record
import kotlinx.coroutines.CancellationException
import java.time.Instant
import java.time.ZoneId
import java.time.ZoneOffset
import kotlin.reflect.KClass

class MealInput : Record {
  @Field val meal: String = ""
  @Field val name: String? = null
  @Field val kcal: Double = 0.0
  @Field val protein: Double = 0.0
  @Field val carbs: Double = 0.0
  @Field val fat: Double = 0.0
}

// Neither says more: Health Connect's own texts may name what was being saved.
class DeniedException : CodedException("Health isn't allowed")
class HealthException : CodedException("Health couldn't do it")

class MacroHealthModule : Module() {
  private lateinit var asking: AppContextActivityResultLauncher<HashSet<String>, Set<String>>

  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()
  private val client by lazy { HealthConnectClient.getOrCreate(context) }

  override fun definition() = ModuleDefinition {
    Name("MacroHealth")

    AsyncFunction("state") {
      when (HealthConnectClient.getSdkStatus(context)) {
        HealthConnectClient.SDK_AVAILABLE -> "available"
        HealthConnectClient.SDK_UNAVAILABLE_PROVIDER_UPDATE_REQUIRED -> "install"
        else -> "none"
      }
    }

    AsyncFunction("ask") Coroutine { readWeight: Boolean, writeWeight: Boolean, writeMeals: Boolean ->
      val wanted = HashSet<String>()
      if (readWeight) wanted.add(HealthPermission.getReadPermission(WeightRecord::class))
      if (writeWeight) wanted.add(HealthPermission.getWritePermission(WeightRecord::class))
      if (writeMeals) wanted.add(HealthPermission.getWritePermission(NutritionRecord::class))
      val granted = health { client.permissionController.getGrantedPermissions() }
      if (!granted.containsAll(wanted)) asking.launch(wanted)
      Unit
    }

    AsyncFunction("weights") Coroutine { from: Double, to: Double ->
      health {
        val span = TimeRangeFilter.between(instant(from), instant(to))
        val found = mutableListOf<Map<String, Any>>()
        var page: String? = null
        do {
          val read = client.readRecords(ReadRecordsRequest(WeightRecord::class, span, pageToken = page))
          read.records.mapTo(found) {
            mapOf(
              "id" to it.metadata.id,
              "at" to it.time.toEpochMilli().toDouble(),
              "kg" to it.weight.inKilograms,
              "source" to it.metadata.dataOrigin.packageName
            )
          }
          page = read.pageToken
        } while (!page.isNullOrEmpty())
        found
      }
    }

    AsyncFunction("saveWeight") Coroutine { key: String, at: Double, kg: Double ->
      val time = instant(at)
      replace(WeightRecord::class, key) {
        WeightRecord(time = time, zoneOffset = zone(time), weight = Mass.kilograms(kg), metadata = it)
      }
    }

    AsyncFunction("saveMeal") Coroutine { key: String, at: Double, meal: MealInput ->
      val time = instant(at)
      replace(NutritionRecord::class, key) {
        NutritionRecord(
          startTime = time,
          startZoneOffset = zone(time),
          // It has to last a moment.
          endTime = time.plusSeconds(1),
          endZoneOffset = zone(time),
          metadata = it,
          name = meal.name,
          mealType = when (meal.meal) {
            "breakfast" -> MealType.MEAL_TYPE_BREAKFAST
            "lunch" -> MealType.MEAL_TYPE_LUNCH
            "dinner" -> MealType.MEAL_TYPE_DINNER
            "snack" -> MealType.MEAL_TYPE_SNACK
            else -> MealType.MEAL_TYPE_UNKNOWN
          },
          energy = Energy.kilocalories(meal.kcal.coerceAtLeast(0.0)),
          protein = grams(meal.protein),
          totalCarbohydrate = grams(meal.carbs),
          totalFat = grams(meal.fat)
        )
      }
    }

    AsyncFunction("remove") Coroutine { kind: String, key: String ->
      health { delete(if (kind == "weight") WeightRecord::class else NutritionRecord::class, key) }
    }

    RegisterActivityContracts {
      asking = registerForActivityResult(AskContract()) { _, _ -> }
    }
  }

  /** The one before goes first: Health Connect keeps the higher version, and a phone's clock can go back. */
  private suspend fun replace(type: KClass<out HealthRecord>, key: String, make: (Metadata) -> HealthRecord) =
    health {
      try {
        delete(type, key)
      } catch (e: CancellationException) {
        throw e
      } catch (e: SecurityException) {
        throw e
      } catch (_: Exception) {
        // It may refuse to delete what isn't there, as with every new record. Saving replaces the one before anyway.
      }
      client.insertRecords(
        listOf(make(Metadata.manualEntry(clientRecordId = key, clientRecordVersion = System.currentTimeMillis())))
      )
      Unit
    }

  /** By this app's own id for it, which finds only this app's records. */
  private suspend fun delete(type: KClass<out HealthRecord>, key: String) =
    client.deleteRecords(type, recordIdsList = emptyList(), clientRecordIdsList = listOf(key))

  private suspend fun <T> health(run: suspend () -> T): T =
    try {
      run()
    } catch (e: CancellationException) {
      throw e
    } catch (e: SecurityException) {
      throw DeniedException()
    } catch (e: Exception) {
      throw HealthException()
    }

  private fun instant(milliseconds: Double) = Instant.ofEpochMilli(milliseconds.toLong())
  private fun zone(time: Instant): ZoneOffset = ZoneId.systemDefault().rules.getOffset(time)
  private fun grams(amount: Double) = Mass.grams(amount.coerceAtLeast(0.0))
}

private class AskContract : AppContextActivityResultContract<HashSet<String>, Set<String>> {
  private val health = PermissionController.createRequestPermissionResultContract()

  override fun createIntent(context: Context, input: HashSet<String>): Intent = health.createIntent(context, input)

  override fun parseResult(input: HashSet<String>, resultCode: Int, intent: Intent?): Set<String> =
    health.parseResult(resultCode, intent)
}
