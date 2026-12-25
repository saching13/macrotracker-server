// Writes body_vectors.json for macrotracker-server's packages/shared/src/body
// and src/insights with this app's own code: the measurement and Insights
// providers, metricSeries, pointOnOrBefore and InsightsBuilder.
import 'dart:convert';
import 'dart:io';
import 'dart:math';

import 'package:drift/native.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:macro_tracker/core/db/app_database.dart';
import 'package:macro_tracker/core/db/database_provider.dart';
import 'package:macro_tracker/core/db/engine_orchestrator.dart';
import 'package:macro_tracker/core/insights/insights_builder.dart';
import 'package:macro_tracker/core/insights/insights_models.dart';
import 'package:macro_tracker/core/models/body_metrics.dart';
import 'package:macro_tracker/features/body_metrics/body_metrics_provider.dart';
import 'package:macro_tracker/features/coach/coach_provider.dart';
import 'package:macro_tracker/features/insights/insights_provider.dart';

typedef Json = Map<String, dynamic>;

const stamp = '2025-01-01T08:00:00.000Z';

String shift(String date, int days) =>
    formatLocalDate(parseLocalDate(date).add(Duration(days: days)));
double round(double v, int places) => double.parse(v.toStringAsFixed(places));

/// Runs [body] with the app's providers on an empty database.
Future<T> withApp<T>(Future<T> Function(AppDatabase, ProviderContainer) body) async {
  final db = AppDatabase(NativeDatabase.memory());
  final app = ProviderContainer(overrides: [appDatabaseProvider.overrideWithValue(db)]);
  try {
    return await body(db, app);
  } finally {
    app.dispose();
    await db.close();
  }
}

// ── Measurements ──

Json point(MetricPoint p) => {'date': p.localDate, 'value': p.value, 'id': p.id};

Json entry(String id, String date, String metric, double value, [String created = stamp]) => {
  'id': id, 'local_date': date, 'metric': metric, 'value': value,
  'source': 'manual', 'health_uuid': null, 'created_at': created,
};

Future<Json> series(String name, List<Json> rows, {double? heightCm}) =>
    withApp((db, app) async {
      for (final r in rows) {
        await db.into(db.bodyMetricEntries).insert(BodyMetricEntriesCompanion.insert(
          id: r['id'] as String, localDate: r['local_date'] as String,
          metric: r['metric'] as String, value: r['value'] as double,
          createdAt: r['created_at'] as String,
        ));
      }
      if (heightCm != null) {
        await db.userProfileDao.upsertProfile(UserProfileCompanion.insert(
          id: 'me', sex: 'male', birthDate: '1990-01-01', heightCm: heightCm,
          activitySeed: 'sedentary', createdAt: stamp,
        ));
      }
      app.listen(metricSeriesAllProvider, (_, _) {});
      await app.read(bodyMetricHistoryProvider.future);
      await app.read(userProfileProvider.future);
      return {
        'name': name, 'heightCm': heightCm, 'rows': rows,
        'series': {
          for (final e in app.read(metricSeriesAllProvider).entries)
            e.key: [for (final p in e.value) point(p)],
        },
      };
    });

Future<Json> setting(String? raw) => withApp((db, app) async {
  if (raw != null) {
    await db.coachDao.setMeta(bodyMetricsVisibleKey, raw);
    await db.coachDao.setMeta(bodyMetricsPinnedKey, raw);
  }
  app.listen(visibleMetricsProvider, (_, _) {});
  app.listen(pinnedMetricsProvider, (_, _) {});
  return {
    'raw': raw,
    'visible': await app.read(visibleMetricsProvider.future),
    'pinned': await app.read(pinnedMetricsProvider.future),
  };
});

Future<Json> rangeSetting(String? raw) => withApp((db, app) async {
  if (raw != null) await db.coachDao.setMeta(insightsRangeKey, raw);
  app.listen(insightsRangeSettingProvider, (_, _) {});
  await Future<void>.delayed(const Duration(milliseconds: 50));
  return {'raw': raw, 'range': app.read(insightsRangeSettingProvider).name};
});

// ── Insights ──

/// Days in a row ending on [today], as the engine gives them.
List<EngineDay> engineDays(String today, int count, Random random) {
  var trend = 90.0;
  var spent = 2600.0;
  return [
    for (var i = count - 1; i >= 0; i--)
      EngineDay(
        date: parseLocalDate(shift(today, -i)),
        trendKg: trend = round(trend + random.nextDouble() * 0.2 - 0.11, 3),
        trendSdKg: 0.5,
        expenditureKcal: spent = round(spent + random.nextDouble() * 40 - 20, 1),
        expenditureSdKcal: 150,
        dataDriven: true,
      ),
  ];
}

Macros macros(double kcal) => Macros(
  kcal: kcal,
  proteinG: round(kcal * 0.3 / 4, 1),
  carbG: round(kcal * 0.4 / 4, 1),
  fatG: round(kcal * 0.3 / 9, 1),
);

