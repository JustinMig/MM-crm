import { createClient } from '@supabase/supabase-js'
import { createAdminClient } from '@/lib/supabase/admin'
import { decryptValue } from '@/lib/crypto'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
const destination = 'https://sggzshbdfgkyyvxbebul.supabase.co'
const publishable = 'sb_publishable_wLDvDmI4pmIcADkUlc6-LQ_RWMoQU1Y'
const allowed = new Set(["0863e6da-1d04-4e98-bcd3-f7650bf37bf7","cf2eacea-feba-4bf3-9e46-79ed6d3f415b","9c6eb79b-ece1-405e-8722-a64bd7026e72","b6defeb3-1d8e-4c15-a08e-228a290deb34","5bb850e9-5deb-43b3-a1c2-182409042d61","99f52bb7-f505-466b-a4b2-e3e9556880ee","1406d41e-b5ff-41b6-8ccb-2ad8a1b80f50","fdefcf3c-0a12-465c-ac6e-f965bbed98cc"])
const reply = (status:number, message:string) => Response.json({message}, {status,headers:{'Cache-Control':'private, no-store'}})

// One-time reconciliation of Isaiah's November 18–December 9 transfer.
const sourceAgent = 'b34219da-711a-4f6d-a3c6-087ae96e31c4'
const targetAgent = '8099c3d2-dff1-4a34-8c90-06931f64177e'
const from = '2026-11-18T06:00:00Z', until = '2026-12-10T06:00:00Z'
const recentActions = ['recent-list','recent-check','recent-transfer']
const recentReply = (status:number, payload:Record<string,unknown>) => Response.json(payload,{status,headers:{'Cache-Control':'private, no-store'}})
async function reconcileRecent(auth:string, action:string, id:unknown) {
  const db = createClient(destination,publishable,{global:{headers:{Authorization:auth}},auth:{persistSession:false,autoRefreshToken:false}})
  const identity = await db.auth.getUser(auth.slice(7))
  if (identity.error || !identity.data.user) return reply(401,'Your Platinum session expired.')
  const profile = await db.from('profiles').select('active,role').eq('id',identity.data.user.id).single()
  if (profile.error || !profile.data?.active || !['owner','admin'].includes(profile.data.role)) return reply(403,'A Platinum administrator is required.')
  const source = createAdminClient()
  const recent = () => source.from('clients').select('id').eq('assigned_agent_id',sourceAgent).gte('updated_at',from).lt('updated_at',until)
  if (action==='recent-list') {
    const roster = await recent().order('id').limit(101)
    if (roster.error || !roster.data || roster.data.length>100) return reply(409,'The recent source roster could not be verified.')
    const ids = roster.data.map(row=>row.id)
    if (!ids.length) return recentReply(200,{ids:[],count:0})
    const target = await db.from('clients').select('id').eq('assigned_agent_id',targetAgent).in('id',ids)
    if (target.error || target.data?.length!==ids.length) return reply(409,'The recent Platinum client assignments could not be matched.')
    return recentReply(200,{ids,count:ids.length})
  }
  if (typeof id!=='string'||!(/^[0-9a-f-]{36}$/i.test(id))) return reply(400,'Invalid client record.')
  const eligible=await recent().eq('id',id).maybeSingle()
  const target=await db.from('clients').select('id').eq('id',id).eq('assigned_agent_id',targetAgent).maybeSingle()
  if (eligible.error||target.error||!eligible.data||!target.data) return reply(409,'The recent client assignment could not be verified.')
  const c=await source.from('clients').select('ssn_ciphertext').eq('id',id).eq('assigned_agent_id',sourceAgent).single()
  const m=await source.from('medicare_info').select('medicare_number_ciphertext,medicaid_number_ciphertext').eq('client_id',id).maybeSingle()
  if (c.error||m.error||!c.data) return reply(502,'The encrypted source record could not be read.')
  const encrypted:Record<string,string|null|undefined>={ssn:c.data.ssn_ciphertext,medicare_number:m.data?.medicare_number_ciphertext,medicaid_number:m.data?.medicaid_number_ciphertext}
  const status:Record<string,string>={}, values:Record<string,string>={}, pending:Record<string,string>={}
  const normalized=(name:string,value:string)=>name==='ssn'?value.replace(/[^0-9]/g,''):value.replace(/[\s-]/g,'').toUpperCase()
  const validate=(name:string,value:string)=>name==='ssn'?/^\d{3}[- ]?\d{2}[- ]?\d{4}$/.test(value):name==='medicare_number'?/^[A-Z0-9]{11}$/i.test(normalized(name,value)):/^[A-Z0-9]{3,32}$/i.test(normalized(name,value))
  for (const [name,cipher] of Object.entries(encrypted)) {
    if (!cipher) {status[name]='source_missing';continue}
    try {
      const value=decryptValue(cipher)?.trim()||''
      if (!value||!validate(name,value)) {status[name]='needs_review';continue}
      values[name]=value
    } catch {status[name]='needs_review'}
  }
  const vault=async(operation:string, sensitive?:Record<string,string>)=>{
    const result=await db.functions.invoke('client-sensitive',{headers:{Authorization:auth},body:{client_id:id,action:operation,...(sensitive?{sensitive}:{})}})
    if (result.error||result.data?.error||!result.data) throw Error('vault')
    return result.data
  }
  const before=(await vault('get')).sensitive
  for (const [name,value] of Object.entries(values)) {
    if (typeof before?.[name]!=='string') {status[name]='error';continue}
    if (before[name]) status[name]=normalized(name,before[name])===normalized(name,value)?'matched':'conflict'
    else {status[name]='ready';pending[name]=value}
  }
  if (action==='recent-transfer'&&Object.keys(pending).length) {
    const result=await vault('fill_missing_recent',pending)
    const after=(await vault('get')).sensitive
    for(const [name,value] of Object.entries(pending)){
      const same=typeof after?.[name]==='string'&&normalized(name,after[name])===normalized(name,value)
      status[name]=same?(result.results?.[name]==='copied'?'copied':'matched'):(after?.[name]?'conflict':'error')
    }
  }
  return recentReply(200,{status})
}

