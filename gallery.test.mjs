import {handle} from './netlify/functions/gallery.mjs'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
const m=new Map(),key='k'.repeat(40)
const store={get:k=>m.get(k),set:(k,v)=>m.set(k,v),setJSON(k,v){m.set(k,structuredClone(v));return {modified:true}},getWithMetadata:k=>({data:structuredClone(m.get(k)),etag:'1'}),list:()=>({blobs:[...m.keys()].filter(k=>k.startsWith('albums/')).map(key=>({key}))}),delete:k=>m.delete(k)}
const call=(q='',admin=false,method='GET',body)=>handle(new Request('https://example.org/?'+q,{method,headers:admin?{'X-Gallery-Key':key}:{},body}),store,key)
const post=(q,b)=>call(q,true,'POST',b)
assert.equal((await call('title=test',false,'POST')).status,401)
const a='album='+await (await post('title=test')).json()
const bytes=readFileSync('assets/og-mothomeng.jpg')
assert.equal((await post(a+'&action=upload',bytes)).status,200)
assert.deepEqual(await (await call()).json(),[])
const [draft]=await (await call('',true)).json()
const photo=a+'&photo='+draft.photos[0]
assert.equal((await call(photo)).status,404)
assert.equal((await post(a+'&action=publish')).status,409)
assert.equal((await post(a+'&action=publish&permission=confirmed&version='+draft.version)).status,200)
assert.deepEqual(Buffer.from(await (await call(photo)).arrayBuffer()),bytes)
await post(a+'&action=withdraw')
assert.equal((await call(photo)).status,404)
await post(photo+'&action=remove')
assert.equal(m.size,1)
console.log('Gallery checks passed')
const login=(secret, input)=>handle(new Request('https://example.org/?admin=1',{
  headers:input?{'X-Gallery-Key':encodeURIComponent(input),'X-Gallery-Encoding':'uri'}:{}
}),store,secret)
assert.equal((await login(undefined,key)).status,503)
assert.equal((await login('short','short')).status,503)
assert.equal((await login(key)).status,401)
assert.equal((await login(key,key+'!')).status,401)
assert.equal((await login(' '+key+'é% ',key+'é%')).status,200)
console.log('Sign-in checks passed')