/// The last [count] days, today too, without those [skip] names.
Map<String, Macros> intakes(String today, int count, Random random, [bool Function(int ago)? skip]) => {
  for (var i = count - 1; i >= 0; i--)
    if (!(skip?.call(i) ?? false))
      shift(today, -i): macros(round(1300 + random.nextDouble() * 1700, 1)),
};

TargetPeriod target(String date, double kcal, {int? weekday, String at = '08:00:00.000Z'}) => TargetPeriod(
  effectiveDate: parseLocalDate(date), weekday: weekday, generatedAt: '${date}T$at', macros: macros(kcal),
);

List<TargetPeriod> week(String date, double kcal, {String at = '08:00:00.000Z'}) => [
  for (var w = 1; w <= 7; w++) target(date, kcal + w * 25, weekday: w, at: at),
];

Json macrosJson(Macros m) => {'kcal': m.kcal, 'protein_g': m.proteinG, 'carb_g': m.carbG, 'fat_g': m.fatG};

Json insights(String name, String today, {
  List<EngineDay> engine = const [],
  Map<String, Macros> intake = const {},
  List<TargetPeriod> targets = const [],
}) {
  Json result(InsightsRange range) {
    final data = InsightsBuilder.build(
      range: range, today: parseLocalDate(today), engineDays: engine,
      intakeByDate: intake, targets: targets,
    );
    final days = data.days;
    for (final (i, d) in days.indexed) {
      final date = formatLocalDate(d.date);
      expect(date, shift(formatLocalDate(days.first.date), i));
      expect(d.engine == null || d.engine!.date == d.date, isTrue);
      expect(d.intake == null || identical(d.intake, intake[date]), isTrue);
    }
    return {
      'from': days.isEmpty ? null : formatLocalDate(days.first.date),
      'days': days.length,
      'engine': [for (final d in days) d.engine == null ? '-' : 'x'].join(),
      'intake': [for (final d in days) d.intake == null ? '-' : 'x'].join(),
      'target': [for (final d in days) targets.indexWhere((t) => identical(t.macros, d.target))],
      'adherence': [
        for (final d in days)
          switch (d.adherence) {
            null => '-',
            Adherence.onTarget => 't',
            Adherence.near => 'n',
            Adherence.off => 'o',
          },
      ].join(),
      'weeks': [
        for (final w in data.weeks)
          {
            'start': formatLocalDate(w.start),
            'daysInRange': w.daysInRange,
            'loggedDays': w.loggedDays,
            'avgIntakeKcal': w.avgIntakeKcal,
            'avgTargetKcal': w.avgTargetKcal,
            'avgExpenditureKcal': w.avgExpenditureKcal,
            'trendChangeKg': w.trendChangeKg,
          },
      ],
      'avgIntake': data.avgIntake == null ? null : macrosJson(data.avgIntake!),
      'avgTarget': data.avgTarget == null ? null : macrosJson(data.avgTarget!),
      'avgExpenditureKcal': data.avgExpenditureKcal,
      'trendChangeKg': data.trendChangeKg,
      'isEmpty': data.isEmpty,
    };
  }

  return {
    'name': name,
    'today': today,
    'engine': {
      'from': engine.isEmpty ? null : formatLocalDate(engine.first.date),
      'trendKg': [for (final e in engine) e.trendKg],
      'expenditureKcal': [for (final e in engine) e.expenditureKcal],
    },
    'intake': {for (final e in intake.entries) e.key: macrosJson(e.value)},
    'targets': [
      for (final t in targets)
        {
          'effective_date': formatLocalDate(t.effectiveDate),
          'weekday': t.weekday,
          'generated_at': t.generatedAt,
          ...macrosJson(t.macros),
        },
    ],
    'results': {for (final r in InsightsRange.values) r.name: result(r)},
  };
}

