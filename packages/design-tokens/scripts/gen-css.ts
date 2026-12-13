// Writes the web app's CSS custom properties from the tokens.
import { writeFileSync } from 'node:fs';
import { toCss } from '../src/index.ts';

const out = new URL('../../../apps/web/src/tokens.css', import.meta.url);
writeFileSync(out, toCss());
console.log(`wrote ${out.pathname}`);
