// Writes fixtures/switch for macrotracker-server's packages/shared/src/history
// and src/backup with this app's own code: parseHistoryExport, HistoryImporter
// and BackupService. All data is made up. It also restores the new app's
// export (switch/from-new-app.json.gz), when there is one, and checks it.
import 'dart:convert';
import 'dart:io';
import 'dart:math';
import 'dart:typed_data';

import 'package:archive/archive.dart';
import 'package:drift/drift.dart' show Variable;
import 'package:drift/native.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:macro_tracker/core/backup/backup_encryptor.dart';
import 'package:macro_tracker/core/backup/backup_service.dart';
import 'package:macro_tracker/core/backup/snapshot_serializer.dart';
import 'package:macro_tracker/core/db/app_database.dart';
import 'package:macro_tracker/core/db/engine_orchestrator.dart';
import 'package:macro_tracker/core/importers/history_import.dart';
import 'package:macro_tracker/core/importers/history_importer.dart';

typedef Json = Map<String, dynamic>;
typedef Row = Map<String, Object?>;

const testPassword = 'correct horse 42 é';
const stamp = '2026-01-02T08:00:00.000Z';

File out(String name) => File('switch/$name');
double round(double v, int places) => double.parse(v.toStringAsFixed(places));
String shift(String date, int days) =>
    formatLocalDate(parseLocalDate(date).add(Duration(days: days)));

Future<T> withDb<T>(Future<T> Function(AppDatabase) body) async {
  final db = AppDatabase(NativeDatabase.memory());
  try {
    return await body(db);
  } finally {
    await db.close();
  }
}

// ── Exports of other apps ──

Uint8List zipOf(Map<String, String> files) {
  final archive = Archive();
  for (final e in files.entries) {
    final bytes = utf8.encode(e.value);
    archive.addFile(ArchiveFile(e.key, bytes.length, bytes));
  }
  return Uint8List.fromList(ZipEncoder().encode(archive, modified: DateTime.utc(2026)));
}

const spreadsheetNs = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';

String sheet(List<String> rows) =>
    '<?xml version="1.0" encoding="UTF-8"?>\n'
    '<worksheet xmlns="$spreadsheetNs"><sheetData>${rows.join()}</sheetData></worksheet>';

Map<String, String> workbook(Map<String, String> sheets, {List<String>? strings, String target = 'worksheets/'}) {
  final names = sheets.keys.toList();
  return {
    'xl/workbook.xml':
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<!-- made up -->'
        '<workbook xmlns="$spreadsheetNs" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>'
        '${[for (var i = 0; i < names.length; i++) '<sheet name="${const HtmlEscape().convert(names[i])}" sheetId="${i + 1}" r:id="rId${i + 1}"/>'].join()}'
        '</sheets></workbook>',
    'xl/_rels/workbook.xml.rels':
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '${[for (var i = 0; i < names.length; i++) '<Relationship Id="rId${i + 1}" Target="${target}sheet${i + 1}.xml"/>'].join()}'
        '</Relationships>',
    if (strings != null)
      'xl/sharedStrings.xml':
          '<sst xmlns="$spreadsheetNs">${strings.map((s) => '<si>$s</si>').join()}</sst>',
    for (var i = 0; i < names.length; i++) 'xl/worksheets/sheet${i + 1}.xml': sheets[names[i]]!,
  };
}

String row(List<String> cells) => '<row>${cells.join()}</row>';
String s(int i) => '<c t="s"><v>$i</v></c>';
String n(Object v) => '<c><v>$v</v></c>';
String at(String ref, Object v) => '<c r="$ref"><v>$v</v></c>';
String inline(String ref, String text) => '<c r="$ref" t="inlineStr"><is>$text</is></c>';

