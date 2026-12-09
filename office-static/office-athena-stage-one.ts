// Office Stage One reads/writes the original agency's Athena annual review.
const allowedFields=new Set(["first_name","last_name","dob","phone","email","address","city","state","zip","county","gender","veteran","part_a","part_b","medicaid_status","medicaid_level","medicare_status","eligibility_notes","sunfire_code","current_carrier","current_plan","current_plan_id","current_year","current_member_id","current_plan_type","current_premium","current_like","current_dislike","old_plan_carrier","old_plan_id","old_plan_member_id","old_plan_year","care_priorities","dental_need","vision_need","hearing_need","transport_need","otc_need","giveback_need","food_need","preferred_hospitals","network_concerns","recommended_carrier","recommended_plan","recommended_plan_id","new_effective","new_premium","new_moop","dental_benefit","vision_benefit","hearing_benefit","otc_benefit","food_benefit","transport_benefit","giveback_benefit","pcp_copay","specialist_copay","hospital_copay","recommendation_reason","doctor_network_verified","drug_coverage_verified","hip_hospital_day","hip_days","hip_hospital_total","hip_ambulance_cost","hip_ambulance","hip_outpatient_cost","hip_outpatient","hip_cancer_face","hip_cancer","hip_snf_cost","hip_snf","hip_notes","review_date","soa_status","soa_reason","workflow_status","private_notes","overview_notes","followup_date","hip_total"]);
const rowKeys={doctors:['crm_id','name','specialty','city','state','network'],pharmacies:['crm_id','name','city','state','preferred'],medications:['crm_id','name','strength','frequency','quantity','notes']};
const dateFields=new Set(['dob','part_a','part_b','new_effective','review_date','followup_date']);
const uuid=value=>typeof value==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
const outcomes=['Left Voicemail','Left Text Message','Phone Number Not Active','Requires In-Person Meeting','No Answer',"Doesn't Want Help",'Do Not Contact'];
const textValue=(v,max=10000)=>{if(typeof v!=='string'&&typeof v!=='number'&&typeof v!=='boolean'&&v!=null)throw Error('Invalid review value');const s=String(v??'');if(s.length>max)throw Error('Review field is too long');return s;};
function sanitize(raw){
 if(!raw||typeof raw!=='object'||Array.isArray(raw))throw Error('Invalid Athena form');
 const data={};
 for(const [key,value] of Object.entries(raw)){
  if(allowedFields.has(key)){
   const v=textValue(value);if(dateFields.has(key)&&v&&!/^\d{4}-\d{2}-\d{2}$/.test(v))throw Error('Invalid review date');data[key]=v;
  }else if(Object.hasOwn(rowKeys,key)){
   if(!Array.isArray(value)||value.length>200)throw Error('Invalid review list');
   data[key]=value.map(row=>{if(!row||typeof row!=='object'||Array.isArray(row))throw Error('Invalid review entry');return Object.fromEntries(rowKeys[key].filter(k=>Object.hasOwn(row,k)).map(k=>[k,textValue(row[k],2000)]));});
  }else if(key==='skipped_sections'){
   if(!Array.isArray(value)||value.some(x=>!Number.isInteger(x)||x<1||x>9))throw Error('Invalid skipped sections');data[key]=[...new Set(value)];
  }else throw Error('Unsupported review field');
 }
 return data;
}
function currentDate(){
 const parts=Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:'America/Chicago',year:'numeric',month:'numeric',day:'numeric'}).formatToParts(new Date()).map(p=>[p.type,p.value]));
 const y=Number(parts.year),m=Number(parts.month),d=Number(parts.day);
 return {cycle:y-(m<8?1:0),today:[y,String(m).padStart(2,'0'),String(d).padStart(2,'0')].join('-'),cutoff:new Date(Date.UTC(y-65,m-1,Math.min(d,new Date(Date.UTC(y-65,m,0)).getUTCDate()))).toISOString().slice(0,10)};
}
async function get(p){const {data,error}=await p;if(error)throw Error('Agency data request failed');return data;}
export async function officeAthenaStageOne({sb,actor,scope,log},action,data){
 if(!actor.permission.can_view_sensitive||!actor.permission.can_edit)throw Error('Editable Athena review access is not authorized');
 const id=data.client_id,queue=data.queue,{cycle,today,cutoff}=currentDate();
 const direct=action==='medicare_direct_open';
 const agent=data.agent_id;
 if(direct){if(!uuid(id)||!uuid(agent)||!['new_intake','annual_review'].includes(data.kind))throw Error('Invalid direct review context');}
 else if(!uuid(id)||!['clients','non_clients'].includes(queue)||data.cycle!==cycle)throw Error('Invalid current AEP review context');
 if(action==='medicare_stage_one_save'){
  if(typeof data.advance!=='boolean'||(data.outcome!=null&&(!outcomes.includes(data.outcome)||data.advance)))throw Error('Invalid contact outcome');
  if(data.review_id!=null&&!uuid(data.review_id))throw Error('Invalid saved review');
  const form=sanitize(data.form);
  const result=await sb.rpc('office_save_athena_stage_one',{p_client_id:id,p_cycle:cycle,p_queue:queue,p_expected_progress:data.progress_updated_at||null,p_expected_review:data.review_id||null,p_expected_review_updated:data.review_updated_at||null,p_form:form,p_outcome:data.outcome||null,p_advance:data.advance,p_actor:actor.id,p_agency:scope});
  if(result.error)throw Error('Could not save the Athena review. The client or review may have changed. Reopen it before retrying.');
  return {saved:true,...result.data};
 }
 const [client,progress,manual,completedDirect]=await Promise.all([
  get(sb.from('clients').select('id,assigned_agent_id,first_name,last_name,date_of_birth,phone,email,address1,city,state,zip_code,county,gender,veteran,notes,products,status,needs_aep_medicare_review,old_plan_carrier,old_plan_id,old_plan_member_id,old_plan_year').eq('id',id).maybeSingle()),
  get(sb.from('aep_client_cycle_progress').select('stage,athena_review_id,updated_at,contact_outcome').eq('client_id',id).eq('cycle_year',cycle).maybeSingle()),
  get(sb.from('client_review_manual').select('client_id').eq('client_id',id).eq('review_year',cycle).eq('completed',true).limit(1)),
  get(sb.from('athena_medicare_reviews').select('id').eq('client_id',id).eq('direct_completed_cycle_year',cycle).eq('workflow_status','completed').limit(1))
 ]);
 const med=Array.isArray(client?.products)&&client.products.includes('medicare'),eligible=!!client&&(client.needs_aep_medicare_review===true||(client.date_of_birth&&client.date_of_birth<=cutoff));
 if(!client||String(client.status||'').toLowerCase()==='deceased')throw Error('Client is unavailable');
 if(direct){if(client.assigned_agent_id!==agent)throw Error('Client assignment changed');}
 else if((queue==='clients'?!med:med||!eligible)||manual.length||completedDirect.length||(progress&&progress.stage!=='intake'))throw Error('Client is no longer in Stage One');
 let review=null;
 if(direct&&data.review_id){
  if(!uuid(data.review_id))throw Error('Invalid saved review');
  review=await get(sb.from('athena_medicare_reviews').select('id,client_id,review_kind,workflow_status,updated_at,form_data').eq('id',data.review_id).eq('client_id',id).maybeSingle());
  if(!review||review.review_kind!==data.kind||review.workflow_status==='completed')throw Error('Saved review is unavailable');
 }else if(!direct&&progress?.athena_review_id){
  review=await get(sb.from('athena_medicare_reviews').select('id,client_id,review_kind,workflow_status,updated_at,form_data').eq('id',progress.athena_review_id).eq('client_id',id).maybeSingle());
  if(!review||review.review_kind!=='annual_review'||review.workflow_status==='completed')throw Error('Original saved review is unavailable');
 }
 const [details,plan,doctors,medications,pharmacies]=await Promise.all([
  get(sb.from('medicare_details').select('part_a_date,part_b_date,medicaid_level,sunfire_code').eq('client_id',id).maybeSingle()),
  get(sb.from('health_plans').select('carrier,plan_name,plan_id,member_id,plan_type,premium').eq('client_id',id).order('created_at',{ascending:false}).limit(1)),
  get(sb.from('client_doctors').select('id,doctor_name,specialty,city,state,notes').eq('client_id',id).order('created_at').limit(201)),
  get(sb.from('client_medications').select('id,medication_name,strength,dosage,frequency,notes,status').eq('client_id',id).order('created_at').limit(201)),
  get(sb.from('client_pharmacies').select(scope==='arctos'?'pharmacy_name,pharmacy_location,pharmacy_name_2,pharmacy_location_2':'pharmacy_name,pharmacy_location,pharmacy_name_2,pharmacy_location_2,city,state').eq('client_id',id).limit(201))
 ]);
 if([doctors,medications,pharmacies].some(x=>x.length>200))throw Error('Too many medical records for one review; open client record');
 const current=plan[0]||{},d=details||{};
 const values={first_name:client.first_name,last_name:client.last_name,dob:client.date_of_birth,phone:client.phone,email:client.email,address:client.address1,city:client.city,state:client.state,zip:client.zip_code,county:client.county,gender:client.gender,veteran:client.veteran===true?'yes':client.veteran===false?'no':'',overview_notes:client.notes,part_a:d.part_a_date,part_b:d.part_b_date,medicaid_level:d.medicaid_level,sunfire_code:d.sunfire_code,current_carrier:current.carrier,current_plan:current.plan_name,current_plan_id:current.plan_id,current_member_id:current.member_id,current_plan_type:current.plan_type,current_premium:current.premium,old_plan_carrier:client.old_plan_carrier,old_plan_id:client.old_plan_id,old_plan_member_id:client.old_plan_member_id,old_plan_year:client.old_plan_year,review_date:today};
 const saved=review?.form_data||{};
 const form={};for(const key of allowedFields){const v=saved[key];form[key]=textValue(v===undefined||v===null||v===''?(values[key]??''):v);}
 form.overview_notes=String(direct&&review&&Object.hasOwn(saved,'overview_notes')?saved.overview_notes??'':client.notes||saved.overview_notes||'');
 const lists={
  doctors:doctors.map(x=>({crm_id:x.id,name:x.doctor_name||'',specialty:x.specialty||'',city:x.city||'',state:x.state||'',network:x.notes||''})),
  medications:medications.filter(x=>x.status!=='inactive').map(x=>({crm_id:x.id,name:x.medication_name||'',strength:x.strength||x.dosage||'',frequency:x.frequency||'',notes:x.notes||''})),
  pharmacies:pharmacies.flatMap(x=>[{name:x.pharmacy_name||'',city:x.pharmacy_location||x.city||'',state:x.state||'',preferred:''},{name:x.pharmacy_name_2||'',city:x.pharmacy_location_2||'',state:'',preferred:''}].filter(r=>r.name))
 };
 for(const key of Object.keys(lists)){const rows=Array.isArray(saved[key])&&saved[key].length?saved[key]:lists[key];form[key]=rows.map(row=>Object.fromEntries(rowKeys[key].filter(k=>Object.hasOwn(row,k)).map(k=>[k,textValue(row[k],2000)])));}
 form.skipped_sections=Array.isArray(saved.skipped_sections)?saved.skipped_sections.filter(x=>Number.isInteger(x)&&x>=1&&x<=9):[];
 await log('view_protected','athena_review',review?.id||id,actor.id);
 return {client:{id,first_name:client.first_name,last_name:client.last_name,phone:client.phone,assigned_agent_id:client.assigned_agent_id},cycle,queue,review_id:review?.id||null,review_updated_at:review?.updated_at||null,progress_updated_at:progress?.updated_at||null,outcome:progress?.contact_outcome||null,form,...(direct?{mode:'direct',kind:data.kind,linked_stage:review&&progress?.athena_review_id===review.id?progress.stage:null}: {})};
}

