// Writes fixtures/foods/{search,rules}.json from fixtures/foods/inputs.json,
// using the Flutter app's own code. Run it with scripts/gen-food-fixtures.sh,
// which puts it into a copy of that app; it isn't part of this repo's tests.
import 'dart:convert';
import 'dart:io';

import 'package:drift/drift.dart' hide isNull, isNotNull;
import 'package:drift/native.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:macro_tracker/core/db/app_database.dart';
import 'package:macro_tracker/core/db/database_provider.dart';
import 'package:macro_tracker/core/db/usda_importer.dart';
import 'package:macro_tracker/core/foods/food_emoji.dart';
import 'package:macro_tracker/core/foods/food_lookup_client.dart';
import 'package:macro_tracker/core/foods/off_food_lookup_client.dart';
import 'package:macro_tracker/core/foods/search_query.dart';
import 'package:macro_tracker/core/foods/serving_units.dart';
import 'package:macro_tracker/features/foods/foods_provider.dart';

typedef Json = Map<String, dynamic>;

final Json inputs =
    jsonDecode(File('food-fixtures/inputs.json').readAsStringSync()) as Json;

void write(String name, Object value) =>
    File('food-fixtures/$name').writeAsStringSync('${jsonEncode(value)}\n');

/// The app's search over [db], as the Log Food screen runs it.
class Search {
  Search(this.db)
    : _c = ProviderContainer(
        overrides: [appDatabaseProvider.overrideWithValue(db)],
      );
  final AppDatabase db;
  final ProviderContainer _c;

  Future<({List<String> names, String? corrected})> call(String q) async {
    final sub = _c.listen(foodsSearchProvider(q), (_, _) {});
    final r = await _c.read(foodsSearchProvider(q).future);
    sub.close();
    return (
      names: [for (final f in r.foods) f.name],
      corrected: r.correctedQuery,
    );
  }

  Future<void> close() async {
    _c.dispose();
    await db.close();
  }
}

Future<void> addFood(AppDatabase db, int i, String name, String? brand, bool favorite) =>
    db.foodsDao.insertFood(
      FoodsCompanion.insert(
        id: 'extra-$i',
        name: name,
        brand: Value(brand),
        servingQty: 100,
        servingUnit: 'g',
        kcalPerServing: 100,
        proteinG: 1,
        carbG: 1,
        fatG: 1,
        source: 'custom',
        isFavorite: Value(favorite ? 1 : 0),
      ),
    );

Json servingJson(({String label, double baseAmount}) s) => {
  'label': s.label,
  'base_amount': s.baseAmount,
};

Json foodJson(FoodLookupResult r) => {
  'name': r.name,
  'brand': r.brand,
  'barcode': r.barcode,
  'serving_qty': 100,
  'serving_unit': r.baseUnit,
  'kcal_per_serving': r.kcalPer100g,
  'protein_g': r.proteinPer100g,
  'carb_g': r.carbPer100g,
  'fat_g': r.fatPer100g,
  'fiber_g': r.fiberPer100g,
  'saturated_fat_g': r.saturatedFatPer100g,
  'trans_fat_g': r.transFatPer100g,
  'cholesterol_mg': r.cholesterolMgPer100g,
  'sodium_mg': r.sodiumMgPer100g,
  'sugar_g': r.sugarPer100g,
  'servings': [for (final s in r.servings) servingJson(s)],
};

http.Response jsonResponse(Object? body, [int status = 200]) =>
    http.Response.bytes(utf8.encode(jsonEncode(body)), status);