/// Cells without positions, shared strings, two weigh-ins on one day.
final macrofactorKg = workbook(
  {
    'Calories & Macros': sheet([
      row([s(0), s(1), s(2), s(3), s(4)]),
      for (var i = 0; i < 5; i++) row([n(46023 + i), n(2000 + i * 12.5), n(70), n(200.25), n(150)]),
      row([n(46028), n(300), n(10), n(30), n(20)]),
      row([n(46029), n(0), n(0), n(0), n(0)]),
      row([n('46030.75'), n('1.85E3'), n(61.5)]),
      row([s(7), n(9999)]),
    ]),
    'Scale Weight': sheet([
      row([s(0), s(5), s(6)]),
      row([n(46023), n(80.0), n(30)]),
      row([n(46023), n(80.4), n(30)]),
      row([n(46025), n(79.8), n(30)]),
      row([n(46026), n(0), n(30)]),
    ]),
    'Other': sheet([]),
  },
  strings: [
    '<t>Date</t>',
    '<t>Calories (kcal)</t>',
    '<t>Fat (g)</t>',
    '<r><t>Carbs</t></r><r><t xml:space="preserve"> (g)</t></r>',
    '<t><![CDATA[Protein (g)]]></t>',
    '<t>Weight (kg)</t>',
    '<t>Fat Percent</t>',
    '<t>Total &amp; r&#233;sum&#xE9;</t>',
  ],
);

/// Cells with positions and gaps, inline strings, other columns between, text
/// dates, days out of order, absolute sheet paths.
final macrofactorLb = workbook(
  {
    'Scale Weight': sheet([
      row([inline('A1', '<t>Date</t>'), inline('AB1', '<t>Weight (lbs)</t>')]),
      row([at('A2', 46060), at('AB2', 176.4)]),
      row([at('A3', 46059), at('AB3', 177)]),
      row([at('A4', 46061)]),
    ]),
    'Calories & Macros': sheet([
      row([
        inline('B1', '<t> DATE </t>'), inline('D1', '<t>Protein (g)</t>'), inline('E1', '<t>Alcohol (g)</t>'),
        inline('F1', '<r><t>Cal</t></r><r><t>ories</t></r>'), inline('H1', '<t>Carbs (g)</t>'), inline('I1', '<t>Fat (g)</t>'),
      ]),
      row([at('B2', 46062), at('D2', 120), at('F2', 1900), at('H2', 180), at('I2', 60)]),
      row([inline('B3', '<t>2026-02-08 07:30</t>'), at('F3', '2,150.5'), at('I3', 71)]),
      row([at('B4', 46060), at('D4', 118.75), at('F4', 2010), at('H4', 190)]),
    ]),
  },
  target: '/xl/worksheets/',
);

const nutrition =
    'Date,Meal,Calories,Fat (g),Saturated Fat,Carbohydrates (g),Protein (g),Note\n'
    '2026-02-01,Breakfast,500,20,5,50,30,\n'
    '2026-02-01,Dinner,900.1,30.2,10,80.3,60.4,"pasta, big"\n'
    '2026-02-02,Lunch,700,25,8,60,40,"two ""lines""\nof note"\n'
    '\n'
    '2026-02-03,Snacks,0,0,0,0,0,\n'
    '2026-02-05,Lunch,"1,250.5",.5,1,5.,+3,\n'
    '2026-02-04,Lunch,0x10,1,1,1,1,\n'
    '2026-02-06,Lunch,-20,1,1,1,1,\n'
    'TOTAL,,99999,,,,,\n'
    '2026-02-07,Lunch,640\n'
    '2026-02-08,Lunch,1.1e3,n/a,,1 2,-4,';
const measurements = 'Date,Weight\r\n2026-02-01,176.4\r\n2026-02-02,176.0\r\n2026-02-02 21:00,175.1\r\n2026-02-03,\r\n2026-02-04,0\r\n';
const usDates = 'date,calories,protein (g)\n02/03/2026,1800,120\n2/3/2026,200,10\n12/31/2025 08:00,2100,130\n';

class Export {
  const Export(this.name, this.parts, [this.text]);
  final String name;
  final Map<String, String> parts;
  final String? text;
  Uint8List get bytes => text == null ? zipOf(parts) : Uint8List.fromList(utf8.encode(text!));
}

