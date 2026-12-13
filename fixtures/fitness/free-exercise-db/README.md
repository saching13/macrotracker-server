# free-exercise-db

`exercises.json` is `dist/exercises.json` from
[yuhonas/free-exercise-db](https://github.com/yuhonas/free-exercise-db), unmodified.

- Commit: `583f22e9361376e76762d4bb95129254717a6cb5`
- SHA-256: `11a126919fd0778c7fc9b696ecee9f003876bd854f830d9def5fe02727884755`
- License: public domain ([The Unlicense](UNLICENSE)). Only the data is used; the images are not.

`apps/api/scripts/gen-fit-catalog.ts` maps it onto our (Hevy's) exercise types, equipment and muscle groups, adds
aliases, and writes the `fit_catalog` seed migration. To update the catalog, replace `exercises.json`, update this file,
then add a new migration (never edit an applied one):

```sh
make gen-migration NAME=fit_catalog_vN CUSTOM=1
docker compose -p mt-test --env-file .env.test run --rm node \
  sh -c 'cd apps/api && pnpm exec tsx scripts/gen-fit-catalog.ts drizzle/<that migration>.sql'
```

The migration replaces the whole catalog, so it can be re-generated from any later version.
