// Writes plan_vectors.json for macrotracker-server's packages/shared/src/plan
// with this app's own code: savePlan, GoalService and EngineOrchestrator.
import 'dart:convert';
import 'dart:io';

import 'package:drift/drift.dart' hide isNull, isNotNull;
import 'package:drift/native.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:macro_tracker/core/db/app_database.dart';
import 'package:macro_tracker/core/db/engine_orchestrator.dart';
import 'package:macro_tracker/core/db/program_mapping.dart';
import 'package:macro_tracker/core/engine/engine.dart' as eng;
import 'package:macro_tracker/features/coach/goal_service.dart';
import 'package:macro_tracker/features/coach/plan_form.dart';

typedef Json = Map<String, dynamic>;

const stamp = '2025-01-01T08:00:00.000Z';
const planTables = ['user_profile', 'goals', 'programs', 'targets'];

final scenarios = [
  for (final s
      in (jsonDecode(File('test/engine/golden/engine_vectors.json').readAsStringSync())
              as Json)['scenarios']
          as List)
    s as Json,
];
final cases = <Json>[];

String shift(String date, int days) =>
    formatLocalDate(parseLocalDate(date).add(Duration(days: days)));

Json profileRow(Json p, {String mass = 'kg'}) => {
  'id': 'me',
  'sex': p['sex'],
  'birth_date': p['birth_date'],
  'height_cm': p['height_cm'],
  'activity_seed': p['activity_seed'],
  'unit_mass': mass,
  'unit_energy': 'kcal',
  'created_at': stamp,
};

Json goalRow(String id, {
  String type = 'lose', double? start = 90, double? target, double rate = 0.5,
  String status = 'active', String created = stamp,
}) => {
  'id': id, 'goal_type': type, 'start_date': '2025-01-01',
  'start_weight_kg': start, 'target_weight_kg': target,
  'rate_value': rate, 'rate_unit': 'mass_per_week', 'status': status,
  'created_at': created, 'ended_at': status == 'active' ? null : created,
};

Json programRow(String id, Json goal, [Json more = const {}]) => {
  'id': id, 'goal_type': goal['goal_type'], 'rate_value': goal['rate_value'],
  'rate_unit': goal['rate_unit'], 'diet_style': 'balanced',
  'protein_policy': 'g_per_kg_bodyweight', 'custom_protein_pct': null,
  'custom_carb_pct': null, 'custom_fat_pct': null, 'program_style': 'coached',
  'macro_style': 'balanced', 'protein_level': 'moderate', 'day_plan': null,
  'calorie_floor': 'standard', 'training': 'none', 'goal_id': goal['id'],
  'started_at': stamp, 'active': 1, ...more,
};

const customSplit = {
  'diet_style': 'custom', 'macro_style': 'custom', 'custom_protein_pct': 30,
  'custom_carb_pct': 40, 'custom_fat_pct': 30,
};

Future<void> insert(AppDatabase db, String table, Json row) => db.customInsert(
  'INSERT INTO $table (${row.keys.join(', ')}) '
  'VALUES (${row.keys.map((_) => '?').join(', ')})',
  variables: [for (final v in row.values) Variable<Object>(v as Object?)],
);

Future<List<Json>> all(AppDatabase db, String table) async => [
  for (final r in await db.customSelect('SELECT * FROM $table ORDER BY rowid').get())
    {...r.data},
];

class Env {
  Env(this.db, this.today) {
    orchestrator = EngineOrchestrator(db, clock: () => clock);
    goals = GoalService(db, orchestrator);
  }
  final AppDatabase db;
  final String today;
  late final EngineOrchestrator orchestrator;
  late final GoalService goals;
  DateTime get clock {
    final d = parseLocalDate(today);
    return DateTime(d.year, d.month, d.day, 12);
  }
}