final exports = [
  Export('macrofactor-kg.xlsx', macrofactorKg),
  Export('macrofactor-lb.xlsx', macrofactorLb),
  Export('macrofactor-weights-only.xlsx', workbook({'Scale Weight': macrofactorKg['xl/worksheets/sheet2.xml']!}, strings: [
    '<t>Date</t>', '', '', '', '', '<t>Weight (kg)</t>', '<t>Fat Percent</t>',
  ])),
  Export('no-sheets.xlsx', workbook({'Sheet1': sheet([])})),
  Export('no-carbs.xlsx', workbook({
    'Calories & Macros': sheet([row([inline('A1', '<t>Date</t>'), inline('B1', '<t>Calories (kcal)</t>'), inline('C1', '<t>Fat (g)</t>')])]),
  })),
  const Export('not-a-workbook.xlsx', {'hello.txt': 'hello'}),
  const Export('myfitnesspal.zip', {
    'Nutrition-Summary-2026.csv': nutrition,
    'Exercise-Summary-2026.csv': 'Date,Exercise,Minutes\n2026-02-01,Walk,30\n',
    'Measurement-Summary-2026.csv': measurements,
  }),
  const Export('myfitnesspal-nutrition.csv', {'myfitnesspal-nutrition.csv': nutrition}, nutrition),
  const Export('myfitnesspal-weights.csv', {'myfitnesspal-weights.csv': measurements}, measurements),
  const Export('myfitnesspal-us-dates.csv', {'myfitnesspal-us-dates.csv': usDates}, usDates),
  const Export('other.csv', {'other.csv': 'Date,Steps\n2026-02-01,9000\n'}, 'Date,Steps\n2026-02-01,9000\n'),
];

/// Kept as files too, for the app's own tests.
const kept = {'macrofactor-kg.xlsx', 'macrofactor-lb.xlsx', 'myfitnesspal.zip', 'myfitnesspal-nutrition.csv'};

Json dayJson(ImportedDay d) => {
  'date': d.localDate, 'kcal': d.kcal, 'protein_g': d.proteinG, 'carb_g': d.carbG, 'fat_g': d.fatG,
};

Json read(Export e) {
  if (kept.contains(e.name)) out(e.name).writeAsBytesSync(e.bytes);
  Json? result;
  String? error;
  try {
    final h = parseHistoryExport(e.name, e.bytes);
    result = {
      'source': h.source, 'unitKnown': h.weightUnitKnown,
      'days': [for (final d in h.days) dayJson(d)],
      'weights': [for (final w in h.weights) {'date': w.localDate, 'value': w.rawValue, 'kg': w.weightKg}],
    };
  } on UnsupportedImportException catch (x) {
    error = x.message;
  }
  return {'name': e.name, 'files': e.parts, 'result': result, 'error': error};
}

// ── What an import would add ──

/// [days] days from [start] with gaps and thin days, and an account that
/// already has some of them.
Future<Json> plan(int seed, String start, int days) => withDb((db) async {
  final random = Random(seed);
  final unit = seed.isEven ? 'kg' : 'lb';
  double kcal() => round(random.nextInt(6) == 0 ? 150 + random.nextDouble() * 1200 : 1700 + random.nextDouble() * 900, 1);
  final read = ImportedHistory(
    source: 'myfitnesspal',
    weightUnitKnown: false,
    days: [
      for (var i = 0; i < days; i++)
        if (random.nextInt(5) != 0)
          ImportedDay(shift(start, i), kcal: kcal(), proteinG: 100, carbG: 200, fatG: 60),
    ],
    weights: [
      for (var i = 0; i < days; i++)
        if (random.nextInt(3) != 0)
          () {
            final v = round((unit == 'lb' ? 180 : 82) + random.nextDouble() * 2, 1);
            return ImportedWeight(shift(start, i), v, rawValue: v);
          }(),
    ],
  );
  for (var i = -10; i < days; i++) {
    final date = shift(start, i);
    if (random.nextInt(3) == 0) {
      await insert(db, 'log_entries', {
        'id': 'l$i', 'local_date': date, 'meal': 'lunch', 'quantity': 1.0, 'kcal': kcal(),
        'protein_g': 1.0, 'carb_g': 1.0, 'fat_g': 1.0, 'created_at': stamp,
      });
    }
    if (random.nextInt(4) == 0) {
      await insert(db, 'weight_entries', {'id': 'w$i', 'local_date': date, 'weight_kg': 80.0, 'created_at': stamp});
    }
  }
  final p = await HistoryImporter(db, EngineOrchestrator(db)).plan(read.withWeightUnit(unit));
  return {
    'seed': seed, 'unit': unit, 'today': shift(start, days),
    'history': {
      'source': read.source, 'unit': null, 'days': [for (final d in read.days) dayJson(d)],
      'weights': [for (final w in read.weights) {'date': w.localDate, 'value': w.rawValue}],
    },
    'have': {'intakes': await db.logDao.dailyIntakeTotals(), 'weights': await db.weightDao.dailyAverages()},
    'plan': {
      'days': [for (final d in p.newDays) dayJson(d)],
      'weights': [for (final w in p.newWeights) {'date': w.localDate, 'kg': w.weightKg}],
      'skippedDays': p.skippedDays, 'skippedWeights': p.skippedWeights,
      'partial': [for (final d in p.likelyPartial) d.localDate], 'leftOut': 0,
    },
  };
});

