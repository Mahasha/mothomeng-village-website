import { randomBytes, createHash, timingSafeEqual } from 'node:crypto'
import { TOTP, Secret } from 'otpauth'

export const digest = value => createHash('sha256').update(value).digest('hex')
export const random = () => randomBytes(32).toString('hex')
const equal = (a,b) => timingSafeEqual(Buffer.from(digest(a)),Buffer.from(digest(b)))
export const env = name => globalThis.Netlify?.env?.get(name) ?? process.env[name]
const json = {type:'json'}
const minute = 60000

export async function audit(store,event,actor='anonymous',album=null) {
  const entry={time:Date.now(),event,actor,album}
  console.info('Gallery security',entry)
  try { await store.setJSON('events/'+entry.time+'-'+random().slice(0,12),entry) }
  catch { console.error('Gallery activity archive unavailable') }
}

function account(name,key) {
  if(name==='owner') return key?.trim()
  if(!/^[a-z0-9_-]{1,32}$/.test(name)) return
  const users=JSON.parse(env('GALLERY_ADMINS') || '{}')
  return Object.hasOwn(users,name) ? users[name].trim() : undefined
}

export async function authorize(request,store,key,ip,reply) {
  const action=new URL(request.url).searchParams.get('action')
  const post=request.method==='POST'
  const now=Date.now()
  if(post && action==='login'){
    // Claim one of six independent slots per network address per minute.
    const bucket='attempts/'+Math.floor(now/minute)+'/'+digest(ip)
    let allowed=false
    for(let i=0;i<6;i++){
      if((await store.setJSON(bucket+'-'+i,now,{onlyIfNew:true})).modified){
        allowed=true
        break
      }
    }
    if(!allowed) {
      console.warn('Gallery sign-in limit reached')
      return reply('Too many attempts. Wait a minute and try again.',429)
    }
    const input=await request.json().catch(()=>null)
    const name=String(input?.name||'owner').trim().toLowerCase()
    const secret=account(name,key)
    if(name==='owner' && !(secret?.length>=32)) return reply('Administrator configuration unavailable.',503)
    const denied=async()=>{
      await audit(store,'Sign-in declined')
      return reply('Check your account, key and authenticator code.',401)
    }
    if(!secret || secret.length<32 || !equal(String(input?.key||'').trim(),secret)) return denied()
    const factor=await store.get('mfa/'+name,json)
    if(factor){
      const delta=new TOTP({secret:factor}).validate({token:String(input.code||''),window:1,timestamp:now})
      if(delta===null) return denied()
      const step=Math.floor(now/30000)+delta
      if(!(await store.setJSON('used/'+step+'/'+name,true,{onlyIfNew:true})).modified) return denied()
    }
    const token=random()
    await store.setJSON('sessions/'+digest(token),{name,start:now,last:now,binding:digest(secret+':'+(factor||''))})
    await audit(store,'Signed in',name)
    return reply({token,mfa:!!factor})
  }

  const token=request.headers.get('X-Gallery-Session')
  const expired=()=>reply('Session ended. Please sign in again.',401)
  if(!token || !/^[a-f0-9]{64}$/.test(token)) return expired()
  const path='sessions/'+digest(token)
  const record=await store.getWithMetadata(path,json)
  if(!record) return expired()
  const session=record.data
  const {name,start,last,binding}=session
  const secret=account(name,key)
  const factor=await store.get('mfa/'+name,json)
  if(!secret || now-last>=15*minute || now-start>=4*60*minute || binding!==digest(secret+':'+(factor||''))) {
    await store.delete(path)
    return expired()
  }
  if(post && action==='logout'){
    await store.delete(path)
    await audit(store,'Signed out',name)
    return reply(true)
  }
  if(post && action==='setup' && !factor){
    session.pending=new Secret({size:20}).base32
    if(!(await store.setJSON(path,session,{onlyIfMatch:record.etag})).modified) return reply('Please try again.',409)
    return reply(session.pending)
  }
  if(post && action==='enable' && session.pending && !factor){
    const {code}=await request.json()
    if(new TOTP({secret:session.pending}).validate({token:String(code),window:1})===null) return reply('Check the six-digit code.',400)
    if(!(await store.setJSON('mfa/'+name,session.pending,{onlyIfNew:true})).modified) return expired()
    await store.delete(path)
    await audit(store,'Authenticator enabled',name)
    return reply(true)
  }
  if(now-last>=minute) await store.setJSON(path,{...session,last:now},{onlyIfMatch:record.etag})
  if(!post && action==='activity'){
    const {blobs}=await store.list({prefix:'events/'})
    return reply(await Promise.all(blobs.map(b=>b.key).sort().reverse().slice(0,30).map(k=>store.get(k,json))))
  }
  return name
}
