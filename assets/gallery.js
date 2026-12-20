const $=selector=>document.querySelector(selector)
const editing=new URLSearchParams(location.search).has('admin')
let key=''
const endpoint=params=>'/.netlify/functions/gallery?'+new URLSearchParams(params)
async function api(params={},method='GET',body){
  const response=await fetch(endpoint(editing?{...params,admin:1}:params),{method,body,cache:'no-store',headers:key?{'X-Gallery-Key':encodeURIComponent(key),'X-Gallery-Encoding':'uri'}:{}})
  if(!response.ok) throw Error(await response.json().catch(()=> 'Gallery unavailable. Try again later.'))
  return response.headers.get('content-type').includes('image')?response.blob():response.json()
}
function add(parent,tag,text,action){
  const item=document.createElement(tag)
  item.textContent=text
  if(action) item.onclick=()=>run(action)
  parent.append(item)
  return item
}
async function run(action){
  const status=$('[role=status]')
  status.textContent='Working…'
  $('main').inert=true
  try{await action();status.textContent=''}
  catch(error){status.textContent=error.message;status.scrollIntoView()}
  finally{$('main').inert=false}
}
async function jpeg(file){
  const bitmap=await createImageBitmap(file)
  const scale=Math.min(1,1800/Math.max(bitmap.width,bitmap.height))
  const canvas=document.createElement('canvas')
  canvas.width=bitmap.width*scale
  canvas.height=bitmap.height*scale
  canvas.getContext('2d').drawImage(bitmap,0,0,canvas.width,canvas.height)
  bitmap.close()
  return new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',.84))
}
async function refresh(){
  const albums=await api()
  $('#login').hidden=true
  $('#create').hidden=!key
  $('#albums').replaceChildren()
  if(!albums.length) add($('#albums'),'p',key?'Create your first album above.':'No public albums yet.')
  for(const album of albums){
    const section=add($('#albums'),'section','')
    const update=async(action,extra={})=>{
      await api({album:album.id,action,...extra},'POST')
      await refresh()
    }
    add(section,'small',(album.published?'PUBLIC':'PRIVATE DRAFT')+' · '+album.photos.length+' PHOTOS')
    add(section,'h2',album.title)
    if(key && !album.published){
      add(section,'p','Choose photos to upload privately. Avoid names and identifying details in the title.')
      const files=add(section,'input','')
      files.type='file'
      files.accept='image/jpeg,image/png,image/webp'
      files.multiple=true
      files.setAttribute('aria-label','Upload photos to '+album.title)
      files.onchange=()=>run(async()=>{
        let count=0
        try{
          for(const file of files.files){
            $('[role=status]').textContent='Uploading '+(count+1)+' of '+files.files.length
            await api({album:album.id,action:'upload'},'POST',await jpeg(file))
            count++
          }
        }catch(e){throw Error(count+' uploaded. Check the next image and retry. '+e.message)}
        finally{await refresh()}
      })
    }
    const grid=add(section,'div','')
    grid.className='grid'
    for(const [i,photo] of album.photos.entries()){
      const params={album:album.id,photo}
      const cell=add(grid,'div','')
      const open=add(cell,'button','',()=>{
        $('dialog img').src=img.src
        $('dialog img').alt=img.alt
        $('dialog').showModal()
      })
      const img=add(open,'img','')
      img.alt=album.title+' · Photo '+(i+1)
      img.loading='lazy'
      if(key){
        const reader=new FileReader()
        reader.onload=()=>img.src=reader.result
        reader.readAsDataURL(await api(params))
        add(cell,'button','Remove photo',()=>confirm('Permanently remove this photo?') && update('remove',{photo}))
      }else img.src=endpoint(params)
    }
    if(!key) continue
    if(album.published) add(section,'button','Withdraw to private draft',()=>update('withdraw'))
    else if(album.photos.length){
      const label=add(section,'label','')
      const consent=add(label,'input','')
      consent.type='checkbox'
      label.append(' I have permission to publish every photo online, including parent or guardian consent for each child. Anyone can save public photos.')
      add(section,'br','')
      const publish=add(section,'button','Publish album',()=>update('publish',{permission:'confirmed',version:album.version}))
      publish.disabled=true
      consent.onchange=()=>publish.disabled=!consent.checked
    }
  }
}
$('dialog button').onclick=()=>$('dialog').close()
$('#create').onsubmit=e=>{
  e.preventDefault()
  run(async()=>{
    await api({title:$('#create input').value},'POST')
    $('#create').reset()
    await refresh()
  })
}
if(editing){
  $('#toggle').href=location.pathname
  $('#toggle').textContent='Exit admin'
  $('#login').hidden=false
  $('#login').onsubmit=e=>{
    e.preventDefault()
    key=$('#login input').value.trim()
    $('#login').reset()
    run(async()=>{
      try { await refresh() }
      catch(error){ key="" ; throw error }
    })
  }
  window.onpagehide=()=>{key='';$('#albums').replaceChildren();$('dialog img').removeAttribute('src')}
}else run(refresh)