/// Runs [body] on [before] and records it. [scenario]'s weigh-ins, food and
/// marked days are moved so that its last day is [today].
Future<void> record(
  String name, {
  required String today,
  Json? scenario,
  bool marked = true,
  int dow = 0,
  required Json before,
  Map<String, double> weights = const {},
  required String call,
  Object? Function(Env)? argsOf,
  required Future<Object?> Function(Env, dynamic args) body,
}) async {
  final db = AppDatabase(NativeDatabase.memory());
  for (final t in planTables) {
    for (final r in (before[t] as List? ?? const [])) {
      await insert(db, t, r as Json);
    }
  }
  final days = scenario == null
      ? 0
      : parseLocalDate(today).difference(parseLocalDate(scenario['today'] as String)).inDays;
  final weighed = {
    if (scenario != null)
      for (final e in (scenario['weights'] as Json).entries)
        shift(e.key, days): (e.value as num).toDouble(),
    ...weights,
  };
  for (final (i, e) in weighed.entries.indexed) {
    await db.weightDao.insertWeight(WeightEntriesCompanion.insert(
      id: 'w$i', localDate: e.key, weightKg: e.value, createdAt: stamp,
    ));
  }
  if (scenario != null) {
    for (final (i, e) in (scenario['intakes'] as Json).entries.indexed) {
      await db.logDao.insertEntry(LogEntriesCompanion.insert(
        id: 'l$i', localDate: shift(e.key, days), meal: 'lunch', quantity: 1,
        kcal: (e.value as num).toDouble(), proteinG: 0, carbG: 0, fatG: 0,
        createdAt: stamp,
      ));
    }
    if (marked) {
      await db.coachDao.setMeta(EngineOrchestrator.partialDaysKey, jsonEncode([
        for (final d in scenario['partial_days'] as List) shift(d as String, days),
      ]));
    }
  }
  await db.coachDao.setMeta(EngineOrchestrator.targetsDowKey, '$dow');

  final env = Env(db, today);
  // The args may need the trend, which a run computes; the targets a first
  // run writes by itself are taken out again.
  Object? args;
  if (argsOf != null) {
    args = await Future.value(argsOf(env));
    await db.customStatement('DELETE FROM targets');
    for (final r in (before['targets'] as List? ?? const [])) {
      await insert(db, 'targets', r as Json);
    }
  }
  final result = await body(env, args);
  expect(formatLocalDate(DateTime.now()), runDate, reason: 'ran over midnight');

  final tables = [...planTables, if (call == 'setUp') 'weight_entries'];
  final after = <String, List<Json>>{for (final t in tables) t: await all(db, t)};
  final ids = <String, String>{};
  for (final (t, prefix) in [('goals', 'goal'), ('programs', 'program'), ('weight_entries', 'weight')]) {
    var n = 0;
    for (final r in after[t] ?? const <Json>[]) {
      if (RegExp(r'^[0-9a-f]{8}-[0-9a-f]{4}-4').hasMatch(r['id'] as String)) {
        ids[r['id'] as String] = '$prefix-${++n}';
      }
    }
  }
  final known = jsonEncode(before);
  for (final rows in after.values) {
    for (final r in rows) {
      for (final k in ['id', 'goal_id']) {
        if (r[k] != null) r[k] = ids[r[k]] ?? r[k];
      }
      for (final k in ['created_at', 'ended_at', 'started_at', 'generated_at']) {
        if (r[k] != null && !known.contains('"${r[k]}"')) r[k] = 'now';
      }
    }
  }
  cases.add({
    'name': name,
    'today': today,
    'scenario': scenario?['name'],
    'before': {
      ...before,
      if (weights.isNotEmpty) 'weights': weights,
      'marked': marked,
      'targets_update_dow': '$dow',
    },
    'call': call,
    'args': args,
    'after': const {'checkInPreview', 'checkInStatus'}.contains(call) ? null : after,
    'result': result,
  });
  await db.close();
}

// ── Setup ──

