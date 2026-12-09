import test from 'node:test';
import assert from 'node:assert/strict';
import {officeAthenaDirect} from '../office-static/office-athena-stage-one.ts';

const id=n=>'11111111-1111-4111-8111-'+String(n).padStart(12,'0');
const agent=id(99999),otherAgent=id(99998);
function fixture({clientCount=986,pendingCount=1,beforeRead=()=>{}}={}){
 const clients=Array.from({length:clientCount},(_,i)=>({id:id(i+1),assigned_agent_id:agent}));
 const reviews=Array.from({length:pendingCount},(_,i)=>({id:id(2000+i),client_id:id(i+1),full_name:'Fixture '+i,workflow_status:'draft',review_kind:'annual_review',updated_at:'2026-12-09T12:00:00Z',office_stage_two_at:null}));
 const calls=[],audit=[];
 const db={clients,athena_medicare_reviews:reviews,profiles:[{id:agent,active:true,role:'agent'}]};
 const sb={from(table){
  const call={table,filters:[],range:null,fields:null};calls.push(call);
  let single=false;
  const q={
   select(fields){call.fields=fields;return q;},
   eq(key,value){call.filters.push({kind:'eq',key,value});return q;},
   neq(key,value){call.filters.push({kind:'neq',key,value});return q;},
   is(key,value){call.filters.push({kind:'is',key,value});return q;},
   in(key,value){call.filters.push({kind:'in',key,value});return q;},
   order(){return q;},range(a,b){call.range=[a,b];return q;},maybeSingle(){single=true;return q;},
   then(resolve,reject){
    beforeRead(call,db);
    let rows=db[table].filter(r=>call.filters.every(f=>f.kind==='in'?f.value.includes(r[f.key]):f.kind==='neq'?r[f.key]!==null&&r[f.key]!==f.value:r[f.key]===f.value));
    if(call.range)rows=rows.slice(call.range[0],call.range[1]+1);
    return Promise.resolve({data:single?rows[0]||null:rows,error:null}).then(resolve,reject);
   }
  };return q;
 }};
 const context={sb,actor:{id:id(99997),permission:{can_edit:true,can_view_sensitive:true}},scope:'platinum',log:async(...x)=>audit.push(x)};
 return {db,calls,audit,context};
}

test('one saved review among 986 clients needs two data reads and no full client scan',async()=>{
 const f=fixture();const result=await officeAthenaDirect(f.context,'medicare_direct_saved',{agent_id:agent});
 assert.equal(result.rows.length,1);assert.equal(f.calls.length,3,'one agent check plus two data reads');
 assert.deepEqual(f.calls.map(c=>c.table),['profiles','athena_medicare_reviews','clients']);
 const candidates=f.calls[2].filters.find(f=>f.kind==='in');assert.deepEqual(candidates.value,[id(1)]);
 assert.equal(f.calls[2].range,null);assert.equal(f.audit.length,1);
});

test('more than 1000 saved reviews preserve full results, newest-first order and ID tie breaks',async()=>{
 const f=fixture({clientCount:1200,pendingCount:1100});
 f.db.athena_medicare_reviews.forEach((r,i)=>{r.updated_at='2026-12-'+String(1+i%9).padStart(2,'0')+'T12:00:00Z';});
 f.db.clients.forEach((c,i)=>{if(i%4===0)c.assigned_agent_id=otherAgent;});
 const expected=f.db.athena_medicare_reviews.filter(r=>f.db.clients.some(c=>c.id===r.client_id&&c.assigned_agent_id===agent))
  .sort((a,b)=>String(b.updated_at).localeCompare(String(a.updated_at))||String(a.id).localeCompare(String(b.id)));
 const result=await officeAthenaDirect(f.context,'medicare_direct_saved',{agent_id:agent});
 assert.deepEqual(result.rows.map(r=>r.id),expected.map(r=>r.id));
 assert.equal(new Set(result.rows.map(r=>r.id)).size,result.rows.length);
 assert.equal(f.calls.filter(c=>c.table==='athena_medicare_reviews').length,15);
 assert.ok(f.calls.filter(c=>c.table==='clients').every(c=>c.filters.find(f=>f.kind==='in').value.length<=75));
});

test('exact page boundary includes every review and deleted or reassigned candidates are rechecked',async()=>{
 let changed=false;
 const f=fixture({clientCount:200,pendingCount:150,beforeRead(call,db){
  if(call.table==='clients'&&!changed){
   db.clients=db.clients.filter(c=>c.id!==id(1));
   db.clients.find(c=>c.id===id(2)).assigned_agent_id=otherAgent;changed=true;
  }
 }});
 const result=await officeAthenaDirect(f.context,'medicare_direct_saved',{agent_id:agent});
 assert.equal(result.rows.length,148);
 assert.ok(result.rows.every(r=>![id(1),id(2)].includes(r.client_id)));
 assert.equal(f.calls.filter(c=>c.table==='athena_medicare_reviews').length,3,'an empty final page completes a full boundary');
 assert.equal(f.calls.filter(c=>c.table==='clients').length,2,'an empty review page does not fetch clients');
});

test('all saved review pages load while wrong-agent, orphan, completed and stage-two records stay excluded',async()=>{
 const f=fixture({clientCount:180,pendingCount:161});
 f.db.clients[0].assigned_agent_id=otherAgent;
 f.db.athena_medicare_reviews[1].client_id=id(90000);
 f.db.athena_medicare_reviews[2].workflow_status='completed';
 f.db.athena_medicare_reviews[3].office_stage_two_at='2026-12-09T11:00:00Z';
 const result=await officeAthenaDirect(f.context,'medicare_direct_saved',{agent_id:agent});
 assert.equal(result.rows.length,157);
 assert.ok(result.rows.every(r=>!['Fixture 0','Fixture 1','Fixture 2','Fixture 3'].includes(r.full_name)));
 assert.equal(f.calls.filter(c=>c.table==='athena_medicare_reviews').length,3);
 assert.ok(f.calls.filter(c=>c.table==='clients').every(c=>c.filters.some(f=>f.kind==='eq'&&f.key==='assigned_agent_id'&&f.value===agent)));
});

test('an empty saved list reads no client directory and missing access stops all reads',async()=>{
 const f=fixture({pendingCount:0});
 assert.deepEqual((await officeAthenaDirect(f.context,'medicare_direct_saved',{agent_id:agent})).rows,[]);
 assert.equal(f.calls.length,2);assert.equal(f.calls.filter(c=>c.table==='clients').length,0);
 f.context.actor.permission.can_edit=false;const before=f.calls.length;
 await assert.rejects(officeAthenaDirect(f.context,'medicare_direct_saved',{agent_id:agent}),/not authorized/);
 assert.equal(f.calls.length,before);
});