export async function officeAthenaDirect(ctx,action,data){
 const {sb,actor,scope,log}=ctx;
 if(!actor.permission.can_edit||!actor.permission.can_view_sensitive)throw Error('Editable Athena review access is not authorized');
 const agent=data.agent_id;
 if(!uuid(agent)||!await get(sb.from('profiles').select('id').eq('id',agent).eq('active',true).in('role',['agent','admin','owner']).maybeSingle()))throw Error('Assigned agent is unavailable');
 if(action==='medicare_direct_open')return officeAthenaStageOne(ctx,action,data);
 if(action==='medicare_direct_saved'){
  const rows=[],pageSize=75;
  // Start with the few saved reviews, instead of reading every client and
  // issuing one review query for every 75 clients in the agency. Recheck the
  // assigned agent for each candidate page before returning any review.
  for(let offset=0;;offset+=pageSize){
   const page=await get(sb.from('athena_medicare_reviews').select('id,client_id,full_name,review_kind,workflow_status,updated_at').neq('workflow_status','completed').is('office_stage_two_at',null).order('updated_at',{ascending:false}).order('id').range(offset,offset+pageSize-1));
   const ids=[...new Set(page.map(r=>r.client_id).filter(uuid))];
   const assigned=ids.length?await get(sb.from('clients').select('id').eq('assigned_agent_id',agent).in('id',ids)):[];
   const allowed=new Set(assigned.map(c=>c.id));
   rows.push(...page.filter(r=>allowed.has(r.client_id)));
   if(page.length<pageSize)break;
  }
  rows.sort((a,b)=>String(b.updated_at).localeCompare(String(a.updated_at))||String(a.id).localeCompare(String(b.id)));
  await log('view_protected','athena_saved_reviews',agent,actor.id);
  return {rows};
 }
 if(action==='medicare_direct_clients'){
  const term=String(data.search||'').trim().replace(/[%_,()"'\\]/g,' ').slice(0,100);
  if(term.length<2)return {rows:[]};
  const parts=term.split(/\s+/).filter(Boolean),q=sb.from('clients').select('id,first_name,last_name,phone,assigned_agent_id').eq('assigned_agent_id',agent).neq('status','deceased');
  if(parts.length>1)q.ilike('first_name','%'+parts[0]+'%').ilike('last_name','%'+parts.slice(1).join(' ')+'%');
  else q.or('first_name.ilike.%'+term+'%,last_name.ilike.%'+term+'%,phone.ilike.%'+term+'%');
  return {rows:await get(q.order('last_name').limit(50))};
 }
 if(action==='medicare_direct_save'){
  if(!uuid(data.client_id)||!uuid(data.review_id)||!['new_intake','annual_review'].includes(data.kind)||typeof data.new_client!=='boolean'||typeof data.complete!=='boolean'||(data.send_stage_two!==undefined&&typeof data.send_stage_two!=='boolean')||data.complete)throw Error('Invalid review context');
  const form=sanitize(data.form);
  const args={p_client:data.client_id,p_agent:agent,p_review:data.review_id,p_expected:data.review_updated_at||null,p_kind:data.kind,p_new_client:data.new_client,p_form:form,p_actor:actor.id,p_agency:scope};
  const result=data.send_stage_two?await sb.rpc('office_send_athena_stage_two',args):await sb.rpc('office_save_athena_direct',{...args,p_complete:false});
  if(result.error){const m=String(result.error.message||'');const known=['A matching client already exists. Select the existing client instead','First and last names are required','The review changed. Reopen the saved review','Complete this AEP review through its assigned stage','Client assignment could not be verified','Save the new intake draft before completing it','Use the existing AEP review workflow for this client','This client already has a pending Stage Two Medicare Intake. Open the original review'];throw Error(known.includes(m)?m:'Could not save the review. Reopen saved reviews to check whether it was saved before retrying.');}
  return result.data;
 }
 throw Error('Unsupported Athena action');
}
