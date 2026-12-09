(()=>{"use strict";
const endpoints={arctos:"https://bogusfmvdrlvxscopgaw.supabase.co",platinum:"https://sggzshbdfgkyyvxbebul.supabase.co"};
const e=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
let state=null,serial=0;
const $=s=>document.querySelector(s),say=s=>{if($("#noteMessage"))$("#noteMessage").textContent=s};
async function request(action,other={}){
 const a=state;if(!a)throw Error("Select an agency and agent");
 const session=JSON.parse(sessionStorage.getItem("office_login_session")||"null");
 if(!session?.access_token)throw Error("Sign in again to manage notes");
 const r=await fetch(endpoints[a.agency]+"/functions/v1/office-agent-notes",{method:"POST",headers:{"content-type":"application/json","authorization":"Bearer "+session.access_token},cache:"no-store",body:JSON.stringify({action,agent_id:a.agent,...other})});
 const j=await r.json().catch(()=>({error:"Invalid server response"}));
 if(!r.ok)throw Error(j.error||"The note request failed");
 return j;
}
async function load(){
 const a=state,seq=++serial;if(!a)return;
 say("Loading notes…");if($("#noteList"))$("#noteList").innerHTML='<div class="loading-state">Loading agent notes…</div>';
 try{
  const result=await request("list");if(state!==a||seq!==serial)return;
  a.records=result.notes||[];a.editable=result.can_edit!==false;
  const list=$("#noteList");if(!list)return;
  list.innerHTML=a.records.length?a.records.map((n,i)=>
   '<article class="office-managed-note" data-managed-note="'+i+'"><details><summary><b>'+e(n.title||"Note")+'</b><small>⌄</small></summary><div class="office-managed-body">'+e(n.body||"")+(n.client_name?'<p>Client: '+e(n.client_name)+'</p>':"")+'</div></details>'+
   (a.editable?'<div class="office-managed-actions"><button type="button" data-edit-agent-note="'+i+'">Edit</button><button type="button" data-remove-agent-note="'+i+'">Delete</button></div>':"")+'</article>').join(""):'<div class="empty">No notes found for this agent.</div>';
  list.querySelectorAll("[data-edit-agent-note]").forEach(b=>b.onclick=()=>edit(Number(b.dataset.editAgentNote)));
  list.querySelectorAll("[data-remove-agent-note]").forEach(b=>b.onclick=()=>remove(Number(b.dataset.removeAgentNote)));
  say(a.records.length+" saved notes"+(result.truncated?" (recent entries)":"")+".");
 }catch(err){if(state===a)say("Could not load notes: "+err.message)}
}
function edit(i){
 const n=state?.records[i],card=$('[data-managed-note="'+i+'"]');if(!n||!card)return;
 const details=card.querySelector("details"),actions=card.querySelector(".office-managed-actions");details.hidden=true;actions.hidden=true;
 const form=document.createElement("form");form.className="office-managed-form";
 form.innerHTML='<label>Title<input required name="title" maxlength="160" value="'+e(n.title||"Note")+'"></label><label>Note<textarea required name="body" maxlength="8000" rows="6">'+e(n.body||"")+'</textarea></label><div class="office-managed-actions"><button type="button">Cancel</button><button type="submit">Save Changes</button></div>';
 card.append(form);
 form.querySelector('[type="button"]').onclick=()=>{form.remove();details.hidden=false;actions.hidden=false};
 form.onsubmit=async ev=>{
  ev.preventDefault();const save=form.querySelector('[type="submit"]');save.disabled=true;say("Saving changes…");
  try{await request("update",{note_id:n.id,title:form.elements.title.value.trim(),body:form.elements.body.value.trim()});await load();say("Note updated in the agency CRM.")}
  catch(err){say("Update failed: "+err.message);save.disabled=false}
 };
}
async function remove(i){
 const n=state?.records[i];if(!n||!window.confirm("Permanently delete this note from the agency CRM?"))return;
 say("Deleting note…");
 try{await request("delete",{note_id:n.id});await load();say("Agency note deleted.")}
 catch(err){say("Delete failed: "+err.message)}
}
document.addEventListener("change",ev=>{
 if(ev.target?.id!=="officeNotesAgent")return;
 ev.stopImmediatePropagation();ev.stopPropagation();
 const agency=$("#officeNotesAgency")?.value,agent=ev.target.value;
 state=agent&&endpoints[agency]?{agency,agent,records:[]}:null;
 if(state)load();else{serial++;if($("#noteList"))$("#noteList").innerHTML="";say("Choose an agent.")}
},true);
const sheet=document.createElement("style");sheet.textContent=
'.office-managed-note{border:1px solid #dae5ef;border-radius:10px;margin:10px 0;overflow:hidden;background:#fff}.office-managed-note summary{padding:14px;cursor:pointer;display:flex;justify-content:space-between;list-style:none}.office-managed-body{padding:14px;line-height:1.6;white-space:pre-wrap;overflow-wrap:anywhere;border-top:1px solid #ecf1f5}.office-managed-actions{display:flex;gap:8px;justify-content:flex-end;padding:10px}.office-managed-actions[hidden]{display:none}.office-managed-actions button{border:1px solid #cfdae5;border-radius:8px;background:#fff;padding:9px 14px;font-weight:700;cursor:pointer}.office-managed-form{display:grid;gap:13px;padding:14px}.office-managed-form label{display:grid;gap:6px}.office-managed-form textarea,.office-managed-form input{width:100%}';document.head.append(sheet);
})();