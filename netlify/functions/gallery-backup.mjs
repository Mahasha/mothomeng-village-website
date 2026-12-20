import {getStore} from '@netlify/blobs'
import {audit} from '../lib/security.mjs'

export const config={schedule:'23 1 * * *'}
export default async () => snapshot(getStore({name:'village-gallery',consistency:'strong'}),getStore({name:'gallery-recovery',consistency:'strong'}))

export async function snapshot(source,backup){
  const now=Date.now(),day=86400000
  const list=async(store,prefix)=>(await store.list({prefix})).blobs.map(b=>b.key)
  const retained=new Set()
  for(const key of await list(backup,'daily/')){
    if(Number(key.split('/')[1])<now-7*day) await backup.delete(key)
    else for(const a of await backup.get(key,{type:'json'})) for(const p of a.photos) retained.add(p)
  }
  const saved=new Set(await list(backup,'images/'))
  const manifest=[]
  let copied=0
  for(const path of await list(source,'albums/')){
    const {id,title,created,photos}=await source.get(path,{type:'json'})
    manifest.push({id,title,created,photos,published:false})
    for(const p of photos){
      retained.add(p)
      const key='images/'+p
      if(!saved.has(key)){
        const bytes=await source.get(key,{type:'arrayBuffer'})
        if(!bytes) throw Error('Photo unavailable during backup')
        await backup.set(key,bytes)
        copied++
      }
    }
  }
  await backup.setJSON('daily/'+now,manifest)
  for(const k of saved) if(!retained.has(k.slice(7))) await backup.delete(k)
  for(const [prefix,scale,age] of [['events/',1,30*day],['attempts/',60000,day],['used/',30000,day]]){
    for(const k of await list(source,prefix)) if(Number(k.split('/')[1].split('-')[0])*scale<now-age) await source.delete(k)
  }
  for(const k of await list(source,'sessions/')){
    const s=await source.get(k,{type:'json'})
    if(s && now-s.last>=900000) await source.delete(k)
  }
  await audit(source,'Daily backup completed ('+copied+' new images)','system')
}
