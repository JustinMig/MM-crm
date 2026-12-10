#!/usr/bin/env node
// Office is a standalone static deployment. Do not publish the Next application,
// edge-function TypeScript, RPC definitions, or template extraction metadata.
import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { transform } from 'esbuild';
import { JSDOM } from 'jsdom';
import ts from 'typescript';
import sharp from 'sharp';

const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const publicExtensions = new Set(['.html', '.js', '.css', '.jpg', '.jpeg', '.png', '.svg', '.webp', '.gif', '.ico', '.woff', '.woff2', '.ttf']);
const assetDirectory = 'office-assets';
const marker = '.office-build.json';
const hash = contents => createHash('sha256').update(contents).digest('hex').slice(0, 16);
const measure = contents => ({ bytes: Buffer.byteLength(contents), gzipBytes: gzipSync(contents, { level: 9 }).byteLength });
const total = values => values.reduce((sum, value) => ({ bytes: sum.bytes + value.bytes, gzipBytes: sum.gzipBytes + value.gzipBytes }), { bytes: 0, gzipBytes: 0 });

function localPath(url) {
  const parsed = new URL(url, 'https://office-build.invalid');
  if (parsed.origin !== 'https://office-build.invalid') throw new Error('Expected a same-origin Office asset: ' + url);
  return decodeURIComponent(parsed.pathname).replace(/^\/+/, '');
}

function readGroups(contents) {
  const source = ts.createSourceFile('office-assets.js', contents, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const declarations = [];
  function visit(node) {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === 'groups') declarations.push(node);
    ts.forEachChild(node, visit);
  }
  visit(source);
  if (declarations.length !== 1 || !ts.isObjectLiteralExpression(declarations[0].initializer)) throw new Error('Office lazy groups must remain a literal object.');
  const object = declarations[0].initializer;
  const groups = {};
  for (const property of object.properties) {
    if (!ts.isPropertyAssignment(property) || !(ts.isIdentifier(property.name) || ts.isStringLiteral(property.name)) || !ts.isArrayLiteralExpression(property.initializer)) throw new Error('Unsupported Office lazy group definition.');
    const urls = property.initializer.elements.map(node => {
      if (!ts.isStringLiteral(node)) throw new Error('Office lazy groups must contain literal URLs.');
      return node.text;
    });
    if (!urls.length) throw new Error('Empty Office lazy group: ' + property.name.text);
    groups[property.name.text] = urls;
  }
  return { groups, start: object.getStart(source), end: object.end };
}

