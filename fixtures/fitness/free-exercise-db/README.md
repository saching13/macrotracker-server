# free-exercise-db

`exercises.json` is `dist/exercises.json` from
[yuhonas/free-exercise-db](https://github.com/yuhonas/free-exercise-db), unmodified.

- Commit: `583f22e9361376e76762d4bb95129254717a6cb5`
- SHA-256: `11a126919fd0778c7fc9b696ecee9f003876bd854f830d9def5fe02727884755`
- License: public domain ([The Unlicense](UNLICENSE)), the data and the images alike.

`apps/api/scripts/gen-fit-catalog.ts` maps it onto our (Hevy's) exercise types, equipment and muscle groups, adds
aliases, and writes the `fit_catalog` seed migration. To update the catalog, replace `exercises.json`, update this file,
then add a new migration (never edit an applied one):

```sh
make gen-migration NAME=fit_catalog_vN CUSTOM=1
docker compose -p mt-test --env-file .env.test run --rm node \
  sh -c 'cd apps/api && pnpm exec tsx --conditions=development scripts/gen-fit-catalog.ts drizzle/<that migration>.sql'
```

The migration replaces the whole catalog, so it can be re-generated from any later version.

## Images

The repository has a start and an end position JPEG for most exercises (`exercises/<id>/0.jpg` and `1.jpg`, named in
`exercises.json`'s `images`): 1,746 files for 873 exercises, 98.7 MB at this commit. They are not committed here.
`media-manifest.json` lists each one (path, the repository's sha256 and size, the stored sha256 and size after
metadata stripping, type, width and height); the seed migration lists them on each catalog exercise, and
`make catalog-media` downloads the commit's tarball and stores the files that match the manifest in the
`fit-catalog-media` volume (see docs/fitness-server-plan.md, "Exercise media"). After changing the commit, update
`FREE_EXERCISE_DB` in `apps/api/scripts/catalog-media-lib.ts`, run `make catalog-media-manifest`, and generate a new
catalog migration as above.
