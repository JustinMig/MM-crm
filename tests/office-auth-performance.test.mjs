import test from 'node:test';
import assert from 'node:assert/strict';
import {createOfficeAuthorizer} from '../office-static/office-auth.ts';

const one='11111111-1111-4111-8111-111111111111';
const two='22222222-2222-4222-8222-222222222222';
const jwt=id=>'header.'+Buffer.from(JSON.stringify({sub:id})).toString('base64url')+'.signature';
const request=token=>new Request('https://agency.example/functions/v1/office-crm-bridge',{headers:{authorization:'Bearer '+token}});
const deferred=()=>{let resolve;const promise=new Promise(r=>{resolve=r;});return {promise,resolve};};
const row=(id=one,extra={})=>({user_id:id,active:true,arctos_access:true,platinum_access:true,can_edit:true,can_view_sensitive:true,...extra});
const response=(value,status=200)=>Response.json(value,{status});

test('identity and permissions start together; overlapping requests share only in-flight checks',async()=>{
 const calls=[],wait=deferred();
 const authorize=createOfficeAuthorizer({url:'https://office.example',publicKey:'public',scope:'arctos',fetcher:async(url,options)=>{
  calls.push({url,options});await wait.promise;
  return response(url.includes('/auth/')?{id:one,email:'staff@example.test'}:[row()]);
 }});
 const first=authorize(request(jwt(one))),second=authorize(request(jwt(one)));
 assert.equal(first,second);assert.equal(calls.length,2);
 assert.ok(calls.some(c=>c.url.includes('/auth/v1/user')));
 assert.ok(calls.some(c=>c.url.includes('user_id=eq.'+one)));
 assert.ok(calls.every(c=>c.options.headers.Authorization==='Bearer '+jwt(one)&&c.options.cache==='no-store'));
 wait.resolve();assert.equal((await first).id,one);assert.equal((await second).permission.can_edit,true);
 await authorize(request(jwt(one)));assert.equal(calls.length,4,'completed permissions must be checked again');
});

test('current permissions are rechecked after completion and after a failed check',async()=>{
 let active=true,calls=0;
 const authorize=createOfficeAuthorizer({url:'https://office.example',publicKey:'public',scope:'platinum',fetcher:async url=>{
  calls++;return response(url.includes('/auth/')?{id:one}:[row(one,{active})]);
 }});
 await authorize(request(jwt(one)));active=false;
 await assert.rejects(authorize(request(jwt(one))),/access is not granted/);
 active=true;await authorize(request(jwt(one)));
 assert.equal(calls,6);
});

test('a decoded subject cannot authenticate a forged token or another user',async()=>{
 for(const identity of [response({id:one},401),response({id:two})]){
  const authorize=createOfficeAuthorizer({url:'https://office.example',publicKey:'public',scope:'arctos',fetcher:async url=>url.includes('/auth/')?identity:response([row()])});
  await assert.rejects(authorize(request(jwt(one))),/login expired or invalid/);
 }
});

test('expired identity takes precedence over faster ACL errors or missing rows so the client can refresh',async()=>{
 for(const acl of [response({},401),response({},403),response([])]){
  const wait=deferred(),calls=[];
  const authorize=createOfficeAuthorizer({url:'https://office.example',publicKey:'public',scope:'arctos',fetcher:async url=>{
   calls.push(url);if(url.includes('/auth/')){await wait.promise;return response({},401);}return acl;
  }});
  const completion=assert.rejects(authorize(request(jwt(one))),/login expired or invalid/);
  assert.equal(calls.length,2);await Promise.resolve();await Promise.resolve();wait.resolve();await completion;
 }
});

test('an ACL 401 remains an expired-session error even when identity succeeds',async()=>{
 const authorize=createOfficeAuthorizer({url:'https://office.example',publicKey:'public',scope:'office',fetcher:async url=>url.includes('/auth/')?response({id:one}):response({},401)});
 await assert.rejects(authorize(request(jwt(one))),/login expired or invalid/);
});

test('another user, missing access, duplicate ACL rows and wrong agency never grant access',async()=>{
 for(const permissions of [[],[row(two)],[row(),row()],[row(one,{active:false})],[row(one,{arctos_access:false})]]){
  const authorize=createOfficeAuthorizer({url:'https://office.example',publicKey:'public',scope:'arctos',fetcher:async url=>response(url.includes('/auth/')?{id:one}:permissions)});
  await assert.rejects(authorize(request(jwt(one))),/access is not granted/);
 }
});

test('opaque tokens use verified identity before loading permissions; failed identity cannot query ACL',async()=>{
 const calls=[];
 const authorize=createOfficeAuthorizer({url:'https://office.example',publicKey:'public',scope:'office',fetcher:async url=>{calls.push(url);return response(url.includes('/auth/')?{id:one}:[row()]);}});
 assert.equal((await authorize(request('opaque-token'))).id,one);
 assert.ok(calls[0].includes('/auth/'));assert.ok(calls[1].includes('user_id=eq.'+one));
 const rejected=[];
 const expired=createOfficeAuthorizer({url:'https://office.example',publicKey:'public',scope:'office',fetcher:async url=>{rejected.push(url);return response({},401);}});
 await assert.rejects(expired(request('opaque-token')),/expired/);assert.equal(rejected.length,1);
});

test('independent users never share authorization and missing bearer starts no fetch',async()=>{
 const calls=[],wait=deferred();
 const authorize=createOfficeAuthorizer({url:'https://office.example',publicKey:'public',scope:'office',fetcher:async(url,options)=>{
  calls.push(url);const id=options.headers.Authorization==='Bearer '+jwt(one)?one:two;await wait.promise;
  return response(url.includes('/auth/')?{id}:[row(id)]);
 }});
 const first=authorize(request(jwt(one))),second=authorize(request(jwt(two)));assert.equal(calls.length,4);
 await assert.rejects(authorize(new Request('https://office.example')),/Sign in/);assert.equal(calls.length,4);
 wait.resolve();assert.equal((await first).id,one);assert.equal((await second).id,two);
});
