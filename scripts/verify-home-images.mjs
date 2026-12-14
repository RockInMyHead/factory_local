import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';
const html = await readFile('dist/index.html', 'utf8');
assert.ok(!html.includes('/src/assets/'), 'Unresolved source assets in prerendered HTML');
const css = await readFile('src/pages/Home.css', 'utf8');
assert.match(css, /home-hero-warehouse\.webp/, 'Hero must use optimized WebP');
for (const name of ['home-ecosystem-visual', 'home-positioning-station', 'home-wearable-tracker', 'home-warehouse-map']) {
  assert.ok(!new RegExp(`${name}-[^" ]+\\.png`).test(html), `Old PNG still referenced: ${name}`);
  assert.match(html, new RegExp(`${name}[^" ]*\\.webp`), `Missing WebP: ${name}`);
  const image = [...html.matchAll(/<img\b[^>]+>/g)].find(match => match[0].includes(name))?.[0];
  assert.ok(image?.includes('width=') && image.includes('height=') && /srcSet=|srcset=/.test(image), `Missing dimensions or responsive candidates: ${name}`);
}
for (const match of html.matchAll(/(?:srcSet|srcset)="([^"]+)"/g)) {
  for (const candidate of match[1].split(',')) {
    const path = candidate.trim().split(/\s+/)[0];
    if (path.startsWith('/assets/')) await stat(`dist${path}`);
  }
}
console.log('Home WebP images, dimensions and prerendered srcset verified');
