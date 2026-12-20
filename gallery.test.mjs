import {handle} from './netlify/functions/gallery.mjs'
import {snapshot} from './netlify/functions/gallery-backup.mjs'
import {digest} from './netlify/lib/security.mjs'
import {TOTP} from 'otpauth'
import sharp from 'sharp'
import assert from 'node:assert/strict'

export function memory(){
  const entries=new Map()
  let seq=0
  const get=k=>structuredClone(entries.get(k)?.data??null)
  const set=(k,data,{onlyIfNew,onlyIfMatch}={})=>{
    if((onlyIfNew&&entries.has(k)) || (onlyIfMatch && entries.get(k)?.etag!==onlyIfMatch)) return {modified:false}
    entries.set(k,{data:structuredClone(data),etag:String(++seq)})
    return {modified:true}
  }
  return {get,set,setJSON:set,getWithMetadata:k=>structuredClone(entries.get(k)),delete:k=>entries.delete(k),
    list:({prefix})=>({blobs:[...entries.keys()].filter(k=>k.startsWith(prefix)).map(key=>({key}))})}
}
const store=memory(),backup=memory(),key='k'.repeat(40)+'é%'
const call=(query='',body,headers={},ip)=>handle(new Request('https://example.org/?'+query,{
  method:body===undefined?'GET':'POST',headers,body
}),store,key,ip)
const login=(code='',ip)=>call('action=login',JSON.stringify({key,code}),{},ip)
const session=await (await login()).json()
const auth={'X-Gallery-Session':session.token}
const post=(q,b='')=>call(q,b,auth)
assert.equal((await call('','{}')).status,401)
assert.equal((await call('action=login',JSON.stringify({key:'wrong'}))).status,401)
const id=await (await post('',JSON.stringify({title:'Test'}))).json()
const a='album='+id
const bytes=await sharp('assets/og-mothomeng.jpg').withMetadata().jpeg().toBuffer()
assert.equal((await post(a+'&action=upload',bytes.subarray(0,50))).status,400)
assert.equal((await post(a+'&action=upload',bytes)).status,200)
assert.deepEqual(await (await call()).json(),[])
const album=async()=> (await (await call(a,undefined,auth)).json())[0]
const draft=await album()
const photo=a+'&photo='+draft.photos[0]
assert.equal((await call(photo)).status,404)
assert.equal((await post(a+'&action=publish')).status,409)
const share=async action=>post(a+'&action='+action+'&permission=confirmed&version='+(await album()).version)
const invite={'X-Album-Invite':await (await share('restrict')).json()}
assert.equal((await call(photo)).status,404)
assert.equal((await call(photo,undefined,invite)).status,200)
assert.deepEqual(await (await call()).json(),[])
await post(a+'&action=withdraw')
assert.equal((await call(photo,undefined,invite)).status,404)
assert.equal((await share('publish')).status,200)
const image=await (await call(photo)).arrayBuffer()
assert.equal((await sharp(Buffer.from(image)).metadata()).exif,undefined)
await snapshot(store,backup)
assert.equal(backup.list({prefix:'images/'}).blobs.length,1)
assert.equal(backup.get(backup.list({prefix:'daily/'}).blobs[0].key)[0].published,false)
await post(a+'&action=withdraw')
assert.equal((await call(photo)).status,404)
await post(photo+'&action=remove')
assert.equal((await album()).photos.length,0)
const secret=await (await post('action=setup')).json()
const code=new TOTP({secret}).generate()
assert.equal((await post('action=enable',JSON.stringify({code}))).status,200)
assert.equal((await call(a,undefined,auth)).status,401)
assert.equal((await login()).status,401)
const second=await (await login(code)).json()
assert.ok(second.mfa)
assert.equal((await login(code)).status,401)
const path='sessions/'+digest(second.token)
store.set(path,{...store.get(path),last:Date.now()-901000})
assert.equal((await call(a,undefined,{'X-Gallery-Session':second.token})).status,401)
for(let i=0;i<6;i++) await login('','test')
assert.equal((await login('','test')).status,429)
console.log('Gallery security checks passed')
const logoutSession=await (await login(new TOTP({secret}).generate({timestamp:Date.now()+30000}),'other')).json()
const logoutHeaders={'X-Gallery-Session':logoutSession.token}
assert.equal((await call('action=logout','',logoutHeaders)).status,200)
assert.equal((await call(a,undefined,logoutHeaders)).status,401)
