import { getStore } from '@netlify/blobs'
import { timingSafeEqual, randomUUID } from 'node:crypto'

export default async request => handle(request, getStore({name:'village-gallery', consistency:'strong'}), globalThis.Netlify?.env?.get('GALLERY_ADMIN_KEY') ?? process.env.GALLERY_ADMIN_KEY)

export async function handle(request, store, key) {
  const headers = {'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}
  const reply = (data,status=200) => Response.json(data,{headers,status})
  const params = new URL(request.url).searchParams
  const supplied = request.headers.get('X-Gallery-Key')
  const needsAdmin = params.has('admin') || supplied !== null || request.method !== 'GET'
  let admin = false
  if (needsAdmin) {
    const secret = key?.trim()
    if (!secret) return reply('Gallery sign-in is unavailable. Set GALLERY_ADMIN_KEY for production Functions and redeploy.',503)
    if (secret.length < 32) return reply('The configured administrator key is too short. Set a new key of at least 32 characters in Netlify and redeploy.',503)
    if (!supplied) return reply('Enter your administrator key.',401)
    let input = supplied
    if (request.headers.get('X-Gallery-Encoding') === 'uri') {
      try { input = decodeURIComponent(input) }
      catch { return reply('Paste the key again.',400) }
    }
    const token = Buffer.from(input.trim())
    const expected = Buffer.from(secret)
    admin = token.length === expected.length && timingSafeEqual(token,expected)
    if (!admin) return reply('The key does not match the production value. Check your saved password or reset it in Netlify and redeploy.',401)
  }
  const id = params.get('album')
  const photo = params.get('photo')
  const valid = value => /^[a-f0-9-]{36}$/.test(value)
  const path = 'albums/'+id
  if (request.method === 'GET' && !id) {
    const {blobs} = await store.list({prefix:'albums/'})
    const albums = await Promise.all(blobs.map(b=>store.get(b.key,{type:'json'})))
    return reply(albums.filter(a=>a && (admin || a.published)).sort((a,b)=>b.created-a.created))
  }
  if(request.method==='POST' && !id) {
    const title = (params.get('title')||'').trim()
    if(!title || title.length>90) return reply('Enter an album title.',400)
    const uid=randomUUID()
    await store.setJSON('albums/'+uid,{id:uid,title,created:Date.now(),published:false,photos:[]})
    return reply(uid)
  }
  const record = valid(id) && await store.getWithMetadata(path,{type:'json'})
  if(!record || (!admin && !record.data.published)) return reply('Unavailable',404)
  const album=record.data
  if(request.method==='GET'){
    if(!album.photos.includes(photo)) return reply('Unavailable',404)
    const data=await store.get('images/'+photo,{type:'arrayBuffer'})
    return data ? new Response(data,{headers:{...headers,'Content-Type':'image/jpeg'}}) : reply('Unavailable',404)
  }
  if(request.method!=='POST') return reply('Unsupported',405)
  let added, removed
  switch(params.get('action')){
    case 'upload': {
      if(album.published) return reply('Withdraw the album before adding photos.',409)
      const bytes=await request.arrayBuffer()
      const image=new Uint8Array(bytes)
      if(image.length>3000000 || image[0]!==255 || image[1]!==216 || image[2]!==255) return reply('Choose a JPEG under 3 MB.',400)
      added=randomUUID()
      await store.set('images/'+added,bytes)
      album.photos.push(added)
      break
    }
    case 'remove':
      if(!album.photos.includes(photo)) return reply('Unavailable',404)
      removed=photo
      album.photos=album.photos.filter(p=>p!==photo)
      if(!album.photos.length) album.published=false
      break
    case 'publish':
      if(!album.photos.length || params.get('permission')!=='confirmed' || params.get('version')!==String(album.version)) return reply('Refresh and review the photos first.',409)
      album.published=true
      break
    case 'withdraw': album.published=false; break
    default: return reply('Unknown action',400)
  }
  album.version=randomUUID()
  const result=await store.setJSON(path,album,{onlyIfMatch:record.etag})
  if(!result.modified){
    if(added) await store.delete('images/'+added)
    return reply('Another edit was saved. Refresh and try again.',409)
  }
  if(removed) await store.delete('images/'+removed)
  return reply(true)
}
