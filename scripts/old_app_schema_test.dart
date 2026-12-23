// Writes fixtures/old-app/schema.sql: the database the Flutter app makes on a
// new phone, as SQL. Run it with scripts/gen-old-app-schema.sh, which puts it
// into a copy of that app; it isn't part of this repo's tests.
import 'dart:io';

import 'package:drift/native.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:macro_tracker/core/db/app_database.dart';

void main() {
  test('schema', () async {
    final db = AppDatabase(NativeDatabase.memory());
    final version = await db.customSelect('PRAGMA user_version').getSingle();
    final made = await db
        .customSelect(
          "SELECT sql FROM sqlite_master WHERE sql IS NOT NULL "
          "AND name NOT LIKE 'sqlite_%' ORDER BY type, name",
        )
        .get();
    File('old-app-schema.sql').writeAsStringSync(
      [
        for (final r in made) '${r.read<String>('sql').replaceAll(RegExp(r';\s*$'), '')};',
        'INSERT INTO sync_control (id) VALUES (1);',
        'PRAGMA user_version = ${version.read<int>('user_version')};',
        '',
      ].join('\n'),
    );
    await db.close();
  });
}