// ── Backups ──

Future<void> insert(AppDatabase db, String table, Row row) => db.customInsert(
  'INSERT INTO "$table" (${row.keys.join(', ')}) VALUES (${List.filled(row.length, '?').join(', ')})',
  variables: [for (final v in row.values) Variable(v)],
);

/// Every table a backup holds, as SQLite stores it.
Future<Map<String, List<Row>>> dump(AppDatabase db) async => {
  for (final t in db.allTables)
    if (!localOnlyTables.contains(t.actualTableName))
      t.actualTableName: [
        for (final r in await db.customSelect('SELECT * FROM "${t.actualTableName}" ORDER BY rowid').get()) r.data,
      ],
};

Row food(String id, String name, String source, {int star = 0, Row more = const {}}) => {
  'id': id, 'name': name, 'serving_qty': 100.0, 'serving_unit': 'g', 'kcal_per_serving': 292.25,
  'protein_g': 2.4, 'carb_g': 2.8, 'fat_g': 30.1, 'source': source, 'is_favorite': star, ...more,
};

Future<void> seed(AppDatabase db) async {
  final random = Random(11);
  final rows = <(String, Row)>[
    ('user_profile', {
      'id': 'me', 'sex': 'female', 'birth_date': '1990-02-03', 'height_cm': 167.5,
      'activity_seed': 'lightly_active', 'unit_mass': 'lb', 'unit_energy': 'kj', 'created_at': stamp,
    }),
    ('foods', food('food-custom', 'Crème fraîche — 日本 🥣', 'custom', star: 1, more: {
      'brand': 'Brand "Q"', 'fiber_g': 0.0, 'saturated_fat_g': 19.5, 'trans_fat_g': 0.1,
      'cholesterol_mg': 105.0, 'sodium_mg': 32.123456789, 'sugar_g': 2.8,
    })),
    ('foods', food('food-off', 'Oat Drink', 'off', more: {'barcode': '0000000000017', 'serving_unit': 'ml'})),
    ('foods', food('food-import', 'Imported Soup', 'import')),
    ('foods', food('usda-1', 'Apples, raw', 'usda', star: 1)),
    ('foods', food('usda-2', 'Bananas, raw', 'usda')),
    ('foods', food('indb-1', 'Made-Up Dal', 'indb', star: 1, more: {'fiber_g': 3.5})),
    ('foods', food('indb-2', 'Made-Up Roti', 'indb')),
    ('food_servings', {'id': 'serving-1', 'food_id': 'food-custom', 'label': 'tub', 'base_amount': 200.0, 'sort_order': 0}),
    ('food_servings', {'id': 'serving-2', 'food_id': 'food-custom', 'label': 'spoon', 'base_amount': 12.5, 'sort_order': 1}),
    ('recipes', {
      'id': 'recipe-1', 'name': 'Oats', 'total_kcal': 389.5, 'total_protein_g': 16.9, 'total_carb_g': 66.3,
      'total_fat_g': 6.9, 'created_at': '2026-01-02T09:10:11.123456Z', 'servings': 2.0, 'total_weight_g': 450.0,
    }),
    ('recipe_items', {'id': 'item-1', 'recipe_id': 'recipe-1', 'food_id': 'food-off', 'quantity': 250.0}),
    ('recipe_items', {'id': 'item-2', 'recipe_id': 'recipe-1', 'food_id': 'usda-1', 'quantity': 80.0}),
    ('programs', {
      'id': 'program-0', 'goal_type': 'lose', 'rate_value': 0.5, 'rate_unit': 'mass_per_week', 'diet_style': 'keto',
      'protein_policy': 'g_per_kg_bodyweight', 'started_at': '2025-12-01T00:00:00.000Z', 'active': 0,
    }),
    ('programs', {
      'id': 'program-1', 'goal_type': 'lose', 'rate_value': 0.4, 'rate_unit': 'mass_per_week', 'diet_style': 'custom',
      'protein_policy': 'custom', 'custom_protein_pct': 30, 'custom_carb_pct': 40, 'custom_fat_pct': 30,
      'program_style': 'collaborative', 'macro_style': 'balanced', 'protein_level': 'high',
      'day_plan': '[{"kcalShare":1.0}]', 'calorie_floor': 'low', 'training': 'lifting', 'goal_id': 'goal-1',
      'started_at': stamp, 'active': 1,
    }),
    ('goals', {
      'id': 'goal-0', 'goal_type': 'maintain', 'start_date': '2025-12-01', 'rate_value': 0.0, 'status': 'ended',
      'created_at': '2025-12-01T00:00:00.000Z', 'ended_at': stamp,
    }),
    ('goals', {
      'id': 'goal-1', 'goal_type': 'lose', 'start_date': '2026-01-02', 'start_weight_kg': 82.0,
      'target_weight_kg': 75.0, 'rate_value': 0.4, 'created_at': stamp,
    }),
    ('targets', {
      'id': 'target-0', 'effective_date': '2025-12-01', 'kcal': 1900.0, 'protein_g': 140.0, 'carb_g': 20.0,
      'fat_g': 128.0, 'expenditure_estimate': 2350.5, 'generated_at': '2025-12-01T06:00:00.000Z', 'reason': 'initial',
    }),
    for (var w = 1; w <= 7; w++)
      ('targets', {
        'id': 'target-$w', 'effective_date': '2026-01-05', 'kcal': 1800.0 + w, 'protein_g': 140.0, 'carb_g': 160.5,
        'fat_g': 66.0, 'expenditure_estimate': 2350.5, 'generated_at': '2026-01-05T06:00:00.000Z',
        'reason': 'weekly_update', 'weekday': w,
      }),
    ('log_entries', {
      'id': 'entry-quick', 'local_date': '2026-01-03', 'meal': 'lunch', 'quantity': 1.0, 'kcal': 640.0,
      'protein_g': 30.0, 'carb_g': 70.0, 'fat_g': 25.0, 'created_at': '2026-01-03T12:00:00.123456Z',
      'logged_time': '12:00', 'serving_label': 'Lunch Out',
    }),
    ('log_entries', {
      'id': 'entry-recipe', 'local_date': '2026-01-03', 'meal': 'dinner', 'recipe_id': 'recipe-1', 'quantity': 1.5,
      'kcal': 292.125, 'protein_g': 12.675, 'carb_g': 49.725, 'fat_g': 5.175, 'health_uuid': 'health-1',
      'created_at': '2026-01-03T19:00:00.000Z',
    }),
    for (var i = 0; i < 60; i++)
      ('log_entries', {
        'id': 'entry-$i', 'local_date': shift('2026-01-04', i ~/ 3), 'meal': ['breakfast', 'lunch', 'dinner'][i % 3],
        'food_id': ['food-custom', 'food-off', 'usda-1', 'indb-1'][i % 4], 'quantity': 150.0,
        'kcal': 400 + random.nextDouble() * 500, 'protein_g': random.nextDouble() * 50,
        'carb_g': random.nextDouble() * 80, 'fat_g': random.nextDouble() * 30, 'created_at': stamp,
        'logged_time': '${8 + i % 3 * 5}:30'.padLeft(5, '0'), 'serving_label': 'g', 'serving_amount': 150.0,
      }),
    for (var i = 0; i < 20; i++)
      ('weight_entries', {
        'id': 'weight-$i', 'local_date': shift('2026-01-03', i), 'weight_kg': 82 - i * 0.05 + random.nextDouble() / 3,
        'source': i.isEven ? 'manual' : 'health', 'health_uuid': i.isEven ? null : 'health-w$i', 'created_at': stamp,
      }),
    ('body_metric_entries', {'id': 'metric-1', 'local_date': '2026-01-04', 'metric': 'waist', 'value': 81.5, 'created_at': stamp}),
    ('engine_state_table', {'id': 'engine', 'payload': '{"trendWeightKg":81.2}', 'updated_at': stamp}),
    // Never in a backup.
    ('progress_photos', {
      'id': 'photo-1', 'local_date': '2026-01-04', 'view': 'front', 'file_name': 'photo-1.jpg', 'width': 3,
      'height': 4, 'created_at': stamp,
    }),
    for (final e in {
      'partial_days': '["2026-01-06"]', 'targets_update_dow': '2', 'food_regions': '["us","in"]',
      'body_metrics_pinned': '["waist"]', 'body_metrics_visible': '["waist","neck"]', 'insights_range': 'threeMonths',
      'usda_imported': 'true', 'indb_enabled': 'true', 'backup_provider': 'local', 'backup_auto': 'false',
      'reminder_daily': 'true',
    }.entries)
      ('app_meta', {'key': e.key, 'value': e.value}),
  ];
  for (final (table, row) in rows) {
    await insert(db, table, row);
  }
}

