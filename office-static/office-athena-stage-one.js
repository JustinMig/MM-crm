(function(){
'use strict';
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const FIELD_GROUPS = {
  1: ['first_name','last_name','dob','phone','email','address','city','state','zip','county','gender','veteran'],
  2: ['part_a','part_b','medicaid_status','medicaid_level','medicare_status','eligibility_notes','sunfire_code','medicare_gov_username','medicare_gov_email','medicare_gov_notes'],
  3: ['current_carrier','current_plan','current_plan_id','current_year','current_member_id','current_plan_type','current_premium','current_like','current_dislike','old_plan_carrier','old_plan_id','old_plan_member_id','old_plan_year'],
  4: [],
  5: [],
  6: ['care_priorities','dental_need','vision_need','hearing_need','transport_need','otc_need','giveback_need','food_need','preferred_hospitals','network_concerns'],
  7: ['recommended_carrier','recommended_plan','recommended_plan_id','new_effective','new_premium','new_moop','dental_benefit','vision_benefit','hearing_benefit','otc_benefit','food_benefit','transport_benefit','giveback_benefit','pcp_copay','specialist_copay','hospital_copay','recommendation_reason','doctor_network_verified','drug_coverage_verified'],
  8: ['hip_hospital_day','hip_days','hip_hospital_total','hip_ambulance_cost','hip_ambulance','hip_outpatient_cost','hip_outpatient','hip_cancer_face','hip_cancer','hip_snf_cost','hip_snf','hip_notes'],
  9: ['review_date','soa_status','soa_reason','workflow_status','private_notes']
};
const DATE_FIELDS = new Set(['dob','part_a','part_b','new_effective','review_date','followup_date']);
const HIP_TOTALS = ['hip_hospital_total','hip_ambulance','hip_outpatient','hip_cancer','hip_snf'];
const SECTIONS = [
  ['Client & contact','Confirm who we are helping and link their CRM profile.'],
  ['Medicare & Medicaid','Eligibility dates and coverage assistance.'],
  ['Current coverage','What they have today and what works or does not.'],
  ['Doctors & pharmacies','People and locations that must remain accessible.'],
  ['Prescriptions','Medication information to verify coverage and costs.'],
  ['Needs & priorities','What matters most when comparing plans.'],
  ['Plan recommendation','Record the proposed plan and benefit comparison.'],
  ['Hospital protection','Optional indemnity needs and cost comparison.'],
  ['Review, SOA & follow-up','Document the conversation, next steps and outcome.']
];
const DOCTOR_COLS = [['name','Doctor name'],['specialty','Specialty'],['city','City'],['state','State'],['network','Network notes']];
const CARRIER_OPTIONS = ['Aetna','Humana','Cigna/Healthspring','Devoted','United Health Care'];
const NEED_KEYS = ['dental_need','vision_need','hearing_need','transport_need','otc_need','food_need','giveback_need'];
const needCheckbox = (key,label) => '<label class="at-field at-need-check"><input type="checkbox" name="'+key+'" value="yes"><span>'+esc(label)+'</span></label>';
const PHARMACY_COLS = [['name','Pharmacy'],['city','City'],['state','State'],['preferred','Preferred / notes']];
const MED_COLS = [['name','Medication'],['strength','Strength / dosage'],['notes','Notes']];

function control(name,label,kind='text',hint='') {
  const type = kind === 'date' ? 'text' : kind;
  const attrs = kind === 'date' ? ' data-at-date inputmode="numeric" maxlength="10" placeholder="MM/DD/YYYY"' :
    kind === 'number' ? ' inputmode="decimal" min="0" step="0.01" placeholder="0.00"' :
    kind === 'tel' ? ' inputmode="tel" autocomplete="tel"' : '';
  return '<label class="at-field"><span>' + esc(label) + '</span><input name="' + name + '" type="' + type + '"' + attrs + (hint ? ' placeholder="' + esc(hint) + '"' : '') + '></label>';
}
function choice(name,label,entries) {
  return '<label class="at-field"><span>' + esc(label) + '</span><select name="' + name + '">' +
    '<option value="">Select…</option>' + entries.map(x => '<option value="' + esc(x[0]) + '">' + esc(x[1]) + '</option>').join('') +
    '</select></label>';
}
function area(name,label,hint='') {
  return '<label class="at-field at-span"><span>' + esc(label) + '</span><textarea name="' + name + '" rows="3" placeholder="' + esc(hint) + '"></textarea></label>';
}
const yesNo = (name,label) => choice(name,label,[['yes','Yes'],['no','No'],['unknown','Not sure']]);
const options = (s) => s.map(x => [x,x]);
function repeatArea(kind,title,columns) {
  return '<div class="at-repeat-wrap at-span"><div class="at-repeat-title"><strong>' + esc(title) + '</strong></div>' +
    '<div data-at-repeat="' + kind + '" class="at-repeat"></div>' +
    '<button type="button" class="at-btn at-btn-soft" data-at-add="' + kind + '">+ Add ' + esc(title.slice(0,-1)) + '</button></div>';
}
function repeatRow(kind,index,data={}) {
  const cols = kind === 'doctors' ? DOCTOR_COLS : kind === 'pharmacies' ? PHARMACY_COLS : MED_COLS;
  const title=esc((kind === 'doctors' ? 'Doctor' : kind === 'pharmacies' ? 'Pharmacy' : 'Medication') + ' ' + (index+1));
  const fields=cols.map(([key,label]) => '<label class="at-field"><span>' + esc(label) + '</span><input name="' + key +
      '" value="' + esc(data[key] || '') + '" autocomplete="off"></label>').join('');
  if(kind==='doctors')return '<details class="at-repeat-row at-doctor-collapse" data-at-row="doctors" data-at-crm-id="'+esc(data.crm_id||'')+'"' +(index===0?' open':'')+'><summary><strong>'+title+(data.name?' — '+esc(data.name):'')+'</strong><span>Expand / Collapse</span></summary><div class="at-grid">'+fields+'</div><button class="at-text-btn" type="button" data-at-remove="doctors">Remove Doctor</button></details>';
  return '<div class="at-repeat-row" data-at-row="' + kind + '" data-at-crm-id="' + esc(data.crm_id || '') + '"><div class="at-row-head"><strong>' +
    title + '</strong><button class="at-text-btn" type="button" data-at-remove="' + kind + '">Remove</button></div><div class="at-grid">' + fields + '</div></div>';
}
function atSubsection(title,kind,fields){return '<fieldset class="at-subsection at-subsection-'+kind+' at-span"><legend>'+esc(title)+'</legend><div class="at-grid">'+fields+'</div></fieldset>';}
function sectionBody(index) {
  switch(index) {
    case 1: return control('first_name','First name') + control('last_name','Last name') + control('dob','Date of birth','date') +
      control('phone','Phone number','tel') + control('email','Email','email') + yesNo('veteran','Veteran') +
      control('address','Street address') + control('city','City') + control('state','State','text','MS') +
      control('zip','ZIP code','text','38801') + control('county','County') +
      choice('gender','Sex',[['male','Male'],['female','Female'],['other','Other / prefer not to say']]);
    case 2: return '<div class="at-note at-span">Medicare and Medicaid numbers are stored securely in the CRM vault.</div>' +
      atSubsection('Medicare','medicare', '<label class="at-field"><span>Medicare number (secure)</span><input name="medicare_number" type="text" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="25"></label>' +
      control('part_a','Part A effective date','date') + control('part_b','Part B effective date','date') ) +
      atSubsection('Medicaid','medicaid',
      '<label class="at-field"><span>Medicaid number (secure)</span><input name="medicaid_number" type="text" autocomplete="off" spellcheck="false" maxlength="35"></label>' +
      choice('medicaid_level','Medicaid level',[['QMB','QMB'],['QMB+','QMB+'],['SLMB','SLMB'],['SLMB+','SLMB+'],['FBDE','Full Benefit Dual Eligible'],['QI','QI'],['QDWI','QDWI'],['other','Other']]) +
      area('eligibility_notes','Eligibility / assistance notes') ) +
      atSubsection('SunFire','sunfire', control('sunfire_code','SunFire Code','text','Enter SunFire Code')) +
      atSubsection('Medicare.gov','medicare-gov', '<label class="at-field"><span>Username</span><input name="medicare_gov_username" autocomplete="off" autocapitalize="none" spellcheck="false"></label>' +
      '<label class="at-field"><span>Password</span><input name="medicare_gov_password_temporary" type="text" autocomplete="off" spellcheck="false"></label>' +
      '<label class="at-field"><span>Verification Type</span><select name="medicare_gov_verification_type_temporary"><option value="">Select…</option><option value="text">Text</option><option value="email">Email</option></select></label>' +
      '<label class="at-field" data-at-medicare-gov-verification="text"><span>Verification Phone Number</span><input name="medicare_gov_verification_phone_temporary" type="tel"></label>' +
      '<label class="at-field" data-at-medicare-gov-verification="email"><span>Verification Email</span><input name="medicare_gov_verification_email_temporary" type="email"></label>' +
      '<label class="at-field at-span"><span>Security Answer</span><input name="medicare_gov_security_answer_temporary" type="text" autocomplete="off" spellcheck="false"></label>');
    case 3: return '<div class="at-old-plan-details at-span"><h3>Old Plan Details</h3><div class="at-old-plan-grid">' +
      choice('old_plan_carrier','Insurance Company',[...CARRIER_OPTIONS,'Blue Cross Blue Shield','Wellcare','Original Medicare','Other'].map(x=>[x,x])) +
      control('old_plan_id','Plan ID') + control('old_plan_member_id','Member ID') + control('old_plan_year','Year','text','2026') +
      '</div></div>' + choice('current_carrier','Current carrier',CARRIER_OPTIONS.map(x=>[x,x])) + '<input type="hidden" name="current_plan">' +
      control('current_plan_id','Plan ID') + control('current_year','Plan year','text','2027') +
      control('current_member_id','Member ID') +
      choice('current_plan_type','Plan type',[['HMO','HMO'],['PPO','PPO'],['HMO-POS','HMO-POS'],['D-SNP','D-SNP'],['C-SNP','C-SNP'],['Medigap','Supplement'],['Original Medicare','Original Medicare'],['Other','Other']]) +
      control('current_premium','Monthly plan premium','number') +
      area('current_like','Benefits or features they want to keep') + area('current_dislike','Problems with current coverage');
    case 4: return repeatArea('doctors','Doctors',DOCTOR_COLS) + repeatArea('pharmacies','Pharmacies',PHARMACY_COLS) +
      '<p class="at-helper at-span">Record the doctor\'s preferred location. Verify network status directly with the plan before enrollment.</p>';
    case 5: return repeatArea('medications','Medications',MED_COLS) +
      '<p class="at-helper at-span">Confirm medication strengths, quantity, preferred pharmacy, formulary and any prior authorization requirements.</p>';
    case 6: return area('care_priorities','Top priorities','What matters most: cost, doctors, dental, prescriptions, etc.') +
      needCheckbox('dental_need','Dental / dentures') + needCheckbox('vision_need','Vision') +
      needCheckbox('hearing_need','Hearing') + needCheckbox('transport_need','Transportation') +
      needCheckbox('otc_need','OTC allowance') + needCheckbox('food_need','Food / utilities') +
      needCheckbox('giveback_need','Part B giveback') +
      area('preferred_hospitals','Preferred hospitals and specialists');
    case 7: return control('recommended_carrier','Recommended carrier') + control('recommended_plan','Recommended plan') +
      control('new_effective','Planned start date','date') +
      control('new_premium','Monthly premium','number') + control('new_moop','In-network medical MOOP','number') +
      control('dental_benefit','Dental') + control('vision_benefit','Vision') + control('hearing_benefit','Hearing') +
      control('otc_benefit','OTC amount / frequency') + control('food_benefit','Food / utility benefits') +
      control('transport_benefit','Transportation') + control('giveback_benefit','Part B giveback') +
      control('pcp_copay','PCP copay') + control('specialist_copay','Specialist copay') +
      control('hospital_copay','Inpatient hospital cost per day') +
      yesNo('doctor_network_verified','Doctor network verified?') + yesNo('drug_coverage_verified','Drugs / pharmacy verified?') +
      area('recommendation_reason','Why this plan was recommended');
    case 8: return control('hip_hospital_day','Hospital cost per day','number') + control('hip_days','Hospital days','number') +
      control('hip_hospital_total','Hospital total price','number') + '<div class="at-span"></div>' +
      control('hip_ambulance_cost','Ambulance cost','number') + control('hip_ambulance','Ambulance total','number') +
      control('hip_outpatient_cost','Outpatient cost','number') + control('hip_outpatient','Outpatient total','number') +
      control('hip_cancer_face','Cancer face amount','number') + control('hip_cancer','Cancer total','number') +
      control('hip_snf_cost','Skilled nursing cost','number') + control('hip_snf','Skilled nursing total','number') +
      '<div class="at-hip-total at-span">Total planned HIP amount <strong data-at-hip-total>$0.00</strong></div>' +
      area('hip_notes','Hospital indemnity comparison / notes');
    case 9: return '<div class="at-span" style="border:1.5px solid #8baaa2;border-radius:11px;padding:14px;background:#eaf3ef"><strong>Scope of Appointment — Complete SOA</strong><p class="at-helper">Use the same secure SOA process as Client Records. Signed SOAs are saved in the client\'s Documents folder.</p><div style="display:flex;flex-wrap:wrap;gap:9px;margin:10px 0"><button type="button" class="at-btn at-btn-primary" data-at-soa-text>Text SOA</button><button type="button" class="at-btn at-btn-soft" data-at-soa-sign>Sign Now</button><button type="button" class="at-btn at-btn-soft" data-at-soa-view>View Signed SOA</button></div><p class="at-helper" data-at-soa-message role="status">For a new client, the client record will be created before signing or texting.</p></div>' + control('review_date','Conversation date','date') +
      choice('soa_status','Scope of Appointment (SOA)',[['signed','Signed'],['not_signed','Not signed'],['not_required','Not required / confirmed'],['pending','Pending']]) +
      area('soa_reason','SOA details / reason if not signed') +
      area('private_notes','Additional review notes') +
      '<div class="at-span at-appointment-action"><strong>Another appointment</strong><p class="at-helper">Schedule a follow-up in the CRM appointment calendar.</p><button type="button" class="at-btn at-btn-soft" data-at-schedule-appointment>+ Set Appointment</button></div>' +
      '<p class="at-helper at-span">Recording an SOA status here does not replace the signed Scope of Appointment. Confirm plan and eligibility details in official carrier/CMS documents.</p>';
    default: return '';
  }
}
function stepMarkup(index) {
  const [title,subtitle] = SECTIONS[index-1];
  return '<details class="at-step" data-at-step="' + index + '"' + (index === 1 ? ' open' : '') + '>' +
    '<summary><span class="at-step-no">' + String(index).padStart(2,'0') + '</span><span class="at-step-title"><strong>' + esc(title) +
    '</strong><small>' + esc(subtitle) + '</small></span><span class="at-step-state" data-at-state>Not started</span><span class="at-arrow">⌄</span></summary>' +
    '<div class="at-step-inner"><label class="at-skip"><input type="checkbox" data-at-skip="' + index +
    '"><span>Already in CRM — skip this section</span></label>' +
    '<div data-at-step-fields><div class="at-grid">' + sectionBody(index) + '</div></div>' +
    '<div class="at-skipped" data-at-skipped hidden>Already recorded in the CRM. You can skip this section or uncheck the box to update it here.</div>' +
    '<div class="at-step-actions"><button type="button" class="at-btn at-btn-outline" data-at-next="' + index + '">' +
    (index === SECTIONS.length ? 'Finish review' : 'Continue →') + '</button></div></div></details>';
}


function officeAthenaStageOneEditor(host,ctx,options){
 const initial=ctx.form||{},dateInput=value=>/^\d{4}-\d{2}-\d{2}$/.test(String(value||''))?value.slice(5,7)+'/'+value.slice(8,10)+'/'+value.slice(0,4):String(value||'');
 const outcomes=['Left Voicemail','Left Text Message','Phone Number Not Active','Requires In-Person Meeting','No Answer',"Doesn't Want Help",'Do Not Contact'];
 const ids=['medicare_number','medicaid_number'];
 const gov={medicare_gov_username:'username',medicare_gov_password_temporary:'password',medicare_gov_security_answer_temporary:'security_answer',medicare_gov_verification_type_temporary:'verification_type'};
 const secrets=[...ids,...Object.keys(gov),'medicare_gov_verification_phone_temporary','medicare_gov_verification_email_temporary'];
 const secureStatus={identifiers:false,medicare_gov:false},original={};
 const client=ctx.client,name=[client.first_name,client.last_name].filter(Boolean).join(' '),direct=ctx.mode==='direct',newClient=direct&&ctx.new_client===true;
 let dirty=false,busy=false;
 host.innerHTML='<div id="athena-medicare-host"><div class="at-app"><div class="at-hero"><div class="at-eyebrow">OFFICE / '+esc(options.label.toUpperCase())+' / STAGE ONE</div><div class="at-hero-row"><div><h2>Athena’s Medicare</h2><p>Annual Medicare review — '+esc(name)+'</p></div><span class="at-hero-mark">A<span>+</span></span></div></div><div class="at-toolbar"><button type="button" class="at-btn at-btn-soft" data-office-at-back>← Back to AEP list</button><div class="at-toolbar-right"><button type="button" class="at-btn at-btn-soft" data-office-at-draft>Save Draft</button><button type="button" class="at-btn at-btn-primary" data-office-at-advance>Save for Stage Two</button></div></div><div class="at-form-layout"><div class="at-form-main"><div class="at-linked"><div><small>LINKED CRM CLIENT</small><strong>'+esc(name)+'</strong><span>'+esc(client.phone||'')+'</span></div></div><div class="at-overview"><p>Record the conversation in the original agency review. Save for Stage Two sends this same review to the assigned agent.</p></div><form class="at-form" autocomplete="off" novalidate><section class="at-overview-client-note"><strong>Notes</strong><textarea name="overview_notes" rows="4" placeholder="Client overview notes…"></textarea></section><div class="at-steps">'+SECTIONS.map((_,i)=>stepMarkup(i+1)).join('')+'</div><section class="at-attachments"><div><strong>Supporting documents</strong><p>Open the agency client’s document and SOA tools.</p></div><button type="button" class="at-btn at-btn-soft" data-office-at-files>Open Documents &amp; SOA</button></section><section style="margin:16px 0;padding:12px 0;border-top:1px solid #ccd5df"><strong>Contact outcome</strong><p class="at-helper">Doesn’t Want Help and Do Not Contact move the client to No Review Needed or Do Not Contact. Other outcomes keep the client in Stage One.</p><div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(175px,100%),1fr));gap:8px">'+outcomes.map(o=>'<button type="button" class="at-btn at-btn-soft" data-office-at-outcome="'+esc(o)+'">'+esc(o)+'</button>').join('')+'</div><button type="button" class="at-btn at-btn-soft" data-at-create-appointment style="margin-top:8px;width:100%">Create Appointment</button></section><div class="at-save-footer"><span data-office-at-status role="status" aria-live="polite">Review loaded.</span><button type="button" class="at-btn at-btn-primary" data-office-at-advance>Save for Stage Two</button></div></form></div><aside class="at-sidebar"><div class="at-side-card"><span class="at-side-overline">WORKFLOW</span><h3>Your review checklist</h3><div data-at-progress><strong>0 of 9</strong><small>sections recorded or skipped</small></div><div class="at-progress-track"><i data-at-progress-bar></i></div><p>Use Already in CRM to skip a section.</p></div></aside></div></div></div>';
 if(direct){
  host.querySelector('.at-eyebrow').textContent='OFFICE / '+options.label.toUpperCase()+' / '+(ctx.kind==='new_intake'?'NEW INTAKE':'ANNUAL REVIEW');
  host.querySelector('.at-hero p').textContent=(ctx.kind==='new_intake'?'New Medicare intake':'Annual Medicare review')+(name?' — '+name:'');
  host.querySelector('[data-office-at-back]').textContent='← Back to Medicare Workspace';
  host.querySelectorAll('[data-office-at-draft]').forEach(b=>b.textContent='Save to Medicare Reviews');
  host.querySelectorAll('[data-office-at-advance]').forEach(b=>{b.textContent='Send to Stage Two Review';if(ctx.linked_stage)b.hidden=true;});
  const footer=host.querySelector('.at-save-footer'),send=footer.querySelector('[data-office-at-advance]');
  const draft=document.createElement('button');draft.type='button';draft.className='at-btn at-btn-soft';draft.dataset.officeAtDraft='';draft.textContent='Save to Medicare Reviews';footer.insertBefore(draft,send);
  const linked=host.querySelector('.at-linked');if(newClient){linked.querySelector('small').textContent='NEW CLIENT — ASSIGNED TO '+options.agentName;linked.querySelector('strong').textContent='Enter client information';}
  host.querySelector('.at-overview p').textContent=newClient?'Save to Medicare Reviews to create the client and intake for the selected agent, or Send to Stage Two Review to hand it off immediately. To enter encrypted identifiers, save and reopen the draft first.':ctx.linked_stage?'Save changes here, or use the existing AEP workflow to advance this AEP-linked review.':'Save to Medicare Reviews to resume later, or Send to Stage Two Review to hand off this same review to the selected agent. Neither action completes the review.';
  host.querySelector('[data-office-at-outcome]')?.closest('section')?.remove();
  if(newClient){host.querySelector('.at-attachments')?.remove();host.querySelectorAll('[data-at-soa-text],[data-at-soa-sign],[data-at-soa-view],[data-at-schedule-appointment]').forEach(b=>b.disabled=true);}
 }
 const form=host.querySelector('.at-form'),field=k=>form.elements.namedItem(k);
 const status=host.querySelector('[data-office-at-status]');
 const say=(s,error=false)=>{if(!host.isConnected)return;status.textContent=s;status.classList.toggle('at-error',error)};
 const active=()=>host.isConnected&&options.active();
 const nonsecret=Object.values(FIELD_GROUPS).flat().filter(k=>!k.startsWith('medicare_gov_'));
 for(const k of [...nonsecret,'overview_notes']){
  const e=field(k);if(!e)continue;const v=initial[k]??'';
  if(e.type==='checkbox')e.checked=v==='yes'||v===true;
  else {if(e.tagName==='SELECT'&&v&&!Array.from(e.options).some(o=>o.value===String(v)))e.add(new Option(String(v)+' (Existing)',String(v)));e.value=DATE_FIELDS.has(k)?dateInput(v):String(v);}
 }
 for(const kind of ['doctors','pharmacies','medications']){
  const rows=Array.isArray(initial[kind])&&initial[kind].length?initial[kind]:[{}];
  form.querySelector('[data-at-repeat="'+kind+'"]').innerHTML=rows.map((r,i)=>repeatRow(kind,i,r)).join('');
 }
 const skip=new Set(initial.skipped_sections||[]);
 form.querySelectorAll('[data-at-skip]').forEach(e=>e.checked=skip.has(Number(e.dataset.atSkip)));
 const getRows=kind=>Array.from(form.querySelectorAll('[data-at-row="'+kind+'"]')).map(node=>{
  const row={};node.querySelectorAll('input').forEach(input=>row[input.name]=input.value.trim());
  if(!Object.values(row).some(Boolean))return null;
  if(!node.dataset.atCrmId)node.dataset.atCrmId=crypto.randomUUID();
  row.crm_id=node.dataset.atCrmId;return row;
 }).filter(Boolean);
 const skips=()=>Array.from(form.querySelectorAll('[data-at-skip]:checked'),e=>Number(e.dataset.atSkip));
 function update(){
  let done=0;const skipped=new Set(skips());
  form.querySelectorAll('[data-at-step]').forEach(step=>{
   const n=Number(step.dataset.atStep),s=skipped.has(n);
   step.classList.toggle('at-is-skipped',s);step.querySelector('[data-at-step-fields]').hidden=s;step.querySelector('[data-at-skipped]').hidden=!s;
   const filled=FIELD_GROUPS[n].some(k=>{const f=field(k);return f?.type==='checkbox'?f.checked:!!String(f?.value||'').trim()})||(n===4&&(getRows('doctors').length||getRows('pharmacies').length))||(n===5&&getRows('medications').length);
   if(s||filled)done++;step.querySelector('[data-at-state]').textContent=s?'In CRM ✓':filled?'In progress':'Not started';
  });
  host.querySelector('[data-at-progress] strong').textContent=done+' of 9';host.querySelector('[data-at-progress-bar]').style.width=(done/9*100)+'%';
  const total=HIP_TOTALS.reduce((n,k)=>n+(Number(field(k)?.value)||0),0);host.querySelector('[data-at-hip-total]').textContent=total.toLocaleString('en-US',{style:'currency',currency:'USD'});
  const type=field('medicare_gov_verification_type_temporary')?.value;
  form.querySelectorAll('[data-at-medicare-gov-verification]').forEach(e=>e.hidden=e.dataset.atMedicareGovVerification!==type);
 }
 function convertDate(v,k){
  if(!v)return '';if(/^\d{4}-\d{2}-\d{2}$/.test(v))return v;
  const m=/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(v);if(!m)throw Error('Enter '+k.replaceAll('_',' ')+' as MM/DD/YYYY.');
  const y=+m[3],mo=+m[1],d=+m[2],dt=new Date(Date.UTC(y,mo-1,d));if(dt.getUTCFullYear()!==y||dt.getUTCMonth()!==mo-1||dt.getUTCDate()!==d)throw Error('Invalid '+k.replaceAll('_',' ')+'.');
  return m[3]+'-'+m[1].padStart(2,'0')+'-'+m[2].padStart(2,'0');
 }
 function collect(){
  const data={},skip=new Set(skips());
  for(const [n,keys] of Object.entries(FIELD_GROUPS))for(const k of keys){
   if(k.startsWith('medicare_gov_')||!field(k)||skip.has(Number(n)))continue;
   const el=field(k);let v=el.type==='checkbox'?(el.checked?'yes':'no'):el.value.trim();
   if(DATE_FIELDS.has(k))v=convertDate(v,k);data[k]=v;
  }
  for(const [n,k] of [[4,'doctors'],[4,'pharmacies'],[5,'medications']])if(!skip.has(n))data[k]=getRows(k);
  data.overview_notes=field('overview_notes').value;data.skipped_sections=[...skip];
  if(!skip.has(8))data.hip_total=HIP_TOTALS.reduce((n,k)=>n+(Number(field(k)?.value)||0),0).toFixed(2);
  return data;
 }
 async function loadSecure(kind){
  try{
   const result=await options.request('secure_client',{client_id:client.id,kind});if(!active())return;
   const value=result.data||{},fields=kind==='identifiers'?Object.fromEntries(ids.map(k=>[k,k])):gov;
   for(const [local,remote] of Object.entries(fields)){const e=field(local);if(e){e.value=String(value[remote]||'');original[local]=e.value;e.disabled=false;}}
   if(kind==='medicare_gov'){
    for(const t of ['phone','email']){const k='medicare_gov_verification_'+t+'_temporary',e=field(k);e.value=value.verification_type===(t==='phone'?'text':'email')?String(value.verification_destination||''):'';original[k]=e.value;e.disabled=false;}
   }
   secureStatus[kind]=true;update();
  }catch{if(active())say('Some encrypted fields could not be loaded. They will remain unchanged.',true);}
 }
 for(const k of secrets)if(field(k))field(k).disabled=true;
 const govPassword=field('medicare_gov_password_temporary');if(govPassword)govPassword.type='password';
 const secureAnswer=field('medicare_gov_security_answer_temporary');if(secureAnswer)secureAnswer.type='password';
 const secureSave=document.createElement('button');secureSave.type='button';secureSave.className='at-btn at-btn-soft';secureSave.textContent='Save changed secure identifiers / Medicare.gov fields';secureSave.dataset.officeAtSecure='1';
 form.querySelector('[data-at-step="2"] [data-at-step-actions]')?.append(secureSave);
 // The source markup uses a class, not a data attribute.
 if(!secureSave.isConnected)form.querySelector('[data-at-step="2"] .at-step-actions')?.prepend(secureSave);
 async function saveSecure(){
  if(newClient||skips().includes(2))return;
  const changes={identifiers:{},medicare_gov:{}};
  if(secureStatus.identifiers)for(const k of ids)if(field(k).value!==original[k])changes.identifiers[k]=field(k).value.trim();
  if(secureStatus.medicare_gov){
   for(const [local,remote] of Object.entries(gov))if(field(local).value!==original[local])changes.medicare_gov[remote]=field(local).value;
   const t=field('medicare_gov_verification_type_temporary').value,k='medicare_gov_verification_'+(t==='email'?'email':'phone')+'_temporary';
   if(Object.hasOwn(changes.medicare_gov,'verification_type')||field(k).value!==original[k])changes.medicare_gov.verification_destination=t?field(k).value:'';
  }
  for(const [kind,values] of Object.entries(changes))if(Object.keys(values).length){
   const res=await options.request('save_sensitive',{client_id:client.id,kind,values});if(!res.saved)throw Error('Secure fields could not be saved.');
   for(const k of secrets)if(field(k)&&!field(k).disabled)original[k]=field(k).value;
  }
 }
 function busyState(on){busy=on;host.querySelectorAll('[data-office-at-draft],[data-office-at-advance],[data-office-at-outcome],[data-office-at-secure],[data-office-at-back]').forEach(b=>b.disabled=on||(newClient&&b.hasAttribute('data-office-at-secure')));}
 async function save(advance=false,outcome=null){
  if(busy||!active())return;
  if(direct&&advance&&ctx.linked_stage){say('Use the existing AEP review workflow for this client.',true);return;}
  if((advance||outcome==="Doesn't Want Help"||outcome==='Do Not Contact')&&!confirm(advance?(direct?'Send this review to the selected agent’s Stage Two Medicare Intake?':'Send this review to Stage Two?'):'Move this client to No Review Needed or Do Not Contact?'))return;
  busyState(true);say('Saving Athena review securely…');
  try{
   const formData=collect();
   if(advance&&formData.soa_status==='not_signed'&&!formData.soa_reason)throw Error('Record why the Scope of Appointment was not signed.');
   await saveSecure();
   const response=direct?await options.request('medicare_direct_save',{client_id:client.id,agent_id:client.assigned_agent_id,review_id:ctx.review_id,review_updated_at:ctx.review_updated_at,kind:ctx.kind,new_client:newClient,complete:false,send_stage_two:advance,form:formData}):await options.request('medicare_stage_one_save',{client_id:client.id,queue:ctx.queue,cycle:ctx.cycle,review_id:ctx.review_id,review_updated_at:ctx.review_updated_at,progress_updated_at:ctx.progress_updated_at,form:formData,outcome,advance});
   if(!response.saved||!response.id)throw Error('Review save was not confirmed.');
   dirty=false;options.saved(response.stage,response); 
  }catch(e){say(e.message||'Could not save review.',true);}finally{busyState(false);}
 }
 form.addEventListener('input',e=>{dirty=true;if(e.target.matches('[data-at-date]')){const d=e.target.value.replace(/\D/g,'').slice(0,8);e.target.value=d.slice(0,2)+(d.length>2?'/'+d.slice(2,4):'')+(d.length>4?'/'+d.slice(4):'');}update();});
 form.addEventListener('change',()=>{dirty=true;update();});
 host.addEventListener('click',e=>{
  const b=e.target.closest('button');if(!b||!host.contains(b))return;
  if(b.hasAttribute('data-office-at-back')){if(!busy&&(!dirty||confirm('Discard unsaved changes to this review?')))options.back();return;}
  if(b.hasAttribute('data-office-at-draft')){void save();return;}
  if(b.hasAttribute('data-office-at-advance')){void save(true);return;}
  if(b.hasAttribute('data-office-at-outcome')){void save(false,b.dataset.officeAtOutcome);return;}
  if(b.hasAttribute('data-office-at-secure')){if(!busy){busyState(true);void saveSecure().then(()=>say('Changed secure fields saved to the agency vault.')).catch(e=>say(e.message,true)).finally(()=>busyState(false));}return;}
  if(b.hasAttribute('data-at-add')){const kind=b.dataset.atAdd,box=form.querySelector('[data-at-repeat="'+kind+'"]');box.insertAdjacentHTML('beforeend',repeatRow(kind,box.children.length,{}));dirty=true;update();return;}
  if(b.hasAttribute('data-at-remove')){b.closest('[data-at-row]')?.remove();dirty=true;update();return;}
  if(b.hasAttribute('data-at-next')){const n=Number(b.dataset.atNext);form.querySelector('[data-at-step="'+n+'"]').open=false;if(n<9){const next=form.querySelector('[data-at-step="'+(n+1)+'"]');next.open=true;next.scrollIntoView({block:'start'});}else status.scrollIntoView({block:'center'});return;}
  if(b.hasAttribute('data-at-create-appointment')||b.hasAttribute('data-at-schedule-appointment')){if(!newClient)options.appointment(client);return;}
  if(b.hasAttribute('data-office-at-files')||['data-at-soa-text','data-at-soa-sign','data-at-soa-view'].some(k=>b.hasAttribute(k))){options.files(client,b);return;}
 });
 update();if(!newClient){void loadSecure('identifiers');void loadSecure('medicare_gov');}else{secureSave.disabled=true;secureSave.textContent='Save to Medicare Reviews first to enter encrypted identifiers';say('Save to Medicare Reviews and reopen to enter encrypted fields.');}
 return {canLeave:()=>!busy&&(!dirty||confirm('Discard unsaved changes to this review?'))};
}

window.officeAthenaStageOneEditor=officeAthenaStageOneEditor;
})();