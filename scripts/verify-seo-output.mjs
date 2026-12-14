import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

const origin = 'https://open-factory.ru';
const pages = JSON.parse(await readFile('seo-pages.json', 'utf8'));
const publicPages = pages.filter((page) => page.indexable);
const requiredPaths = JSON.parse(await readFile('scripts/seo-required-pages.json', 'utf8'));
for (const path of requiredPaths) {
  assert.ok(publicPages.some(page => page.path === path), `Required SEO page removed: ${path}`);
}
const sitemap = await readFile('dist/sitemap.xml', 'utf8');

assert.equal(new Set(publicPages.map((page) => page.path)).size, publicPages.length, 'Duplicate public SEO paths');
assert.equal(new Set(publicPages.map((page) => page.title)).size, publicPages.length, 'Duplicate page titles');
assert.equal(new Set(publicPages.map((page) => page.description)).size, publicPages.length, 'Duplicate descriptions');

for (const page of publicPages) {
  const htmlPath = page.path === '/' ? 'dist/index.html' : join('dist', page.path.slice(1), 'index.html');
  const html = await readFile(htmlPath, 'utf8');
  const canonical = `${origin}${page.path}`;
  assert.match(html, /<div id="root">[\s\S]+<\/div>/, `${page.path}: missing prerendered content`);
  assert.ok(html.includes(`<title>${page.title}</title>`), `${page.path}: title mismatch`);
  assert.ok(html.includes(`content="${page.description}"`), `${page.path}: description mismatch`);
  assert.ok(html.includes(`<link rel="canonical" href="${canonical}" />`), `${page.path}: canonical mismatch`);
  assert.equal((html.match(/<h1\b/g) ?? []).length, 1, `${page.path}: expected exactly one H1`);
  if (page.path.startsWith('/solutions/') || page.path.startsWith('/guides/')) {
    const schemas = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map(match => JSON.parse(match[1]));
    const breadcrumb = schemas.find(schema => schema['@type'] === 'BreadcrumbList');
    assert.equal(breadcrumb?.itemListElement.at(-1)?.item, canonical, `${page.path}: missing breadcrumb`);
    assert.ok(!html.includes('warehouse-solution__grid'), `${page.path}: obsolete illustration`);
    const images = [...html.matchAll(/src="((?:\/assets\/seo-|\/media\/warehouse\/)[^"]+\.webp)"/g)];
    assert.ok(images.length >= 1, `${page.path}: missing page image`);
    for (const image of images) await readFile(join('dist', image[1].slice(1)));
    if (page.imageAsset) {
      assert.match(html, /property="og:image" content="https:\/\/open-factory.ru\/assets\/seo-[^"]+\.webp"/, `${page.path}: missing social image`);
      assert.ok(html.includes('name="twitter:card" content="summary_large_image"'), `${page.path}: missing large preview`);
    }
    for (const [, target] of html.matchAll(/href="(\/(?:solutions|guides)\/[^"#]+)"/g)) {
      assert.ok(publicPages.some(entry => entry.path === target), `${page.path}: unknown internal link ${target}`);
    }
    for (const [, target] of html.matchAll(/href="#([^"]+)"/g)) {
      assert.ok(html.includes(`id="${target}"`), `${page.path}: broken section link #${target}`);
    }
    for (const [, target] of html.matchAll(/href="(\/downloads\/warehouse-[^"]+)"/g)) await readFile(join('dist', target.slice(1)));
    if (['/solutions/addressed-storage', '/solutions/warehouse-product-search', '/solutions/3d-warehouse-plan'].includes(page.path)) {
      assert.equal((html.match(/<video\b/g) ?? []).length, 1, `${page.path}: missing operation video`);
      const media = [...html.matchAll(/(?:src|poster)="(\/media\/warehouse\/[^"?#]+)"/g)];
      assert.ok(media.some(([, path]) => path.endsWith('.mp4')), `${page.path}: missing video source`);
      assert.ok(media.some(([, path]) => path.endsWith('.vtt')), `${page.path}: missing captions`);
      for (const [, path] of media) await readFile(join('dist', path.slice(1)));
      assert.ok(html.includes('preload="none"'), `${page.path}: video should not preload`);
    }
  }
  if (page.path === '/solutions/employee-tracking') {
    assert.ok(html.includes('id="tracker-demo"'), 'Tracking page missing interactive example');
    assert.ok(html.includes('aria-label="Режим примера"'), 'Tracking page missing mode controls');
    assert.ok(html.includes('искусственные координаты'), 'Tracking example must be labeled');
    assert.ok(html.includes('Оборудование и точность'), 'Tracking page missing equipment limits');
    await readFile('dist/downloads/warehouse-tracker-pilot-checklist.txt');
  }
  assert.ok(sitemap.includes(`<loc>${canonical}</loc>`), `${page.path}: missing from sitemap`);
}

assert.equal((sitemap.match(/<loc>/g) ?? []).length, publicPages.length, 'Sitemap contains unexpected URLs');
const home = await readFile('dist/index.html', 'utf8');
const homeSchemas = [...home.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map(match => JSON.parse(match[1]));
const homeGraph = homeSchemas.flatMap(schema => schema['@graph'] ?? [schema]);
const organization = homeGraph.find(schema => schema['@type'] === 'Organization');
const website = homeGraph.find(schema => schema['@type'] === 'WebSite');
assert.equal(organization?.url, `${origin}/`, 'Home missing Organization URL');
assert.equal(organization?.logo, `${origin}/open-factory-logo.jpg`, 'Home missing public Organization logo');
assert.equal(website?.name, 'Open Factory', 'Home missing WebSite name');
assert.equal(website?.publisher?.['@id'], organization?.['@id'], 'WebSite publisher does not match Organization');
await readFile('dist/open-factory-logo.jpg');
for (const path of requiredPaths.filter(path => path.startsWith('/solutions/') || path === '/guides/addressed-storage-start')) assert.ok(home.includes(`href="${path}"`), `Home missing SEO link: ${path}`);
for (const path of requiredPaths.filter(path => path.startsWith('/guides/'))) assert.ok(home.includes(`href="${path}"`), `Home missing practical guide link: ${path}`);
for (const path of requiredPaths.filter(path => path.startsWith('/guides/'))) {
  const landing = await readFile('dist/solutions/addressed-storage/index.html', 'utf8');
  assert.ok(landing.includes(`href="${path}"`), `Guide missing link from product page: ${path}`);
}
for (const [solution, guide] of [['addressed-storage','addressed-storage-start'], ['warehouse-product-search','find-product-address-qr'], ['3d-warehouse-plan','warehouse-plan']]) {
  const landing = await readFile(`dist/solutions/${solution}/index.html`, 'utf8');
  assert.ok(landing.includes(`href="/guides/${guide}"`), `${solution}: missing contextual guide`);
}
console.log(`SEO output verified: ${publicPages.length} public pages`);
