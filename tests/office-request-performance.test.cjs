const test = require('node:test');
const assert = require('node:assert/strict');
const {JSDOM} = require('jsdom');
const {fixture, until, sleep, source, id} = require('./helpers/office-client-fixture.cjs');

const deferred = () => {
 let resolve;
 const promise = new Promise(done => { resolve = done; });
 return {promise, resolve};
};
const response = (body, status=200) => new Response(JSON.stringify(body), {status});

test('opening an active directory box shares its in-flight counts with the render', async () => {
 const f = await fixture('arctos', {}, false, {openRecord:false});
 try {
  await until(() => f.q('[data-office-client-count="birthdays"]').textContent !== '—');
  f.q('[data-office-client-view="birthdays"]').click();
  await until(() => !f.q('#clientLookupArchive').hidden);
  const fetch = f.w.fetch, gate = deferred();
  let reads = 0;
  f.w.fetch = async (url, options={}) => {
   const payload = JSON.parse(options.body || '{}');
   const reply = await fetch(url, options);
   if(payload.action === 'client_lookup' && payload.view === 'stats') {
    reads++;
    await gate.promise;
   }
   return reply;
  };
  f.q('#filterAgency').value = 'platinum';
  f.q('#filterAgency').dispatchEvent(new f.w.Event('change', {bubbles:true}));
  await until(() => reads > 0);
  await sleep();
  assert.equal(reads, 1, 'render and selected box share one agency count request');
  gate.resolve();
  await until(() => f.q('[data-office-client-count="birthdays"]').textContent !== '—');
 } finally { f.w.close(); }
});

test('a save invalidates an unfinished count read and late results cannot replace fresh counts', async () => {
 const f = await fixture('arctos', {}, false, {openRecord:false});
 try {
  await until(() => f.q('[data-office-client-count="birthdays"]').textContent !== '—');
  const fetch = f.w.fetch, old = deferred();
  let reads = 0;
  f.w.fetch = async (url, options={}) => {
   const payload = JSON.parse(options.body || '{}');
   if(payload.action === 'client_lookup' && payload.view === 'stats') {
    if(++reads === 1) { await old.promise; return response({birthdays:1}); }
    return response({birthdays:9});
   }
   return fetch(url, options);
  };
  f.q('#filterAgency').value = 'platinum';
  f.q('#filterAgency').dispatchEvent(new f.w.Event('change', {bubbles:true}));
  await until(() => reads === 1);
  await f.w.officeCrmClientBridge.request('platinum', 'save_review_checkoff', {client_id:id});
  await until(() => f.q('[data-office-client-count="birthdays"]').textContent === '9');
  old.resolve();
  await sleep();
  assert.equal(reads, 2);
  assert.equal(f.q('[data-office-client-count="birthdays"]').textContent, '9');
 } finally { f.w.close(); }
});

function authWorkspace(handler) {
 const dom = new JSDOM('<div id="office-root"></div>', {url:'https://office.test', runScripts:'outside-only'});
 const w = dom.window;
 w.sessionStorage.setItem('office_login_session', JSON.stringify({access_token:'old-token',refresh_token:'refresh-1'}));
 w.fetch = async (url, options={}) => {
  const body = JSON.parse(options.body || '{}');
  if(body.action === 'session') return response({permissions:{edit:true,sensitive:true}});
  return handler(String(url), options, body);
 };
 w.eval(source('office-live.js'));
 return {w, q:selector=>w.document.querySelector(selector)};
}

test('simultaneous and late 401 replies rotate the session only once', async () => {
 const refreshGate = deferred(), late401 = deferred();
 let refreshes=0, oldCalls=0, renewedCalls=0;
 const f = authWorkspace(async (url, options, body) => {
  if(url.includes('grant_type=refresh_token')) {
   refreshes++;
   await refreshGate.promise;
   return response({access_token:'renewed-token',refresh_token:'refresh-2'});
  }
  if(body.action === 'dashboard_counts') {
   if(options.headers.authorization === 'Bearer old-token') {
    oldCalls++;
    if(url.includes('sggzshbdfgkyyvxbebul')) await late401.promise;
    return response({error:'expired'}, 401);
   }
   renewedCalls++;
   return response({appointments:1,campaigns:1});
  }
  return response({});
 });
 try {
  await until(() => oldCalls === 3 && refreshes === 1);
  refreshGate.resolve();
  await until(() => renewedCalls === 2);
  late401.resolve();
  await until(() => renewedCalls === 3);
  assert.equal(refreshes, 1);
  assert.equal(JSON.parse(f.w.sessionStorage.getItem('office_login_session')).access_token, 'renewed-token');
  await until(() => f.q('#main .metric:nth-child(2) b').textContent === '3');
 } finally { f.w.close(); }
});

test('signing out while refresh is pending cannot restore the previous session', async () => {
 const refreshGate = deferred();
 let refreshes=0;
 const f = authWorkspace(async (url, options, body) => {
  if(url.includes('grant_type=refresh_token')) {
   refreshes++;
   await refreshGate.promise;
   return response({access_token:'renewed-token',refresh_token:'refresh-2'});
  }
  return body.action === 'dashboard_counts' ? response({error:'expired'},401) : response({});
 });
 try {
  await until(() => refreshes === 1 && f.q('#logout'));
  f.q('#logout').click();
  refreshGate.resolve();
  await sleep(); await sleep();
  assert.ok(f.q('#login-form'));
  assert.equal(f.w.sessionStorage.getItem('office_login_session'), null);
  assert.equal(refreshes, 1);
 } finally { f.w.close(); }
});

test('a response body finishing after logout cannot return previous-session client data', async () => {
 const f = await fixture('arctos', {}, false, {openRecord:false});
 const body = deferred();
 try {
  const fetch=f.w.fetch;
  f.w.fetch=async(url,options={})=>JSON.parse(options.body||'{}').action==='client'
   ? {ok:true,status:200,json:()=>body.promise}
   : fetch(url,options);
  const read=f.w.officeCrmClientBridge.request('arctos','client',{client_id:id});
  const rejected=assert.rejects(read,/session changed/);
  await sleep();
  f.q('#logout').click();
  body.resolve({client:{id,first_name:'Previous session'}});
  await rejected;
  assert.ok(f.q('#login-form'));
 } finally { f.w.close(); }
});

test('a pending login submits credentials once and leaves the sign-in form usable after failure', async () => {
 const f = await fixture('arctos', {}, false, {openRecord:false});
 const gate=deferred();
 try {
  f.q('#logout').click();
  let attempts=0;
  f.w.fetch=async()=>{attempts++;await gate.promise;return response({error:'invalid'},400);};
  f.q('[name="email"]').value='staff@example.test';
  f.q('[name="password"]').value='synthetic-password';
  const submit=()=>f.q('#login-form').dispatchEvent(new f.w.Event('submit',{bubbles:true,cancelable:true}));
  submit();submit();
  assert.equal(attempts,1);
  assert.equal(f.q('#login-form button').disabled,true);
  gate.resolve();
  await until(()=>f.q('#auth-error').textContent==='Invalid email or password');
  assert.equal(f.q('#login-form button').disabled,false);
 } finally { f.w.close(); }
});
