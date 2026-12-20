const $=selector=>document.querySelector(selector)
const editing=new URLSearchParams(location.search).has('admin')
let key='', timer
const [shared,invite]=location.hash.slice(1).split('.')
if(invite) history.replaceState(null,'',location.pathname+location.search)
function clearSession(){
  clearTimeout(timer)
  key=''
  $('#security').hidden=$('#create').hidden=true
  $('#login').hidden=!editing
  $('#albums').replaceChildren()
  $('dialog').close()
  $('dialog img').removeAttribute('src')
  $('#seed').textContent=$('#invite input').value=''
  $('#security ol').replaceChildren()
  $('#invite').hidden=$('#verify').hidden=true
  $('#verify').reset()
}
async function logout(){
  const pending=key && api({action:'logout'},'POST')
  clearSession()
  if(pending) await pending.catch(()=>{})
}
function arm(){
  clearTimeout(timer)
  timer=setTimeout(()=>{logout();location.replace('/gallery/?admin')},900000)
}
const endpoint=params=>'/.netlify/functions/gallery?'+new URLSearchParams(params)
async function api(params={},method='GET',body){
  const headers={}
  if(key) headers['X-Gallery-Session']=key
  if(invite && !editing) headers['X-Album-Invite']=invite
  const response=await fetch(endpoint(editing?{...params,admin:1}:params),{method,body,cache:'no-store',headers,keepalive:params.action==='logout'})
  if(response.status===401 && key) clearSession()
  if(key && response.ok) arm()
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
  const albums=await api(!editing && invite?{album:shared}:{})
  if(editing && !key) return
  $('#security').hidden=!key
  $('#login').hidden=true
  $('#create').hidden=!key
  $('#albums').replaceChildren()
  if(!albums.length) add($('#albums'),'p',key?'Create your first album above.':'No public albums yet.')
  for(const album of albums){
    const section=add($('#albums'),'section','')
    const update=async(action,extra={})=>{
      const result=await api({album:album.id,action,...extra},'POST')
      $('#invite').hidden=action!=='restrict'
      $('#invite input').value=action==='restrict'?location.origin+'/gallery/#'+album.id+'.'+result:''
      if(action==='restrict') $('#invite').scrollIntoView()
      await refresh()
    }
    add(section,'small',(album.published?'PUBLIC':album.expires?(album.expires>Date.now()?'RESTRICTED UNTIL '+new Date(album.expires).toLocaleDateString():'LINK EXPIRED'):'PRIVATE DRAFT')+' · '+album.photos.length+' PHOTOS')
    add(section,'h2',album.title)
    if(key && !album.published && !album.expires){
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
      if(key || invite){
        const reader=new FileReader()
        reader.onload=()=>img.src=reader.result
        reader.readAsDataURL(await api(params))
        if(key) add(cell,'button','Remove photo',()=>confirm('Remove this photo? recovery copies expire after scheduled cleanup.') && update('remove',{photo}))
      }else img.src=endpoint(params)
    }
    if(!key) continue
    if(album.published || album.expires) add(section,'button','Withdraw to private draft',()=>update('withdraw'))
    else if(album.photos.length){
      const label=add(section,'label','')
      const consent=add(label,'input','')
      consent.type='checkbox'
      label.append(' I have permission for the sharing option I choose, including parent or guardian consent for every child. Links can be forwarded and photos can be saved.')
      add(section,'br','')
      const share=add(section,'button','Create 7-day link',()=>update('restrict',{permission:'confirmed',version:album.version}))
      share.disabled=true
      const publish=add(section,'button','Publish publicly',()=>confirm('Make this album visible to everyone on the internet?') && update('publish',{permission:'confirmed',version:album.version}))
      publish.disabled=true
      consent.onchange=()=>share.disabled=publish.disabled=!consent.checked
    }
  }
}
$('dialog button').onclick=()=>$('dialog').close()
$('#create').onsubmit=e=>{
  e.preventDefault()
  run(async()=>{
    await api({},'POST',JSON.stringify({title:$('#create input').value}))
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
    const body=JSON.stringify({name:$('#account').value,key:$('#login input[type=password]').value,code:$('#otp').value})
    $('#login').reset()
    run(async()=>{
      const session=await api({action:'login'},'POST',body)
      key=session.token
      arm()
      $('#setup').hidden=session.mfa
      await refresh()
      const recent=await api({action:'activity'})
      const failed=recent.filter(e=>e?.event==='Sign-in declined' && e.time>Date.now()-3600000)
      const alert=$('#warning')
      alert.hidden=failed.length<3
      if(!alert.hidden) alert.textContent='Multiple unsuccessful sign-ins in the past hour. Review Recent activity. If you suspect unauthorised access, rotate your key and redeploy.'
    })
  }
  $('#setup').onclick=()=>run(async()=>{
    $('#seed').textContent=await api({action:'setup'},'POST')
    $('#verify').hidden=false
    $('#setup').hidden=true
  })
  $('#verify').onsubmit=e=>{
    e.preventDefault()
    run(async()=>{
      await api({action:'enable'},'POST',JSON.stringify({code:$('#verify input').value}))
      clearSession()
      alert('Authenticator enabled. Sign in with your key and a fresh code.')
    })
  }
  $('#activity').onclick=()=>run(async()=>{
    const list=$('#security ol')
    list.replaceChildren()
    for(const event of await api({action:'activity'})){
      if(event) add(list,'li',new Date(event.time).toLocaleString()+' · '+event.actor+' · '+event.event)
    }
  })
  $('#invite button').onclick=()=>run(async()=>{
    await navigator.clipboard.writeText($('#invite input').value)
    $('#invite input').select()
  })
  window.onpagehide=logout
}else run(refresh)
