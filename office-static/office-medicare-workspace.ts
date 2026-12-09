// Live read-only Medicare AEP queues for authorized Office CRM users.
export async function officeMedicareWorkspace({sb},data) {
 const parts=Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:'America/Chicago',year:'numeric',month:'numeric',day:'numeric'}).formatToParts(new Date()).map(p=>[p.type,p.value]));
 const year=Number(parts.year),month=Number(parts.month),day=Number(parts.day),cycle=year-(month<8?1:0);
 const cutoff=new Date(Date.UTC(year-65,month-1,Math.min(day,new Date(Date.UTC(year-65,month,0)).getUTCDate()))).toISOString().slice(0,10);
 const allowed=['summary','clients','non_clients','completed','excluded'];
 const view=String(data.view||'summary');
 if(!allowed.includes(view))throw Error('Invalid Medicare workspace view');
 async function all(build){
  const rows=[],size=250;
  for(let offset=0;;offset+=size){
   const {data,error}=await build().range(offset,offset+size-1);
   if(error||!Array.isArray(data))throw Error('Agency data request failed');
   rows.push(...data);if(data.length<size)return rows;
  }
 }
 const [clients,progress,manual,direct]=await Promise.all([
  all(()=>sb.from('clients').select('id,first_name,last_name,phone,date_of_birth,products,status,needs_aep_medicare_review,county').order('id')),
  all(()=>sb.from('aep_client_cycle_progress').select('client_id,stage,contact_outcome').eq('cycle_year',cycle).order('client_id')),
  all(()=>sb.from('client_review_manual').select('client_id').eq('review_year',cycle).eq('completed',true).order('client_id')),
  all(()=>sb.from('athena_medicare_reviews').select('id,client_id').eq('direct_completed_cycle_year',cycle).eq('workflow_status','completed').order('id'))
 ]);
 const done=new Set([...manual,...direct].map(r=>r.client_id)),p=new Map(progress.map(r=>[r.client_id,r]));
 const lists={clients:[],non_clients:[],completed:[],excluded:[]};
 const collator=new Intl.Collator('en-US',{sensitivity:'base'});
 clients.sort((a,b)=>collator.compare(String(a.last_name||'').trim(),String(b.last_name||'').trim())||collator.compare(String(a.first_name||'').trim(),String(b.first_name||'').trim())||String(a.id).localeCompare(String(b.id)));
 for(const c of clients){
  if(String(c.status||'').toLowerCase()==='deceased')continue;
  const pr=p.get(c.id),stage=pr?.stage||'intake',isMedicare=Array.isArray(c.products)&&c.products.includes('medicare');
  const eligible=c.needs_aep_medicare_review===true||(typeof c.date_of_birth==='string'&&c.date_of_birth<=cutoff);
  const row={id:c.id,first_name:c.first_name,last_name:c.last_name,phone:c.phone,county:c.county,stage,contact_outcome:pr?.contact_outcome||null};
  if(done.has(c.id)||stage==='completed'){lists.completed.push(row);continue}
  if(stage==='excluded'){lists.excluded.push(row);continue}
  if(isMedicare)lists.clients.push(row);
  else if(eligible)lists.non_clients.push(row);
 }
 const counts=Object.fromEntries(Object.entries(lists).map(([k,v])=>[k,v.length]));
 return {cycle,counts,...(view==='summary'?{}:{rows:lists[view]})};
}
