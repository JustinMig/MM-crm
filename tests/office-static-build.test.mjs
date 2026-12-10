import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cp, mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { buildOffice } from '../scripts/build-office.mjs';

const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let temporary, sourceDir, outDir, stats, sourceHtml, emittedHtml;
before(async () => {
  temporary = await mkdtemp(path.join(os.tmpdir(), 'office-static-build-'));
  sourceDir = path.join(temporary, 'source');
  outDir = path.join(temporary, 'dist');
  // Freeze the real browser sources so an unrelated developer edit cannot alter
  // the inputs between the determinism and runtime checks.
  await cp(path.join(repository, 'office-static'), sourceDir, { recursive: true });
  sourceHtml = await readFile(path.join(sourceDir, 'index.html'), 'utf8');
  stats = await buildOffice({ sourceDir, outDir });
  emittedHtml = await readFile(path.join(outDir, 'index.html'), 'utf8');
});
after(async () => { if (temporary) await rm(temporary, { recursive: true, force: true }); });

async function files(directory, prefix = '') {
  const result = [];
  for (const entry of await readdir(path.join(directory, prefix), { withFileTypes: true })) {
    const relative = path.posix.join(prefix, entry.name);
    if (entry.isDirectory()) result.push(...await files(directory, relative));
    else result.push(relative);
  }
  return result.sort();
}
async function until(check) {
  for (let i = 0; i < 200; i++) { if (check()) return; await new Promise(resolve => setTimeout(resolve, 5)); }
  throw new Error('Built Office UI did not reach the expected state.');
}
async function workspace(signedIn = false) {
  const dom = new JSDOM(emittedHtml, { url: 'https://office.test/', runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window, requests = [], errors = [];
  const observers = [], NativeObserver = w.MutationObserver;
  w.MutationObserver = class extends NativeObserver { constructor(callback) { super(callback); observers.push(this); } };
  const close = w.close.bind(w);
  w.close = () => { observers.forEach(observer => observer.disconnect()); close(); };
  w.addEventListener('error', event => errors.push(event.error?.message || event.message));
  for (const name of ['Blob', 'File', 'ReadableStream', 'WritableStream', 'TransformStream', 'TextEncoder', 'TextDecoder', 'CompressionStream', 'DecompressionStream', 'Response', 'Request', 'Headers', 'AbortController', 'AbortSignal']) if (globalThis[name]) w[name] = globalThis[name];
  w.confirm = () => true;
  w.URL.revokeObjectURL = () => {};
  w.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  w.HTMLDialogElement.prototype.close = function () { this.open = false; this.remove(); };
  if (signedIn) w.sessionStorage.setItem('office_login_session', JSON.stringify({ access_token: 'synthetic-session', refresh_token: 'synthetic-refresh' }));
  w.fetch = async (url, options = {}) => {
    const body = JSON.parse(options.body || '{}');
    requests.push({ url: String(url), body });
    let data = {};
    if (body.action === 'session') data = { permissions: { edit: true, sensitive: false }, connected: true };
    else if (body.action === 'dashboard_counts') data = { appointments: 2, campaigns: 1 };
    else if (body.action === 'client_lookup') data = { birthdays: 0, deceased: 0, t65: 0, medicare_reviews: 0, month_key: '2026-12', month_label: 'December 2026' };
    else data = { agents: [], appointments: [], clients: [], campaigns: [] };
    return new Response(JSON.stringify(data));
  };
  const source = w.document.querySelector('script[src]').getAttribute('src');
  w.eval(await readFile(path.join(outDir, source.slice(1)), 'utf8'));
  return { dom, w, requests, errors, q: selector => w.document.querySelector(selector), scripts: () => [...w.document.head.querySelectorAll('script[src]')] };
}
async function finishScript(w, script) {
  w.eval(await readFile(path.join(outDir, new URL(script.src).pathname.slice(1)), 'utf8'));
  script.onload();
}

test('Office output preserves CSP and asset order, excludes server sources, and reduces startup transfer', async () => {
  const original = new JSDOM(sourceHtml), built = new JSDOM(emittedHtml);
  try {
    const a = original.window.document, b = built.window.document;
    assert.equal(b.querySelector('[http-equiv="Content-Security-Policy"]').content, a.querySelector('[http-equiv="Content-Security-Policy"]').content);
    assert.equal(b.querySelector('#office-root').outerHTML, a.querySelector('#office-root').outerHTML);
    const paths = nodes => [...nodes].map(node => new URL(node.getAttribute('href') || node.getAttribute('src'), 'https://office.test').pathname.slice(1));
    assert.deepEqual(stats.startup.css.sourceFiles, paths(a.querySelectorAll('link[rel="stylesheet"]')));
    assert.deepEqual(stats.startup.js.sourceFiles, paths(a.querySelectorAll('script[src]')));
    assert.equal(b.querySelectorAll('link[rel="stylesheet"]').length, 1);
    assert.equal(b.querySelectorAll('script[src]').length, 1);
    assert.equal(b.querySelector('script[src]').defer, true);
    assert.equal(stats.startup.after.requests, 3); // HTML + CSS + JS; font/logo requests excluded on both sides.
    assert.ok(stats.startup.after.gzipBytes < stats.startup.before.gzipBytes);
    assert.deepEqual(stats.warnings, []);
    const outputFiles = await files(outDir);
    assert.ok(!outputFiles.some(file => /\.(?:ts|map|sql)$/.test(file) || /source\.json$|rpc\.json$|package(?:-lock)?\.json$/.test(file)));
    assert.ok(!outputFiles.some(file => /(?:node_modules|\.next|api)\//.test(file)));
    assert.equal(await readFile(path.join(sourceDir, 'index.html'), 'utf8'), sourceHtml);
    const css = await readFile(path.join(outDir, stats.startup.css.file), 'utf8');
    assert.match(css.slice(0, 20), /^@import(?:\s|["'])/);
    assert.ok(css.includes('fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600;700;800&family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap'));
  } finally { original.window.close(); built.window.close(); }
});

test('Content hashes are reproducible and only hashed browser assets receive immutable caching', async () => {
  const again = await buildOffice({ sourceDir, outDir: path.join(temporary, 'second') });
  assert.deepEqual(again, stats);
  assert.equal(await readFile(path.join(temporary, 'second', 'index.html'), 'utf8'), emittedHtml);
  for (const bundle of [stats.startup.css, stats.startup.js, ...Object.values(stats.lazy)]) {
    const contents = await readFile(path.join(outDir, bundle.file));
    const digest = createHash('sha256').update(contents).digest('hex').slice(0, 16);
    assert.ok(bundle.file.includes('.' + digest + '.'));
  }
  const config = JSON.parse(await readFile(path.join(outDir, 'vercel.json'), 'utf8'));
  assert.equal(config.framework, null);
  assert.equal(config.outputDirectory, '.');
  assert.deepEqual(config.headers.filter(rule => rule.headers.some(header => header.value.includes('immutable'))).map(rule => rule.source), ['/office-assets/:path*']);
  for (const route of ['/', '/platinum/soa-sign']) assert.ok(config.headers.find(rule => rule.source === route).headers.some(header => /no-cache/.test(header.value)));
  assert.equal(await readFile(path.join(outDir, 'platinum/soa-sign.html'), 'utf8'), await readFile(path.join(sourceDir, 'platinum/soa-sign.html'), 'utf8'));
  const soa = new JSDOM(await readFile(path.join(outDir, 'platinum/soa-sign.html'), 'utf8'));
  try {
    for (const node of soa.window.document.querySelectorAll('[src],link[href]')) {
      const reference = node.getAttribute('src') || node.getAttribute('href');
      if (reference.startsWith('/')) assert.ok((await readFile(path.join(outDir, reference.slice(1)))).length > 0, reference);
    }
  } finally { soa.window.close(); }
});

test('The actual startup bundle renders sign-in without requesting lazy features or client data', async () => {
  const f = await workspace();
  try {
    assert.ok(f.q('#login-form'));
    assert.equal(f.requests.length, 0);
    assert.equal(f.scripts().length, 0);
    assert.equal(typeof f.w.CrmTextAttachments.picker, 'function');
    assert.equal(typeof f.w.officeSms.mount, 'function');
    assert.equal(typeof f.w.officeAssets.load, 'function');
    assert.equal(f.w.officeClientRecordEnhance, undefined);
    assert.equal(f.w.zip, undefined);
    assert.deepEqual(f.errors, []);
  } finally { f.w.close(); }
});

test('The actual startup bundle restores the existing session, opens New Client, and signs out', async () => {
  const f = await workspace(true);
  try {
    await until(() => f.q('#officeNewClient'));
    assert.equal(f.requests.filter(request => request.body.action === 'session').length, 2);
    assert.equal(JSON.parse(f.w.sessionStorage.getItem('office_login_session')).access_token, 'synthetic-session');
    f.q('#officeNewClient').click();
    await until(() => f.q('#officeNewClientForm'));
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(f.scripts().length, 0, 'New Client retains the eagerly loaded parity support');
    f.q('#signoutTop').click();
    await new Promise(resolve => setImmediate(resolve));
    assert.ok(f.q('#login-form'));
    assert.equal(f.w.sessionStorage.getItem('office_login_session'), null);
    assert.deepEqual(f.errors, []);
  } finally { f.w.close(); }
});

test('Bundled lazy record features retain their globals, execution order, and one shared request', async () => {
  const f = await workspace();
  try {
    const pending = Promise.all([f.w.officeAssets.load('record'), f.w.officeAssets.load('record')]);
    assert.equal(f.scripts().length, 1);
    assert.equal(new URL(f.scripts()[0].src).pathname, stats.lazy.record.url);
    await finishScript(f.w, f.scripts()[0]);
    await pending;
    for (const name of ['officeArctosOverviewMount', 'officeArctosCoverageMount', 'officeArctosMedicalFilesMount', 'officeClientRecordEnhance']) assert.equal(typeof f.w[name], 'function', name);
    await f.w.officeAssets.load('record');
    assert.equal(f.scripts().length, 1);
    assert.deepEqual(f.errors, []);
  } finally { f.w.close(); }
});

test('Bundled backup retries a failed download and keeps ZIP usable without a module wrapper', async () => {
  const f = await workspace();
  try {
    let renders = 0;
    const host = f.q('#office-root');
    const pending = f.w.officeAssets.mount('backup', host, () => { renders++; });
    assert.equal(f.scripts().length, 1);
    f.scripts()[0].onerror();
    await pending;
    assert.equal(renders, 0);
    const retrying = host.querySelector('button').onclick();
    assert.equal(f.scripts().length, 1);
    await finishScript(f.w, f.scripts()[0]);
    await retrying;
    assert.equal(renders, 1);
    assert.equal(typeof f.w.officeBackup.mount, 'function');
    const writer = new f.w.zip.ZipWriter(new f.w.zip.Uint8ArrayWriter(), { useWebWorkers: false, level: 0 });
    await writer.add('test.txt', new f.w.zip.TextReader('Synthetic backup content'));
    const bytes = await writer.close();
    assert.equal(bytes[0], 0x50);
    assert.equal(bytes[1], 0x4b);
    assert.deepEqual(f.errors, []);
  } finally { f.w.close(); }
});

test('A late campaign bundle renders only the currently selected view', async () => {
  const f = await workspace();
  try {
    const rendered = [], host = f.q('#office-root');
    const first = f.w.officeAssets.mount('campaigns', host, () => rendered.push('old'));
    const second = f.w.officeAssets.mount('campaigns', host, () => rendered.push('current'));
    assert.equal(f.scripts().length, 1);
    await finishScript(f.w, f.scripts()[0]);
    await Promise.all([first, second]);
    assert.deepEqual(rendered, ['current']);
    assert.equal(typeof f.w.officeCampaignCenter.mount, 'function');
    assert.deepEqual(f.errors, []);
  } finally { f.w.close(); }
});


test('Office browser and Apple icons are generated from M&H artwork', async () => {
  const dom = new JSDOM(emittedHtml);
  try {
    const links = [...dom.window.document.querySelectorAll('link[rel="icon"],link[rel="apple-touch-icon"]')];
    assert.equal(links.length, 3);
    for (const link of links) {
      const url = new URL(link.getAttribute('href'), 'https://office.test');
      const png = await readFile(path.join(outDir, url.pathname.slice(1)));
      assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
      const size = Number(link.getAttribute('sizes').split('x')[0]);
      assert.equal(png.readUInt32BE(16), size);
      assert.equal(png.readUInt32BE(20), size);
    }
  } finally { dom.window.close(); }
});