PlanDraft planDraft(Json a) => PlanDraft()
  ..sex = a['sex'] as String
  ..birthDate = parseLocalDate(a['birthDate'] as String)
  ..heightCm = (a['heightCm'] as num).toDouble()
  ..activity = a['activity'] as String
  ..unitMass = a['unitMass'] as String
  ..unitEnergy = a['unitEnergy'] as String
  ..weightKg = (a['weightKg'] as num).toDouble()
  ..goal = a['goal'] as String
  ..rateKgPerWeek = (a['rateKg'] as num).toDouble()
  ..dietStyle = a['diet'] as String
  ..customProteinPct = a['split']['protein'] as int
  ..customFatPct = a['split']['fat'] as int;

// ── Program: ProgramFlowScreen's own _load, _effectiveDays and _choices,
// which are private to the screen ──

class Flow {
  eng.ProgramStyle style = eng.ProgramStyle.coached;
  eng.MacroStyle macro = eng.MacroStyle.balanced;
  eng.ProteinLevel protein = eng.ProteinLevel.moderate;
  eng.CalorieFloor floor = eng.CalorieFloor.standard;
  eng.Training training = eng.Training.none;
  Set<int> shiftDays = {};
  bool shift = false;
  List<eng.DayPlan> days = List.filled(7, const eng.DayPlan());

  void load(Program p) {
    final e = engineProgramFrom(p);
    style = e.style;
    macro = e.effectiveMacroStyle == eng.MacroStyle.custom
        ? eng.MacroStyle.balanced
        : e.effectiveMacroStyle;
    protein = e.proteinLevel;
    floor = e.calorieFloor;
    training = e.training;
    final plans = e.dayPlans;
    if (plans != null) {
      days = plans;
      if (e.style == eng.ProgramStyle.coached) {
        shiftDays = {
          for (var i = 0; i < 7; i++)
            if (plans[i].calorieShare > 1) i,
        };
        shift = shiftDays.isNotEmpty;
      }
    }
  }

  /// The taps: only what [a] names.
  void choose(Json a) {
    if (a['style'] case final String v) style = eng.ProgramStyle.values.byName(v);
    if (a['diet'] case final String v) macro = eng.MacroStyle.values.byName(v);
    if (a['protein'] case final String v) protein = eng.ProteinLevel.values.byName(v);
    if (a['floor'] case final String v) floor = eng.CalorieFloor.values.byName(v);
    if (a['training'] case final String v) training = eng.Training.values.byName(v);
    if (a.containsKey('extraDays')) {
      shiftDays = {...((a['extraDays'] as List?) ?? const []).cast<int>()};
      shift = shiftDays.isNotEmpty;
    }
    if (a['days'] case final List<dynamic> v) {
      double n(Object? x) => (x as num).toDouble();
      days = [
        for (final d in v)
          eng.DayPlan(
            calorieShare: n(d['calorieShare']),
            carbShare: n(d['carbShare']),
            fixed: d['fixed'] == null
                ? null
                : eng.EngineTargets(
                    kcal: n(d['fixed']['kcal']),
                    proteinG: n(d['fixed']['proteinG']),
                    carbG: n(d['fixed']['carbG']),
                    fatG: n(d['fixed']['fatG']),
                  ),
          ),
      ];
    }
  }

  bool get _shifting => shift && shiftDays.isNotEmpty;

  List<eng.DayPlan> get _effectiveDays => switch (style) {
    eng.ProgramStyle.coached => [
      for (var i = 0; i < 7; i++)
        eng.DayPlan(calorieShare: _shifting && shiftDays.contains(i) ? 1.2 : 1.0),
    ],
    _ => days,
  };

  ProgramsCompanion choices() => ProgramsCompanion(
    programStyle: Value(style.name),
    macroStyle: Value(switch (macro) {
      eng.MacroStyle.highCarb => 'high_carb',
      eng.MacroStyle.lowCarb => 'low_carb',
      eng.MacroStyle.keto => 'keto',
      _ => 'balanced',
    }),
    proteinLevel: Value(switch (protein) {
      eng.ProteinLevel.low => 'low',
      eng.ProteinLevel.high => 'high',
      eng.ProteinLevel.veryHigh => 'very_high',
      _ => 'moderate',
    }),
    calorieFloor: Value(floor.name),
    training: Value(training.name),
    dayPlan: Value(
      style == eng.ProgramStyle.coached && !_shifting ? null : encodeDayPlans(_effectiveDays),
    ),
  );
}