BackupService service(AppDatabase db) =>
    BackupService(db, appVersion: '1.0.0', clock: () => DateTime.utc(2026, 1, 30, 7, 8, 9));

Future<void> main() async {
  TestWidgetsFlutterBinding.ensureInitialized();
  Directory('switch').createSync();

  test('writes the exports and what the app reads in them', () async {
    out('history.json').writeAsStringSync(jsonEncode({
      'source': Platform.environment['SOURCE'],
      'reads': [for (final e in exports) read(e)],
      'plans': [await plan(1, '2025-12-20', 45), await plan(2, '2026-02-20', 60), await plan(3, '2024-02-25', 9)],
    }));
  });

  test('writes a backup: gzip, plain, with a password, and its rows', () async {
    final gz = await withDb((db) async {
      await seed(db);
      return service(db).buildSnapshot();
    });
    final kept = out('old-app.json.gz.enc');
    // Encrypting takes a random salt and nonce: one that still opens to the same backup stays.
    var same = false;
    if (kept.existsSync()) {
      try {
        final clear = await const BackupEncryptor().decrypt(kept.readAsBytesSync(), testPassword);
        same = base64.encode(clear) == base64.encode(gz);
      } on Exception {
        same = false;
      }
    }
    if (!same) kept.writeAsBytesSync(await const BackupEncryptor().encrypt(gz, testPassword));
    out('old-app.json.gz').writeAsBytesSync(gz);
    out('old-app.json').writeAsBytesSync(gzip.decode(gz));
    // The rows as the app has them after restoring its own file.
    await withDb((db) async {
      await service(db).restoreBytes(kept.readAsBytesSync(), passphrase: testPassword);
      out('old-app-rows.json').writeAsStringSync(jsonEncode(await dump(db)));
    });
  });

  final fromNewApp = out('from-new-app.json.gz');
  test('restores the new app’s export, every row', () async {
    final bytes = fromNewApp.readAsBytesSync();
    final file = SnapshotSerializer.decode(bytes);
    await withDb((db) async {
      await service(db).restoreBytes(bytes);
      final restored = await dump(db);
      final tables = file['tables'] as Json;
      expect(tables.keys.toSet(), restored.keys.toSet());
      for (final t in db.allTables) {
        final name = t.actualTableName;
        if (localOnlyTables.contains(name)) continue;
        final columns = {for (final c in t.$columns) c.name};
        final rows = [for (final r in tables[name] as List) Map.of(r as Json)];
        for (final r in rows) {
          // Columns only the new app has.
          final extra = r.keys.toSet().difference(columns);
          expect(extra.difference({'archived', 'nutrients'}), isEmpty, reason: name);
          extra.forEach(r.remove);
          expect(r.keys.toSet(), columns, reason: name);
        }
        expect(restored[name], rows, reason: name);
        // And the app can read them as its own types.
        expect(await db.select(t).get(), hasLength(rows.length), reason: name);
      }
    });
  }, skip: fromNewApp.existsSync() ? false : 'no from-new-app.json.gz yet');
}