void main() {
  test('writes body_vectors.json', () async {
    final everyMetric = [
      for (final (i, m) in bodyMetrics.where((m) => !m.derived).indexed) ...[
        entry('${m.key}-b', '2026-03-08', m.key, 31.3 + i),
        entry('${m.key}-a', '2026-01-31', m.key, 30.7 + i),
      ],
    ];
    final ratios = [
      entry('w1', '2026-01-01', 'waist', 91.4),
      entry('w2', '2026-01-08', 'waist', 90.1),
      entry('w3', '2026-01-15', 'waist', 89.9),
      entry('h1', '2026-01-01', 'hips', 101.3),
      entry('h2', '2026-01-09', 'hips', 100.9),
      entry('h3', '2026-01-15', 'hips', 0),
      // Neither is listed: a ratio is always worked out, and the other is
      // from a later version.
      entry('r1', '2026-01-01', 'waist_to_hip', 0.8),
      entry('u1', '2026-01-01', 'wrist', 17),
    ];
    final points = <MetricPoint>[
      (localDate: '2025-12-31', value: 90, id: 'a'),
      (localDate: '2026-01-10', value: 89, id: 'b'),
      (localDate: '2026-02-01', value: 88, id: 'c'),
    ];

    const wednesday = '2026-12-23', monday = '2026-12-21', sunday = '2026-12-20';
    final random = Random(3);
    final cases = [
      insights('empty account', wednesday),
      insights('targets and nothing else', wednesday, targets: week('2026-12-01', 2000)),
      insights('one day, today', wednesday,
        engine: engineDays(wednesday, 1, random), intake: intakes(wednesday, 1, random),
        targets: week(wednesday, 2000)),
      insights('one logged day, no weigh-in', monday, intake: {'2026-12-20': macros(1900)}),
      insights('20 days', sunday,
        engine: engineDays(sunday, 20, random), intake: intakes(sunday, 20, random),
        targets: [...week('2026-12-01', 2000), ...week('2026-12-10', 2150)]),
      insights('3 years', wednesday,
        engine: engineDays(wednesday, 1096, random),
        intake: intakes(wednesday, 1096, random, (ago) => ago % 11 == 4),
        targets: [
          for (var ago = 1090; ago > 70; ago -= 14)
            target(shift(wednesday, -ago), 1900.0 + ago % 300),
          for (var ago = 70; ago >= 0; ago -= 14) ...week(shift(wednesday, -ago), 1950.0 + ago),
        ]),
      insights('gaps, and food from before the first weigh-in', monday,
        engine: engineDays(monday, 40, random),
        intake: intakes(monday, 130, random, (ago) => ago % 3 == 0 || (ago > 10 && ago < 28) || ago == 1),
        targets: [target('2026-10-05', 2100), ...week('2026-12-02', 1980)]),
      insights('targets every day and by weekday, on tied dates', wednesday,
        engine: engineDays(wednesday, 60, random), intake: intakes(wednesday, 60, random),
        // Out of order, as they may be read.
        targets: [
          ...week('2026-12-07', 2200, at: '09:00:00.000Z'),
          target('2026-12-07', 1800, at: '10:00:00.000Z'),
          target('2026-11-10', 2050),
          ...week('2026-11-20', 1900, at: '07:00:00.000Z'),
          target('2026-11-20', 2300, at: '06:00:00.000Z'),
          target('2026-12-14', 1700, weekday: 3),
          target('2026-12-30', 1500),
        ]),
      insights('a target of 0', sunday,
        engine: engineDays(sunday, 25, random), intake: intakes(sunday, 25, random),
        targets: [target('2026-11-20', 0), target('2026-12-10', 2000), target('2026-12-15', 0, weekday: 5)]),
    ];

    File('body_vectors.json').writeAsStringSync(jsonEncode({
      'about': 'Written by the Flutter app itself. In an Insights result, a day is a character of '
          'engine and intake (x: it has one) and of adherence (t: on target, n: near, o: off), and a '
          'number in target (its place in targets, -1: none).',
      'source': Platform.environment['SOURCE'],
      'metrics': [
        for (final m in bodyMetrics)
          {'key': m.key, 'label': m.label, 'kind': m.kind.name, 'group': m.group.name, 'tip': m.tip},
      ],
      'groups': [for (final g in MetricGroup.values) {'key': g.name, 'label': groupLabel(g)}],
      'ranges': {
        for (final k in MetricKind.values) k.name: {'min': metricRange(k).min, 'max': metricRange(k).max},
      },
      'maxPinned': maxPinnedMetrics,
      'settings': [
        for (final raw in [
          null, '[]', '["hips","waist","neck"]', '["wrist","body_fat"]', '["waist_to_hip","chest"]',
        ])
          await setting(raw),
      ],
      'series': [
        await series('nothing measured', []),
        await series('every metric, newest first', everyMetric, heightCm: 178.5),
        await series('ratios', ratios, heightCm: 178.5),
        await series('no height', ratios),
        await series('a height of 0', ratios, heightCm: 0),
        await series('two on a day', [
          entry('old', '2026-01-01', 'waist', 91, '2026-01-01T08:00:00.000Z'),
          entry('new', '2026-01-01', 'waist', 92, '2026-01-01T09:00:00.000Z'),
        ]),
      ],
      'pointOnOrBefore': {
        'series': [for (final p in points) point(p)],
        'answers': {
          for (final d in [
            '2025-12-30', '2025-12-31', '2026-01-09', '2026-01-10', '2026-01-11', '2026-02-01', '2027-01-01',
          ])
            d: switch (pointOnOrBefore(points, d)) { null => null, final p => point(p) },
        },
      },
      'insightsRanges': [
        for (final raw in [null, 'days30', 'days90', 'year', 'all', 'month', '']) await rangeSetting(raw),
      ],
      'adherence': [
        for (final (intake, target) in [
          (2000.0, 2000.0), (2200.0, 2000.0), (1800.0, 2000.0), (2200.1, 2000.0), (1799.9, 2000.0),
          (2500.0, 2000.0), (1500.0, 2000.0), (2500.1, 2000.0), (0.0, 2000.0), (1980.0, 1800.0), (2310.0, 2100.0),
        ])
          {'intake': intake, 'target': target, 'adherence': Adherence.of(intake, target).name},
      ],
      'insights': cases,
    }));
  }, timeout: Timeout.none);
}