Future<Object?> startProgram(Env e, dynamic args) async {
  final p = (await e.db.coachDao.getActiveProgram())!;
  final flow = Flow()..load(p)..choose(args as Json);
  await e.orchestrator.startProgram(flow.choices().copyWith(
    id: const Value('00000000-0000-4000-8000-000000000001'),
    goalType: Value(p.goalType),
    rateValue: Value(p.rateValue),
    rateUnit: Value(p.rateUnit),
    dietStyle: Value(p.dietStyle),
    proteinPolicy: Value(p.proteinPolicy),
    startedAt: Value(DateTime.now().toUtc().toIso8601String()),
    goalId: Value(p.goalId),
  ));
  return null;
}

Future<Object?> editProgram(Env e, dynamic args) async {
  final p = (await e.db.coachDao.getActiveProgram())!;
  final flow = Flow()..load(p)..choose(args as Json);
  await e.orchestrator.editProgram(p.id, flow.choices());
  return null;
}

Object weekJson(eng.WeekPlan w) => [
  for (final t in w.days)
    {
      'kcal': t.kcal, 'proteinG': t.proteinG, 'carbG': t.carbG, 'fatG': t.fatG,
      'effectiveDate': t.effectiveDate == null ? null : formatLocalDate(t.effectiveDate!),
    },
];

Object day(double share, double carb, [List<double>? f]) => {
  'calorieShare': share, 'carbShare': carb,
  'fixed': f == null ? null : {
    'kcal': f[0], 'proteinG': f[1], 'carbG': f[2], 'fatG': f[3], 'effectiveDate': null,
  },
};

late final String runDate;