function rebaseCssUrls(contents, sourcePath) {
  return contents.replace(/url\(\s*(?:(["'])(.*?)\1|([^\s)]+))\s*\)/g, (match, quote, quoted, unquoted) => {
    const url = quoted ?? unquoted;
    if (/^(?:[a-z][a-z\d+.-]*:|\/|#)/i.test(url)) return match;
    const resolved = new URL(url, 'https://office-build.invalid/' + sourcePath);
    return 'url(' + JSON.stringify(resolved.pathname + resolved.search + resolved.hash) + ')';
  });
}

async function publicFiles(directory, relative = '') {
  const files = [];
  for (const item of (await readdir(path.join(directory, relative), { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
    if (item.name.startsWith('.') || item.name === 'node_modules') continue;
    const name = path.posix.join(relative, item.name);
    if (item.isDirectory()) files.push(...await publicFiles(directory, name));
    else if (item.isFile() && (publicExtensions.has(path.extname(name)) || /^vendor\/[^/]*LICENSE[^/]*\.txt$/i.test(name))) files.push(name);
  }
  return files;
}

async function prepareOutput(outDir) {
  // Only replace an empty directory or a previous output made by this script.
  let existing = [];
  try { existing = await readdir(outDir); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (existing.length) {
    let previous;
    try { previous = JSON.parse(await readFile(path.join(outDir, marker), 'utf8')); } catch {}
    if (previous?.format !== 'office-static-build-v1') throw new Error('Refusing to replace a directory that is not an Office build: ' + outDir);
    await rm(outDir, { recursive: true });
  }
  await mkdir(path.join(outDir, assetDirectory), { recursive: true });
}

export async function buildOffice({ sourceDir = path.join(repository, 'office-static'), outDir = path.join(repository, 'office-dist') } = {}) {
  sourceDir = path.resolve(sourceDir);
  outDir = path.resolve(outDir);
  if (sourceDir === outDir || sourceDir.startsWith(outDir + path.sep) || outDir.startsWith(sourceDir + path.sep)) throw new Error('Office output must be separate from its source directory.');
  const html = await readFile(path.join(sourceDir, 'index.html'), 'utf8');
  const dom = new JSDOM(html);
  const { document } = dom.window;
  const styles = [...document.querySelectorAll('link[rel="stylesheet"]')];
  const scripts = [...document.querySelectorAll('script[src]')];
  if (!styles.length || !scripts.length) throw new Error('Office startup assets are missing.');
  for (const script of scripts) {
    if (script.hasAttribute('async') || script.type === 'module') throw new Error('Cannot combine async or module startup scripts without changing evaluation order.');
  }
  const stylePaths = styles.map(link => localPath(link.getAttribute('href')));
  const scriptPaths = scripts.map(script => localPath(script.getAttribute('src')));
  const assetFiles = await publicFiles(sourceDir);
  const fileSet = new Set(assetFiles);
  const sources = new Map(await Promise.all(assetFiles.map(async file => [file, await readFile(path.join(sourceDir, file))])));
  function source(file) {
    if (!fileSet.has(file)) throw new Error('Referenced Office public asset is missing: ' + file);
    return sources.get(file).toString('utf8');
  }
  const loader = source('office-assets.js');
  const lazy = readGroups(loader);
  const outputs = new Map();
  const warnings = [];
  async function bundle(name, files, type, overrides = new Map()) {
    const parts = files.map(file => overrides.get(file) ?? source(file));
    const input = type === 'css' ? parts.map((text, index) => rebaseCssUrls(text, files[index])).join('\n') : parts.join('\n;\n');
    // No format/bundle wrapper: existing IIFEs and intentional window globals
    // retain exactly their original script scope and evaluation order.
    const result = await transform(input, { loader: type, minify: true, legalComments: 'eof', target: type === 'js' ? 'es2020' : undefined, charset: 'utf8' });
    for (const warning of result.warnings) warnings.push({ bundle: name, text: warning.text });
    const file = assetDirectory + '/' + name + '.' + hash(result.code) + '.' + type;
    outputs.set(file, result.code);
    return { file, url: '/' + file, sourceFiles: files, before: { requests: files.length, ...total(files.map(file => measure(source(file)))) }, after: { requests: 1, ...measure(result.code) } };
  }
  const lazyBundles = {};
  const rewrittenGroups = {};
  for (const [name, urls] of Object.entries(lazy.groups)) {
    if (!/^[a-z][a-z0-9-]*$/.test(name)) throw new Error('Invalid Office lazy bundle name.');
    lazyBundles[name] = await bundle('office-' + name, urls.map(localPath), 'js');
    rewrittenGroups[name] = [lazyBundles[name].url];
  }
  const rewrittenLoader = loader.slice(0, lazy.start) + JSON.stringify(rewrittenGroups) + loader.slice(lazy.end);
  const css = await bundle('office-startup', stylePaths, 'css');
  const js = await bundle('office-startup', scriptPaths, 'js', new Map([['office-assets.js', rewrittenLoader]]));
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = css.url;
  styles[0].replaceWith(link);
  styles.slice(1).forEach(node => node.remove());
  const script = document.createElement('script');
  script.src = js.url;
  script.defer = true;
  scripts[0].replaceWith(script);
  scripts.slice(1).forEach(node => node.remove());
  const builtHtml = dom.serialize();
  dom.window.close();

  await prepareOutput(outDir);
  // Keep existing public filenames available for tabs already open during a
  // deployment. New HTML uses only the hashed startup/lazy bundles.
  for (const [file, contents] of sources) {
    if (file === 'index.html') continue;
    await mkdir(path.dirname(path.join(outDir, file)), { recursive: true });
    await writeFile(path.join(outDir, file), contents);
  }
  for (const [file, contents] of outputs) await writeFile(path.join(outDir, file), contents);
  await writeFile(path.join(outDir, 'index.html'), builtHtml);
  // The existing public SOA page uses the original /assets/ logo path.
  if (sources.has('mh-logo.jpg') && !sources.has('assets/mh-logo.jpg')) {
    await mkdir(path.join(outDir, 'assets'), { recursive: true });
    await writeFile(path.join(outDir, 'assets/mh-logo.jpg'), sources.get('mh-logo.jpg'));
  }
  // Generate device icons from the existing Office M&H artwork, never the shared CRM icon.
  if (sources.has('mh-logo.jpg')) {
    await Promise.all([
      ['mh-favicon-32.png', 32],
      ['mh-favicon-48.png', 48],
      ['apple-touch-icon.png', 180]
    ].map(([name, size]) => sharp(sources.get('mh-logo.jpg'), { failOn: 'none' })
      .resize(size, size, { fit: 'contain', background: '#ffffff' })
      .png().toFile(path.join(outDir, name))));
  }
  const htmlRoutes = [...new Set(['/', ...assetFiles.filter(file => file.endsWith('.html') && file !== 'index.html').map(file => '/' + file.slice(0, -5))])];
  const config = {
    $schema: 'https://openapi.vercel.sh/vercel.json',
    version: 2,
    framework: null,
    buildCommand: '',
    installCommand: '',
    outputDirectory: '.',
    cleanUrls: true,
    headers: [
      ...htmlRoutes.map(route => ({ source: route, headers: [{ key: 'Cache-Control', value: 'no-cache, max-age=0, must-revalidate' }] })),
      { source: '/' + assetDirectory + '/:path*', headers: [{ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }] }
    ]
  };
  await writeFile(path.join(outDir, 'vercel.json'), JSON.stringify(config, null, 2) + '\n');
  const startupBefore = total([measure(html), ...stylePaths.map(file => measure(source(file))), ...scriptPaths.map(file => measure(source(file)))]);
  const startupAfter = total([measure(builtHtml), css.after, js.after]);
  const stats = {
    format: 'office-static-build-v1',
    startup: {
      before: { requests: 1 + styles.length + scripts.length, ...startupBefore },
      after: { requests: 3, ...startupAfter },
      css,
      js
    },
    lazy: lazyBundles,
    warnings
  };
  await writeFile(path.join(outDir, marker), JSON.stringify(stats, null, 2) + '\n');
  return stats;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.length > 2) throw new Error('Use npm run build:office; no arguments are required.');
  const result = await buildOffice();
  console.log(JSON.stringify(result, null, 2));
}
