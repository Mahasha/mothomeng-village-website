import { getStore } from '@netlify/blobs'
import sharp from 'sharp'
import {authorize,audit,env,digest,random} from '../lib/security.mjs'
import { randomUUID } from 'node:crypto'

export default async (request,context) => handle(request, getStore({name:'village-gallery', consistency:'strong'}),env('GALLERY_ADMIN_KEY'),context.ip)

export async function handle(request, store, key, ip='local') {
  const headers = {'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'}
  const reply = (data,status=200) => Response.json(data,{headers,status})
  const params = new URL(request.url).searchParams
  const action=params.get('action')
  const admin=params.has('admin') || request.method!=='GET' || request.headers.has('X-Gallery-Session')
  let actor
  if(admin){
    actor=await authorize(request,store,key,ip,reply)
    if(actor instanceof Response) return actor
  }
  const view=({shareHash,...data})=>data
  const id = params.get('album')
  const photo = params.get('photo')
  const valid = value => /^[a-f0-9-]{36}$/.test(value)
  const path = 'albums/'+id
  if (request.method === 'GET' && !id) {
    const {blobs} = await store.list({prefix:'albums/'})
    const albums = await Promise.all(blobs.map(b=>store.get(b.key,{type:'json'})))
    return reply(albums.filter(a=>a && (admin || a.published)).map(view).sort((a,b)=>b.created-a.created))
  }
  if(request.method==='POST' && !id) {
    const title=String((await request.json().catch(()=>null))?.title||'').trim()
    if((await store.list({prefix:'albums/'})).blobs.length>=100) return reply('Album limit reached. Contact the office.',409)
    if(!title || title.length>90) return reply('Enter an album title.',400)
    const uid=randomUUID()
    await store.setJSON('albums/'+uid,{id:uid,title,created:Date.now(),published:false,photos:[]})
    await audit(store,'Created draft',actor,uid)
    return reply(uid)
  }
  const record = valid(id) && await store.getWithMetadata(path,{type:'json'})
  if(!record) return reply('Unavailable',404)
  const album=record.data
  if(request.method==='GET'){
    if(!admin && !album.published){
      const invite=request.headers.get('X-Album-Invite')
      if(!invite || !(album.expires>Date.now()) || digest(invite)!==album.shareHash) return reply('Invitation expired or unavailable.',404)
    }
    if(!photo) return reply([view(album)])
    if(!album.photos.includes(photo)) return reply('Unavailable',404)
    const data=await store.get('images/'+photo,{type:'arrayBuffer'})
    return data ? new Response(data,{headers:{...headers,'Content-Type':'image/jpeg'}}) : reply('Unavailable',404)
  }
  if(request.method!=='POST') return reply('Unsupported',405)
  let added, removed, invite
  switch(params.get('action')){
    case 'upload': {
      if(album.published || album.shareHash) return reply('Withdraw the album before adding photos.',409)
      if(album.photos.length>=150) return reply('Use a second album for more than 150 photos.',409)
      const bytes=await request.arrayBuffer()
      const image=new Uint8Array(bytes)
      if(image.length>3000000 || image[0]!==255 || image[1]!==216 || image[2]!==255) return reply('Choose a JPEG under 3 MB.',400)
      added=randomUUID()
      let clean
      try {
        const source=sharp(Buffer.from(bytes),{limitInputPixels:8000000,failOn:'warning'})
        if((await source.metadata()).format!=='jpeg') throw Error()
        clean=await source.rotate().resize({width:1800,height:1800,fit:'inside',withoutEnlargement:true}).jpeg({quality:84}).toBuffer()
      } catch {return reply('Choose a valid JPEG up to 8 megapixels.',400)}
      if(clean.length>3000000) return reply('Image too large.',413)
      await store.set('images/'+added,new Uint8Array(clean))
      album.photos.push(added)
      break
    }
    case 'remove':
      if(!album.photos.includes(photo)) return reply('Unavailable',404)
      removed=photo
      album.photos=album.photos.filter(p=>p!==photo)
      if(!album.photos.length) {album.published=false;delete album.shareHash;delete album.expires}
      break
    case 'restrict':
    case 'publish':
      if(album.published || album.shareHash) return reply('Withdraw first.',409)
      if(!album.photos.length || params.get('permission')!=='confirmed' || params.get('version')!==String(album.version)) return reply('Refresh and review the photos first.',409)
      album.published=action==='publish'
      if(!album.published){
        invite=random()
        album.shareHash=digest(invite)
        album.expires=Date.now()+7*86400000
      }
      break
    case 'withdraw': album.published=false; delete album.shareHash; delete album.expires; break
    default: return reply('Unknown action',400)
  }
  album.version=randomUUID()
  const result=await store.setJSON(path,album,{onlyIfMatch:record.etag})
  if(!result.modified){
    if(added) await store.delete('images/'+added)
    return reply('Another edit was saved. Refresh and try again.',409)
  }
  if(removed) await store.delete('images/'+removed)
  await audit(store,action,actor,id)
  return reply(invite||true)
}