void main() {
  test('plan vectors', () async {
    runDate = formatLocalDate(DateTime.now());
    Json scn(int i) => scenarios[i % scenarios.length];

    // Every goal and diet for each sex.
    var i = 0;
    const activities = ['sedentary', 'lightly_active', 'moderately_active', 'very_active'];
    for (final sex in ['male', 'female', 'other']) {
      for (final goal in ['lose', 'maintain', 'gain']) {
        for (final diet in ['balanced', 'high_protein', 'keto', 'custom']) {
          final args = {
            'unitMass': i.isEven ? 'kg' : 'lb',
            'unitEnergy': i % 3 == 0 ? 'kj' : 'kcal',
            'sex': sex,
            'birthDate': shift('1961-02-28', i * 457),
            'heightCm': 150.5 + i * 1.27,
            'activity': activities[(i ~/ 3) % 4],
            'weightKg': 48.3 + (i * 7 % 36) * 2.35,
            'goal': goal,
            'rateKg': PlanDraft.rates[(i ~/ 2) % 4],
            'diet': diet,
            'split': i.isEven ? {'protein': 30, 'fat': 30} : {'protein': 45, 'fat': 20},
          };
          await record(
            'setup $sex $goal $diet',
            today: runDate,
            before: {},
            call: 'setUp',
            argsOf: (_) => args,
            body: (e, a) async {
              await savePlan(e.db, planDraft(a as Json), insertWeight: true);
              await e.orchestrator.recompute();
              return null;
            },
          );
          i++;
        }
      }
    }

    // Goals. The service reads the real clock, so they end today.
    final before = goalRow('goal-old', target: 70);
    Json planned(Json s, {Json more = const {}, List<Json>? goals, bool program = true}) => {
      'user_profile': [profileRow(s['profile'] as Json)],
      'goals': goals ?? [before],
      'programs': [if (program) programRow('program-old', (goals ?? [before]).last, more)],
    };
    Future<Object?> start(Env e, dynamic a) async {
      final snap = (await e.orchestrator.recompute())!;
      await e.goals.start(
        type: a['type'] as String,
        targetWeightKg: (a['targetKg'] as num?)?.toDouble(),
        rateKgPerWeek: (a['rateKg'] as num).toDouble(),
        startWeightKg: snap.estimate.trendWeightKg,
      );
      return null;
    }
    Future<double> trend(Env e) async =>
        (await e.orchestrator.recompute())!.estimate.trendWeightKg;
    for (final (n, s) in scenarios.indexed) {
      final (type, share, rate) = const [
        ('lose', 0.93, 0.5), ('gain', 1.05, 0.25), ('maintain', 0.95, 0.0),
        ('maintain', 1.0, 0.0), ('maintain', 1.05, 0.0), ('lose', 0.85, 0.823),
      ][n % 6];
      await record(
        'start goal $type to ${share}x, ${s['name']}',
        today: runDate, scenario: s, before: planned(s), call: 'startGoal',
        argsOf: (e) async => {'type': type, 'targetKg': await trend(e) * share, 'rateKg': rate},
        body: start,
      );
    }
    await record('start goal, custom split and extra days kept',
      today: runDate, scenario: scn(0),
      before: planned(scn(0), more: {
        ...customSplit, 'training': 'both', 'protein_level': 'very_high', 'calorie_floor': 'none',
        'day_plan': encodeDayPlans([for (var d = 0; d < 7; d++) eng.DayPlan(calorieShare: d == 5 ? 1.2 : 1)]),
      }),
      call: 'startGoal',
      argsOf: (_) => {'type': 'gain', 'targetKg': 80.0, 'rateKg': 0.3}, body: start);
    await record('start goal without a program',
      today: runDate, scenario: scn(1), before: planned(scn(1), program: false),
      call: 'startGoal',
      argsOf: (_) => {'type': 'lose', 'targetKg': 70.0, 'rateKg': 0.4}, body: start);
    await record('start the first goal',
      today: runDate, scenario: scn(1), before: planned(scn(1), program: false, goals: []),
      call: 'startGoal',
      argsOf: (_) => {'type': 'maintain', 'targetKg': null, 'rateKg': 0.0}, body: start);

    for (final (n, type) in ['lose', 'gain', 'maintain'].indexed) {
      final s = scn(n + 4);
      final g = goalRow('goal-old', type: type, target: 75, rate: type == 'maintain' ? 0 : 0.5);
      await record('edit goal $type',
        today: runDate, scenario: s, before: planned(s, goals: [g]), call: 'editGoal',
        argsOf: (_) => {'targetKg': 73.4, 'rateKg': 0.65},
        body: (e, a) async {
          await e.goals.edit(
            targetWeightKg: a['targetKg'] as double, rateKgPerWeek: a['rateKg'] as double);
          return null;
        });
      final earlier = goalRow('goal-earlier', type: type, target: 77, status: 'archived',
          rate: type == 'maintain' ? 0 : 0.35, created: '2024-06-01T08:00:00.000Z');
      await record('reopen goal $type',
        today: runDate, scenario: s, before: planned(s, goals: [earlier, before]), call: 'reopenGoal',
        argsOf: (_) => {'goalId': 'goal-earlier'},
        body: (e, a) async {
          await e.goals.reopen(a['goalId'] as String);
          return null;
        });
    }

    // Programs: every style with every diet and training; floors and protein in turn.
    const diets = ['balanced', 'highCarb', 'lowCarb', 'keto'];
    const trainings = ['none', 'cardio', 'lifting', 'both'];
    const floors = ['standard', 'low', 'none'];
    const proteins = ['low', 'moderate', 'high', 'veryHigh'];
    final shaped = [
      for (var d = 0; d < 7; d++) day(const [0.6, 0.85, 1.0, 1.0, 1.15, 1.5, 0.9][d], 0.05 + d * 0.15),
    ];
    final manual = [
      for (var d = 0; d < 7; d++) day(1, 0.5, [1800.0 + d * 50, 140, 170.0 + d, 62]),
    ];
    i = 0;
    for (final style in ['coached', 'collaborative', 'manual']) {
      for (final diet in diets) {
        for (final training in trainings) {
          final s = scn(i);
          final floor = floors[(i + i ~/ 4) % 3];
          await record('start program $style $diet $floor $training, ${s['name']}',
            today: s['today'] as String, scenario: s,
            before: planned(s), call: 'startProgram',
            argsOf: (_) => {
              'style': style, 'diet': diet, 'protein': proteins[(i + i ~/ 5) % 4],
              'floor': floor, 'training': training,
              'extraDays': style == 'coached' && i % 4 == 1 ? [4, 5] : null,
              'days': style == 'manual' ? manual : style == 'collaborative' && i.isOdd ? shaped : null,
            },
            body: startProgram);
          i++;
        }
      }
    }
    // A pace that brings the calories down to each floor, evenly and not.
    final hard = goalRow('goal-old', target: 60, rate: 1);
    for (final floor in floors) {
      for (final extra in [null, [5, 6]]) {
        await record('start program at the $floor floor${extra == null ? '' : ', extra days'}',
          today: scn(7)['today'] as String, scenario: scn(7),
          before: planned(scn(7), goals: [hard]), call: 'startProgram',
          argsOf: (_) => {
            'style': 'coached', 'diet': 'balanced', 'protein': 'high', 'floor': floor,
            'training': 'lifting', 'extraDays': extra, 'days': null,
          },
          body: startProgram);
      }
    }
    // Edits: only what's named changes.
    final evenDays = encodeDayPlans(List.filled(7, const eng.DayPlan()));
    for (final (name, more, change) in [
      ('nothing', <String, Object?>{}, <String, Object?>{}),
      ('diet', <String, Object?>{}, {'diet': 'keto'}),
      ('extra days', <String, Object?>{}, {'extraDays': [0, 2, 4]}),
      ('extra days off', {'day_plan': encodeDayPlans([for (var d = 0; d < 7; d++) eng.DayPlan(calorieShare: d < 2 ? 1.2 : 1)])}, {'extraDays': null}),
      ('floor and training', {'macro_style': 'low_carb', 'calorie_floor': 'none'}, {'floor': 'low', 'training': 'cardio'}),
      ('an older program', {'macro_style': null, 'diet_style': 'keto'}, {'protein': 'veryHigh'}),
      ('collaborative days', {'program_style': 'collaborative', 'day_plan': evenDays}, {'days': shaped}),
      ('collaborative diet', {'program_style': 'collaborative', 'day_plan': evenDays}, {'diet': 'keto'}),
      ('manual days', {'program_style': 'manual', 'day_plan': '[${List.filled(7, '{"share":1,"carb":0.5,"fixed":{"kcal":2000,"p":150,"c":200,"f":66}}').join(',')}]'}, {'days': manual}),
    ]) {
      final s = scn(name.length);
      await record('edit program: $name',
        today: s['today'] as String, scenario: s, before: planned(s, more: more),
        call: 'editProgram', argsOf: (_) => change, body: editProgram);
    }

    // Check-ins and their previews.
    for (final (n, s) in scenarios.indexed) {
      final today = s['today'] as String;
      final maintain = goalRow('goal-old', type: 'maintain', start: 80, target: 78, rate: 0);
      final g = n % 3 == 2 ? maintain : before;
      final b = {
        ...planned(s, goals: [g], more: {
          if (n % 4 == 1) ...customSplit,
          if (n % 4 == 3) 'macro_style': null,
        }),
        if (n != 6)
          'targets': [
            for (var w = 1; w <= 7; w++)
              {
                'id': EngineOrchestrator.targetsId(shift(today, -7 - n % 3), w),
                'effective_date': shift(today, -7 - n % 3), 'kcal': 2000.0, 'protein_g': 150.0,
                'carb_g': 200.0, 'fat_g': 66.0, 'expenditure_estimate': 2411.5,
                'generated_at': stamp, 'reason': 'check_in', 'weekday': w,
              },
          ],
      };
      await record('check in, ${s['name']}', today: today, scenario: s, before: b,
        call: 'completeCheckIn', body: (e, _) async {
          await e.orchestrator.completeCheckIn();
          return null;
        });
      for (final marked in [true, if ((s['partial_days'] as List).isNotEmpty) false]) {
        await record('preview, ${s['name']}${marked ? '' : ', no days marked'}',
          today: today, scenario: s, marked: marked, before: b, call: 'checkInPreview',
          body: (e, _) async {
            final p = (await e.orchestrator.previewCheckIn())!;
            return {
              'week': weekJson(p.plan), 'expenditureKcal': p.expenditureKcal,
              // Without targets the preview's own run writes them first.
              'previousExpenditureKcal': n == 6 ? null : p.previousExpenditureKcal,
              'dataDriven': p.isDataDriven, 'trendKg': p.trendKg,
              'trendChangeKg': p.trendChangeKg, 'averageIntakeKcal': p.averageIntakeKcal,
              'loggedDays': p.loggedDays, 'weighIns': p.weighIns,
            };
          });
      }
      await record('status, ${s['name']}', today: shift(today, n % 5 - 2), scenario: s,
        dow: n % 7, before: b, call: 'checkInStatus',
        body: (e, _) async {
          final c = await e.orchestrator.checkInStatus();
          return c == null ? null : {
            'lastCheckIn': formatLocalDate(c.lastCheckIn),
            'nextCheckIn': formatLocalDate(c.nextCheckIn), 'isDue': c.isDue,
            'daysUntil': c.daysUntil, 'canCheckInEarly': c.canCheckInEarly,
          };
        });
    }

    // The owner's table, cases 2 and 3: 80 kg, 2,600 kcal, losing 0.5 kg a week.
    final person = {
      'sex': 'male', 'birth_date': shift(runDate, -13885), 'height_cm': 170.0,
      'activity_seed': 'moderately_active',
    };
    final losing = goalRow('goal-old', start: 80, target: 74);
    Json table(Json more) => {
      'user_profile': [profileRow(person)],
      'goals': [losing],
      'programs': [programRow('program-old', losing, more)],
    };
    await record('owner case 2: profile edited', today: runDate, weights: {runDate: 80},
      before: table({'macro_style': 'low_carb', 'protein_level': 'high', 'training': 'lifting'}),
      call: 'saveProfile', argsOf: (_) => {'height_cm': 170.0},
      body: (e, a) async {
        await savePlan(e.db, planDraft({
          'sex': 'male', 'birthDate': person['birth_date'], 'heightCm': a['height_cm'],
          'activity': 'moderately_active', 'unitMass': 'kg', 'unitEnergy': 'kcal',
          'weightKg': 80.0, 'goal': 'lose', 'rateKg': 0.5, 'diet': 'balanced',
          'split': {'protein': 30, 'fat': 30},
        }), insertWeight: false);
        await e.orchestrator.recompute();
        await e.orchestrator.emitTargets('program_change');
        return null;
      });
    await record('owner case 3: custom split, training edited', today: runDate,
      weights: {runDate: 80}, before: table(customSplit), call: 'editProgram',
      argsOf: (_) => {'training': 'lifting'}, body: editProgram);

    expect(cases.map((c) => c['name']).toSet(), hasLength(cases.length));
    File('plan_vectors.json').writeAsStringSync(jsonEncode({
      'about': 'Written by the Flutter app itself. scenario names one in '
          'fixtures/engine/engine_vectors.json: its weigh-ins, food and (unless marked is false) '
          'partly logged days, moved so that its last day is the day of the case.',
      'cases': cases,
    }));
  }, timeout: Timeout.none);
}
