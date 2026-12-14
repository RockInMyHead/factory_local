import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { createServer } from 'vite';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { StaticRouter } from 'react-router-dom/server.js';

const origin = 'https://open-factory.ru';
const root = process.cwd();
const dist = join(root, 'dist');
const pages = JSON.parse(await readFile(join(root, 'seo-pages.json'), 'utf8'));
const template = await readFile(join(dist, 'index.html'), 'utf8');
const manifest = JSON.parse(await readFile(join(dist, '.vite', 'manifest.json'), 'utf8'));
const modules = {
  '/': '/src/pages/Home.tsx',
  '/pricing': '/src/pages/PublicPricing.tsx',
  '/demo': '/src/pages/DemoSeo.tsx',
  '/solutions/employee-tracking': '/src/pages/TrackerSolution.tsx',
  '/solutions/addressed-storage': '/src/pages/WarehouseSolution.tsx',
  '/solutions/warehouse-product-search': '/src/pages/WarehouseSolution.tsx',
  '/solutions/3d-warehouse-plan': '/src/pages/WarehouseSolution.tsx',
  '/guides/addressed-storage-start': '/src/pages/WarehouseStorageGuide.tsx',
  '/guides/warehouse-plan': '/src/pages/WarehouseArticles.tsx',
  '/guides/warehouse-labeling': '/src/pages/WarehouseArticles.tsx',
  '/guides/find-product-address-qr': '/src/pages/WarehouseArticles.tsx',
  '/guides/warehouse-map-or-wms': '/src/pages/WarehouseArticles.tsx',
  '/guides/pallet-accounting': '/src/pages/WarehouseArticles.tsx',
  '/guides/warehouse-movement-log': '/src/pages/WarehouseArticles.tsx',
  '/cookies': '/src/pages/CookiePolicy.tsx',
  '/legal/terms': '/src/pages/UserAgreement.tsx',
  '/legal/privacy': '/src/pages/PrivacyPolicy.tsx',
  '/legal/personal-data': '/src/pages/PersonalDataConsent.tsx',
};

const escapeXml = (value) => value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const replaceTag = (html, pattern, value) => {
  if (!pattern.test(html)) throw new Error(`SEO template is missing ${pattern}`);
  return html.replace(pattern, value);
};
const replaceAssetPaths = (html) => html.replace(/\/src\/assets\/([^"\s,<>]+)/g, (match, filename) => {
  const output = manifest[`src/assets/${filename}`]?.file;
  if (!output) throw new Error(`Missing built asset for ${filename}`);
  return `/${output}`;
});

const vite = await createServer({
  configFile: false,
  resolve: { alias: { '@': join(root, 'src') } },
  optimizeDeps: { noDiscovery: true, include: [] },
  server: { middlewareMode: true, hmr: false, ws: false },
  appType: 'custom',
});
try {
  for (const page of pages.filter((entry) => entry.indexable)) {
    const source = modules[page.path];
    if (!source) throw new Error(`No renderable page for ${page.path}`);
    const { default: Component } = await vite.ssrLoadModule(source);
    let content = renderToString(React.createElement(StaticRouter, { location: page.path }, React.createElement(Component)));
    content = replaceAssetPaths(content);

    const url = `${origin}${page.path}`;
    let html = template;
    if (page.imageAsset) {
      const image = manifest[`src/assets/${page.imageAsset}`]?.file;
      if (!image) throw new Error(`Missing social image for ${page.path}`);
      html = html.replace('</head>', `<meta property="og:image" content="${origin}/${image}" />\n<meta property="og:image:alt" content="${escapeXml(page.title)}" />\n<meta property="og:image:width" content="1200" />\n<meta property="og:image:height" content="800" />\n<meta name="twitter:image" content="${origin}/${image}" />\n</head>`);
      html = html.replace(/<meta name="twitter:card" content="[^"]*" \/>/, '<meta name="twitter:card" content="summary_large_image" />');
    }
    const pageAssets = manifest[source.slice(1)];
    for (const css of pageAssets?.css || []) {
      if (!html.includes(`href="/${css}"`)) html = html.replace('</head>', `<link rel="stylesheet" href="/${css}" />\n</head>`);
    }
    html = replaceTag(html, /<title>[^<]*<\/title>/, `<title>${escapeXml(page.title)}</title>`);
    html = replaceTag(html, /<meta name="description" content="[^"]*" \/>/, `<meta name="description" content="${escapeXml(page.description)}" />`);
    html = replaceTag(html, /<link rel="canonical" href="[^"]*" \/>/, `<link rel="canonical" href="${url}" />`);
    html = replaceTag(html, /<meta property="og:title" content="[^"]*" \/>/, `<meta property="og:title" content="${escapeXml(page.title)}" />`);
    html = replaceTag(html, /<meta property="og:description" content="[^"]*" \/>/, `<meta property="og:description" content="${escapeXml(page.description)}" />`);
    html = replaceTag(html, /<meta property="og:url" content="[^"]*" \/>/, `<meta property="og:url" content="${url}" />`);
    html = replaceTag(html, /<div id="root"><\/div>/, `<div id="root">${content}</div>`);
    const destination = page.path === '/' ? join(dist, 'index.html') : join(dist, page.path.slice(1), 'index.html');
    await mkdir(dirname(destination), { recursive: true });
    await writeFile(destination, html);
  }
} finally {
  await vite.close();
}

const sitemap = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${pages.filter((page) => page.indexable).map((page) => `  <url><loc>${escapeXml(`${origin}${page.path}`)}</loc></url>`).join('\n')}\n</urlset>\n`;
await writeFile(join(dist, 'sitemap.xml'), sitemap);
