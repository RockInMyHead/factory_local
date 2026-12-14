import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const base = new URL(process.argv[2] || 'https://open-factory.ru');
const canonicalOrigin = 'https://open-factory.ru';
const pages = JSON.parse(await readFile(new URL('../seo-pages.json', import.meta.url), 'utf8'));
const required = JSON.parse(await readFile(new URL('./seo-required-pages.json', import.meta.url), 'utf8'));

async function get(path) {
  const response = await fetch(new URL(path, base), { redirect: 'manual', signal: AbortSignal.timeout(20000), headers: { 'Cache-Control': 'no-cache' } });
  return { response, html: await response.text() };
}

for (const path of required) assert.ok(pages.some(page => page.path === path && page.indexable), `Required SEO page removed: ${path}`);
const { response: sitemapResponse, html: sitemap } = await get('/sitemap.xml');
assert.equal(sitemapResponse.status, 200, 'Sitemap must return 200');
const { response: homeResponse, html: home } = await get('/');
assert.equal(homeResponse.status, 200, 'Home must return 200');
for (const path of required.filter(path => path.startsWith('/solutions/') || path === '/guides/addressed-storage-start')) assert.ok(home.includes(`href="${path}"`), `Home missing SEO link: ${path}`);
for (const path of required.filter(path => path.startsWith('/guides/'))) assert.ok(home.includes(`href="${path}"`), `Home missing practical guide link: ${path}`);

for (const page of pages.filter(entry => entry.indexable)) {
  const { response, html } = await get(page.path);
  assert.equal(response.status, 200, `${page.path}: expected 200`);
  assert.ok(!(response.headers.get('x-robots-tag') || '').includes('noindex'), `${page.path}: noindex header`);
  assert.match(response.headers.get('content-type') || '', /text\/html/, `${page.path}: expected HTML`);
  assert.ok(html.includes(`<title>${page.title}</title>`), `${page.path}: incorrect title`);
  assert.ok(html.includes(`name="description" content="${page.description}"`), `${page.path}: incorrect description`);
  assert.ok(html.includes(`rel="canonical" href="${canonicalOrigin}${page.path}"`), `${page.path}: incorrect canonical`);
  assert.equal((html.match(/<h1\b/g) || []).length, 1, `${page.path}: expected one prerendered H1`);
  assert.ok(sitemap.includes(`<loc>${canonicalOrigin}${page.path}</loc>`), `${page.path}: absent from sitemap`);
  if (page.imageAsset) {
    const imageBase = page.imageAsset.replace(/\.webp$/, '');
    assert.ok(html.includes(`property="og:image" content="${canonicalOrigin}/assets/${imageBase}-`), `${page.path}: missing social preview`);
    assert.ok(html.includes('name="twitter:card" content="summary_large_image"'), `${page.path}: missing large social preview`);
  }
  if (required.includes(page.path)) {
    assert.ok(html.includes('application/ld+json'), `${page.path}: missing structured content`);
    assert.match(html, /src="(?:\/assets\/seo-|\/media\/warehouse\/)[^"]+\.webp"/, `${page.path}: missing image`);
  }
  console.log(`OK ${page.path}`);
}
const { response: missing } = await get('/__seo_probe_missing_page_7f394bc');
assert.equal(missing.status, 404, 'Unknown URL must return 404');
for (const path of ['/login', '/app', '/admin']) {
  const { response } = await get(path);
  assert.match(response.headers.get('x-robots-tag') || '', /noindex/i, `${path}: missing server noindex`);
}
console.log('SEO live verification passed: pages, sitemap, links, 404 and private routes');
