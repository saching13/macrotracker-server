import { defineConfig } from 'drizzle-kit';

// The phone's SQLite schema. `pnpm gen:migration --name …` (here, in the node container) writes the
// migrations and the `migrations.js` bundle the app imports (driver: expo).
export default defineConfig({
  dialect: 'sqlite',
  driver: 'expo',
  schema: './src/db/schema.ts',
  out: './src/db/migrations',
});