void main() {
  test('search', () async {
    final full = Search(AppDatabase(NativeDatabase.memory()));
    await UsdaImporter(full.db)
        .importFromFile('/workspace/assets/usda_foods.sqlite')
        .drain<void>();
    final extras = (inputs['extra_foods'] as List).cast<Json>();
    for (final (i, f) in extras.indexed) {
      await addFood(full.db, i, f['name'] as String, f['brand'] as String?, false);
    }
    for (final name in (inputs['favorites'] as List).cast<String>()) {
      final n = await (full.db.update(full.db.foods)
            ..where((f) => f.name.equals(name)))
          .write(const FoodsCompanion(isFavorite: Value(1)));
      expect(n, 1, reason: name);
    }

    final all = await full.db.select(full.db.foods).get();
    final lower = [for (final f in all) f.name.toLowerCase()];
    final wordsOf = [
      for (final n in lower) n.split(RegExp('[^a-z]+')).where((w) => w.length >= 3).toSet(),
    ];
    // Where each vocabulary word first appears: which of two equally close
    // words a typo becomes depends on that order.
    final firstWithWord = <String, int>{};
    for (final (i, words) in wordsOf.indexed) {
      for (final w in words) {
        firstWithWord.putIfAbsent(w, () => i);
      }
    }
    final indexOf = {for (final (i, f) in all.indexed) f.name: i};

    final keep = <int>{for (final (i, f) in all.indexed) if (f.source == 'custom') i};
    final cases = <({String q, List<String> names, String? corrected})>[];
    for (final q in (inputs['queries'] as List).cast<String>()) {
      final r = await full(q);
      cases.add((q: q, names: r.names, corrected: r.corrected));
      keep.addAll(r.names.map((n) => indexOf[n]!));
      // Near misses: foods that hold one of the words (as any substring) but
      // weren't in the answer, the shortest first since those would rank high.
      for (final alts in SearchQuery.parse(r.corrected ?? q).terms) {
        for (final alt in alts) {
          final text = alt.replaceAll('*', '');
          final near = [
            for (final (i, n) in lower.indexed)
              if (n.contains(text) && !r.names.contains(all[i].name)) i,
          ]..sort((a, b) => lower[a].length.compareTo(lower[b].length));
          keep.addAll(near.take(2));
        }
      }
      if (r.corrected != null || r.names.isEmpty) {
        // Every word the typo could have become, and the words that are fine.
        for (final w in SearchQuery.parse(q).text.split(' ')) {
          for (final e in firstWithWord.entries) {
            if (e.key == w || closestWord(w, [e.key]) != null) keep.add(e.value);
          }
        }
      }
    }

    final rows = [for (final i in keep.toList()..sort()) all[i]];
    final small = Search(AppDatabase(NativeDatabase.memory()));
    for (final (i, f) in rows.indexed) {
      await addFood(small.db, i, f.name, f.brand, f.isFavorite == 1);
    }
    final position = {for (final (i, f) in rows.indexed) f.name: i};
    // The kept rows must give the whole file's answers.
    for (final c in cases) {
      final r = await small(c.q);
      expect(r.names, c.names, reason: c.q);
      expect(r.corrected, c.corrected, reason: c.q);
    }

    write('search.json', {
      'foods': [
        for (final f in rows)
          {
            'name': f.name,
            if (f.brand != null) 'brand': f.brand,
            if (f.isFavorite == 1) 'is_favorite': 1,
          },
      ],
      'cases': [
        for (final c in cases)
          {
            'q': c.q,
            'corrected': ?c.corrected,
            'found': [for (final n in c.names) position[n]],
          },
      ],
    });

    // A one-off comparison over the whole file, never committed.
    final more = File('food-fixtures/more-queries.json');
    if (more.existsSync()) {
      final out = <Json>[];
      for (final q in (jsonDecode(more.readAsStringSync()) as List).cast<String>()) {
        final r = await full(q);
        out.add({
          'q': q,
          'corrected': ?r.corrected,
          'found': [for (final n in r.names) indexOf[n]],
        });
      }
      write('more-search.json', {
        'foods': [
          for (final f in all)
            {'name': f.name, 'brand': f.brand, 'is_favorite': f.isFavorite},
        ],
        'cases': out,
      });
    }
    await full.close();
    await small.close();
  }, timeout: Timeout.none);

  test('rules', () async {
    OffFoodLookupClient.retryDelay = Duration.zero;

    final products = <Json>[];
    for (final p in (inputs['products'] as List).cast<Json>()) {
      final client = OffFoodLookupClient(
        client: MockClient((_) async => jsonResponse(p['answer'])),
      );
      Json out;
      try {
        out = {'food': foodJson(await client.lookupBarcode('123'))};
      } on FoodNotFoundException {
        out = {'error': 'not_found'};
      } catch (_) {
        out = {'error': 'failed'};
      }
      products.add({'case': p['case'], ...out});
    }

    final searches = <Json>[];
    for (final s in (inputs['off_searches'] as List).cast<Json>()) {
      final r = await OffFoodLookupClient(
        client: MockClient((_) async => jsonResponse(s['answer'])),
      ).searchText('x', limit: s['limit'] as int);
      searches.add({
        'case': s['case'],
        'found': [for (final f in r) foodJson(f)],
      });
    }

    // The addresses asked for, first of the fast search, then (when that
    // fails) of the country sites.
    final requests = <Json>[];
    for (final r in (inputs['off_requests'] as List).cast<Json>()) {
      final urls = <String>[];
      await OffFoodLookupClient(
        client: MockClient((q) async {
          urls.add('${q.url}');
          return q.url.host.startsWith('search.')
              ? http.Response('busy', 503)
              : jsonResponse({'products': <Object>[]});
        }),
      ).searchText(r['q'] as String, regions: (r['regions'] as List).cast());
      requests.add({...r, 'search': urls.first, 'fallback': urls.sublist(1)});
    }
    final barcodes = <Json>[];
    for (final code in (inputs['barcodes'] as List).cast<String>()) {
      late String url;
      try {
        await OffFoodLookupClient(
          client: MockClient((q) async {
            url = '${q.url}';
            return http.Response('', 404);
          }),
        ).lookupBarcode(code);
      } on FoodNotFoundException {
        // Only the address matters here.
      }
      barcodes.add({'code': code, 'url': url});
    }

    final regions = <Json>[];
    for (final m in (inputs['regions'] as List).cast<Json>()) {
      final db = AppDatabase(NativeDatabase.memory());
      for (final e in m.entries) {
        await db.coachDao.setMeta(e.key, e.value as String);
      }
      final c = ProviderContainer(
        overrides: [appDatabaseProvider.overrideWithValue(db)],
      );
      regions.add({
        'meta': m,
        'regions': await c.read(foodRegionsProvider.future),
      });
      c.dispose();
      await db.close();
    }

    double? d(Object? v) => (v as num?)?.toDouble();
    write('rules.json', {
      'products': products,
      'off_searches': searches,
      'off_requests': requests,
      'barcodes': barcodes,
      'regions': regions,
      'label_servings': [
        for (final s in (inputs['label_servings'] as List).cast<List<dynamic>>())
          {
            'text': s[0],
            'qty': s[1],
            'serving': switch (parseLabelServing(s[0] as String?, d(s[1]))) {
              final r? => servingJson(r),
              null => null,
            },
          },
      ],
      'quantities': [
        for (final t in (inputs['quantities'] as List).cast<String>())
          {
            'text': t,
            'quantity': switch (parseMetricQuantity(t)) {
              final r? => {'amount': r.amount, 'unit': r.unit},
              null => null,
            },
          },
      ],
      'serving_options': [
        for (final o in (inputs['serving_options'] as List).cast<Json>())
          {
            ...o,
            'options': [
              for (final s in servingOptions(
                baseUnit: o['base_unit'] as String,
                named: [
                  for (final n in (o['named'] as List).cast<Json>())
                    (label: n['label'] as String, baseAmount: d(n['base_amount'])!),
                ],
              ))
                {
                  'label': s.label,
                  'base_amount': s.baseAmount,
                  'named': s.named,
                  'text': s.describe(o['base_unit'] as String),
                  'default_amount': defaultAmount(s, 100),
                },
            ],
          },
      ],
      'formatted_amounts': [
        for (final v in inputs['formatted_amounts'] as List)
          [v, formatAmount(d(v)!)],
      ],
      'amounts': [
        for (final t in (inputs['amounts'] as List).cast<String>())
          [t, parseAmount(t)],
      ],
      'emoji': [
        for (final n in (inputs['emoji'] as List).cast<String>())
          [n, foodEmoji(n)],
      ],
    });
  });
}