export async function POST(request:Request) {
  try {
    const auth = request.headers.get('authorization') || ''
    if (!auth.startsWith('Bearer ')) return reply(401,'Sign in to Platinum.')
    const {id,action} = await request.json()
    if (recentActions.includes(action)) return await reconcileRecent(auth,action,id)
    if (!allowed.has(id) || !['check','transfer'].includes(action)) return reply(400,'Invalid reconciliation request.')
    const db = createClient(destination,publishable,{global:{headers:{Authorization:auth}},auth:{persistSession:false,autoRefreshToken:false}})
    const identity = await db.auth.getUser(auth.slice(7))
    if (!identity.data.user) return reply(401,'Your Platinum session expired.')
    const profile = await db.from('profiles').select('active,role').eq('id',identity.data.user.id).single()
    if (!profile.data?.active || !['owner','admin'].includes(profile.data.role)) return reply(403,'A Platinum administrator is required.')
    const target = await db.from('clients').select('id').eq('id',id).eq('assigned_agent_id','8099c3d2-dff1-4a34-8c90-06931f64177e').single()
    if (!target.data) return reply(409,'The Platinum client assignment could not be matched.')
    const source = await createAdminClient().from('clients').select('ssn_ciphertext').eq('id',id).eq('assigned_agent_id','b34219da-711a-4f6d-a3c6-087ae96e31c4').single()
    if (!source.data?.ssn_ciphertext) return reply(409,'The M&M record lacks a matching SSN.')
    const ssn = decryptValue(source.data.ssn_ciphertext)?.trim()
    if (!ssn || !/^\d{3}[- ]?\d{2}[- ]?\d{4}$/.test(ssn)) return reply(422,'An M&M SSN requires review.')
    const vault = async (operation:'get'|'save') => {
      const res = await db.functions.invoke('client-sensitive',{headers:{Authorization:auth},body:{client_id:id,action:operation,...(operation==='save'?{sensitive:{ssn}}:{})}})
      if (res.error || res.data?.error || !res.data) throw Error('vault')
      return res.data
    }
    const current = (await vault('get')).sensitive?.ssn
    if (typeof current !== 'string') return reply(502,'The Platinum encrypted field is unavailable.')
    const matches = (value:string) => value.replace(/\D/g,'') === ssn.replace(/\D/g,'')
    if (current && !matches(current)) return reply(409,'An existing Platinum SSN requires review.')
    if (action==='check') return reply(200,'Source and destination verified.')
    if (!current) await vault('save')
    if (!matches((await vault('get')).sensitive?.ssn || '')) return reply(502,'The saved field could not be verified.')
    return reply(200,'Saved and verified.')
  } catch { return reply(502,'The encrypted reconciliation service could not finish this record.') }
}