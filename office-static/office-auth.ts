// @ts-nocheck -- Shared authorization for the Office Supabase Edge Functions.
const uuid=value=>typeof value==='string'&&/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);

// A decoded claim only selects the permission request to start in parallel.
// It never authenticates anyone: Auth must verify the same subject, and the
// permission endpoint independently validates the original bearer through RLS.
function subjectHint(token){
 try{
  const payload=token.split('.')[1];
  if(!payload||payload.length>16384)return null;
  const normalized=payload.replace(/-/g,'+').replace(/_/g,'/');
  const sub=JSON.parse(atob(normalized.padEnd(Math.ceil(normalized.length/4)*4,'='))).sub;
  return uuid(sub)?sub:null;
 }catch{return null;}
}

export function createOfficeAuthorizer({url,publicKey,scope,fetcher=fetch,timeoutMs=12000}){
 const pending=new Map();
 async function identity(headers){
  const response=await fetcher(url+'/auth/v1/user',{headers,cache:'no-store',signal:AbortSignal.timeout(timeoutMs)});
  if(!response.ok)throw Error('Office login expired or invalid');
  const person=await response.json();
  if(!uuid(person?.id))throw Error('Invalid office identity');
  return person;
 }
 async function permissionFor(headers,id){
  const response=await fetcher(url+'/rest/v1/office_crm_access?select=user_id,active,arctos_access,platinum_access,can_edit,can_view_sensitive&user_id=eq.'+encodeURIComponent(id),{headers,cache:'no-store',signal:AbortSignal.timeout(timeoutMs)});
  if(response.status===401)throw Error('Office login expired or invalid');
  if(!response.ok)throw Error('Office permissions are unavailable');
  const rows=await response.json();
  const permission=Array.isArray(rows)&&rows.length===1?rows[0]:null;
  if(permission?.user_id!==id||!permission.active||(scope==='arctos'&&!permission.arctos_access)||(scope==='platinum'&&!permission.platinum_access))throw Error('Office access is not granted for this agency');
  return permission;
 }
 async function verify(token){
  const headers={apikey:publicKey,Authorization:'Bearer '+token,Accept:'application/json'};
  const hint=subjectHint(token);
  let person,permission;
  if(hint){
   const identityTask=identity(headers);
   // Both requests start together, but the identity result has precedence.
   // An expired JWT can fail the ACL request first; returning that 403 would
   // prevent the Office client from refreshing its session after a 401.
   const permissionTask=permissionFor(headers,hint).then(value=>({value}),error=>({error}));
   person=await identityTask;
   if(person.id!==hint)throw Error('Office login expired or invalid');
   const checked=await permissionTask;
   if(checked.error)throw checked.error;
   permission=checked.value;
  }else{
   person=await identity(headers);
   permission=await permissionFor(headers,person.id);
  }
  return {id:String(person.id),email:String(person.email||''),permission};
 }
 return function authorize(req){
  const header=req.headers.get('authorization')||'';
  if(!/^Bearer\s+\S+$/i.test(header))return Promise.reject(Error('Sign in to Office CRM to continue'));
  const token=header.replace(/^Bearer\s+/i,'');
  const existing=pending.get(token);
  if(existing)return existing;
  // Share only concurrent work. Completed permissions and tokens are removed,
  // so a subsequent read or write checks current Office access again.
  if(pending.size>=128)return verify(token);
  const task=verify(token).finally(()=>{if(pending.get(token)===task)pending.delete(token);});
  pending.set(token,task);
  return task;
 };
}
