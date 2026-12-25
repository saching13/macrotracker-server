import { defineConfig } from 'drizzle-kit';

// The photos' own database (src/photos/db): `pnpm gen:migration:photos --name …`, as drizzle.config.ts
// has the diary's.
export default defineConfig({
  dialect: 'sqlite',
  driver: 'expo',
  schema: './src/photos/db/schema.ts',
  out: './src/photos/db/migrations',
});
