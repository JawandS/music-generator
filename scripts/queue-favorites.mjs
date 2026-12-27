// Isolated synthetic catalog and audio. Use --before /path/to/previous for comparison.
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {recording} from './recording.mjs'
const before=process.argv[2]==='--before'
const root=resolve(before ? process.argv[3] : '.')
const {library}=await import(join(root,'library.js'))
const {station}=await import(join(root,'server.js'))
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE || 'playwright-core')
const frames=await mkdtemp(join(tmpdir(),before?'set-before-':'set-after-'))
console.log('Private frames in',frames)
const browser=await chromium.launch()
const names=['From the Other Side of the Crossing','The Last Bus','Cherry Glass','Evening Sun','Under the Pier','Moonlit Pines','Cinder','Quiet Light']
const ids=names.map((_,i)=>'721ddc98-f365-4394-a832-d4e8e946cc0'+i)
async function run(width,colorScheme) {
  const dir=await mkdtemp(join(tmpdir(),'queue-'))
  const password=randomUUID(),store=library(dir)
  for(const [i,id] of ids.entries()) {
    store.reserve(id,400000)
    await store.record({id,title:names[i],prompt:i===1?'Folk':'Jazz',public:i===0,seconds:20,
      createdAt:new Date(1774000000000-i*60000).toISOString(),rating:i===0?'like':i===2?'dislike':null,
      favorite:[0,2,3,4,5].includes(i),cost:40},recording())
  }
  const server=station({RADIO_DATA_DIR:dir,RADIO_PASSWORD:password,ELEVENLABS_API_KEY:'mock'},url=>{
    assert(url.endsWith('/subscription'))
    return Response.json({character_limit:200,character_count:0})
  })
  await new Promise(r=>server.listen(0,'127.0.0.1',r))
  const origin='http://127.0.0.1:'+server.address().port
  const page=await browser.newPage({viewport:{width,height:width===320?640:844},deviceScaleFactor:1,
    hasTouch:true,isMobile:width<768,colorScheme})
  page.setDefaultTimeout(8000)
  const errors=[],job=randomUUID(),finish=Promise.withResolvers()
  let favorites,more=0,recover=false,outage=false
  page.on('pageerror',e=>errors.push(e.message))
  await page.addInitScript(()=>{
    const A=window.Audio
    window.attempts=0
    window.Audio=class extends A {
      constructor(...args){super(...args);if(!args.length) window.player=this}
      play(){
        if(this===window.player){
          window.attempts++
          if(window.block){window.block=false;return Promise.reject(new DOMException('Blocked','NotAllowedError'))}
        }
        return super.play()
      }
    }
  })
  await page.route('**/*',async route=>{
    const request=route.request(),url=new URL(request.url()),path=url.pathname
    if(url.origin!==origin) return route.abort()
    if(outage && path==='/session') return route.fulfill({status:503,json:{}})
    if(path==='/library'){
      const result=await (await route.fetch()).json()
      for(const song of result.songs) {
        if (favorites) song.favorite=favorites.includes(ids.indexOf(song.id))
        if (song.id===ids[5]) song.available=false
      }
      for(let i=0;i<more;i++) result.songs.push({...result.songs[0],id:randomUUID(),title:'Signal '+i,
        createdAt:new Date(1734000000000-i*60000).toISOString(),favorite:true})
      // The API's iteration order is deliberately different from recording date.
      result.songs.reverse()
      return route.fulfill({json:result})
    }
    if(recover && path==='/jobs' && request.method()==='GET')
      return route.fulfill({json:{jobs:[{requestId:job,title:'Pending request',seconds:20}]}})
    if(path==='/jobs/'+job){
      await finish.promise
      return route.fulfill({json:store.get(job)})
    }
    if(request.method()==='POST' && !['/unlock','/lock'].includes(path)){
      const action=request.postDataJSON()?.action
      if(path==='/jobs' && action==='seen') return route.fulfill({json:{}})
      if(path==='/taste' && !['remove','skip'].includes(action)) return route.continue()
      errors.push(path+' '+action)
      return route.abort()
    }
    return route.continue()
  })
  const tap=s=>page.tap(s)
  const shot=name=>page.screenshot({path:join(frames,[width,colorScheme,name].join('-')+'.png')})
  const order=()=>page.locator('ol li').evaluateAll(rows=>rows.map(li=>li.dataset.art.split(':')[0]))
  const playing=id=>page.waitForFunction(id=>!player.paused && player.currentTime>0 && player.currentSrc.endsWith('/'+id+'/audio'),id)
  const picker=i=>'#saved-'+ids[i]+' .pick'
  const set='#queueFavorites'
  const center=()=>page.locator(set).evaluate(el=>{
    const b=el.getBoundingClientRect()
    return [b.x+b.width/2,b.y+b.height/2]
  })
  async function sameTarget([x,y]) {
    await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
    const [left,top]=await center()
    assert(Math.abs(x-left)<1 && Math.abs(y-top)<1,'Queue action moved under the finger')
    assert(await page.evaluate(([x,y])=>!!document.elementFromPoint(x,y)?.closest('#queueFavorites'),[x,y]))
  }
  const header=async()=>{
    const boxes=await page.locator('#upnext h2,#upnext .row button,#upnext .remember').evaluateAll(nodes=>
      nodes.map(node=>node.getBoundingClientRect().toJSON()))
    assert.equal(boxes.length,4)
    for(const [i,b] of boxes.entries()) {
      assert(b.x>=0 && b.right<=width)
      if(i) {
        assert(b.width>=44 && b.height>=44)
        assert(boxes[i-1].right<=b.left)
        assert(Math.abs(b.y+b.height/2-boxes[0].y-boxes[0].height/2)<1)
      }
    }
    return boxes.slice(1).map(b=>[b.x,b.width,b.height])
  }
  try {
    await page.goto(origin)
    await page.fill('#password',password)
    await tap('#login button')
    await page.waitForSelector('#playSleeve')
    await shot('idle')
    const positions=before?null:await header()
    await tap('#addQueue')
    await tap('#saved-'+ids[0]+' .playSong')
    await playing(ids[0])
    await page.waitForSelector('ol li:nth-child(2)')
    await tap('#addQueue')
    await tap(picker(1))
    await page.fill('#pickSearch','folk')
    await tap('#close')
    await tap('#play')
    await page.evaluate(()=>{player.currentTime=6})
    await page.waitForFunction(()=>!player.seeking)
    await page.locator('#upnext').evaluate(e=>e.scrollIntoView({block:'start'}))
    const old=await order()
    assert.equal(old.length,3)
    assert.equal(old[0],ids[1])
    await shot('mixed')
    if(before) {
      await tap('#addQueue')
      await page.fill('#pickSearch','')
      await tap('#filters')
      await tap('#favorites')
      await tap('#done')
      await shot('individual')
      return
    }
    const stars=ids.slice(2,5)
    const current=()=>page.evaluate(()=>[player.currentSrc,player.paused,player.currentTime,attempts])
    const paused=await current()
    assert(paused[1] && paused[2]===6)
    await tap(set)
    assert.deepEqual(await order(),stars)
    assert.equal(await page.getAttribute(set,'aria-label'),'Undo queue replacement')
    assert(!await page.isChecked('#autoQueue'))
    assert.deepEqual(await current(),paused)
    assert.deepEqual(await header(),positions)
    await shot('replaced')
    await tap(set)
    assert.deepEqual(await order(),old)
    assert(await page.isChecked('#autoQueue'))
    assert.deepEqual(await current(),paused)
    assert.deepEqual(await header(),positions)
    await shot('undo')
    // Shrinking a scrolled queue must not move Play under the next tap.
    await tap('#addQueue')
    await page.fill('#pickSearch','')
    for(const i of [2,3,6]) await tap(picker(i))
    await tap('#close')
    await page.locator('#upnext').evaluate(e=>e.scrollIntoView({block:'start'}))
    const long=await order()
    assert.equal(long.length,6)
    const point=await center()
    await shot('scrolled')
    await page.touchscreen.tap(...point)
    await sameTarget(point)
    assert.deepEqual(await order(),stars)
    await shot('shorter')
    await page.touchscreen.tap(...point)
    await sameTarget(point)
    assert.deepEqual(await order(),long)
    assert.deepEqual(await current(),paused)
    await tap(set)
    await page.evaluate(()=>{document.querySelector('#listen').scrollTop=0})
    await page.waitForFunction(()=>parseFloat(getComputedStyle(document.querySelector('#listen')).paddingBottom)===28)
    outage=true
    await page.evaluate(()=>dispatchEvent(new Event('online')))
    await page.waitForSelector('#retryAccess')
    outage=false
    await tap('#retryAccess')
    await page.waitForSelector('#queueFavorites[data-undo]')
    assert.deepEqual(await order(),stars)
    assert(!await page.isChecked('#autoQueue'))
    await tap(set)
    assert.deepEqual(await order(),long)
    assert(await page.isChecked('#autoQueue'))
    assert(await page.evaluate(()=>player.paused))
    await tap('#play')
    await playing(ids[0])
    const start=await current()
    await page.locator(set).press('Enter')
    await page.locator(set).press('Enter')
    await tap(set)
    const after=await current()
    assert(after[0]===start[0] && !after[1] && after[2]>=start[2] && after[3]===start[3])
    assert.deepEqual(await order(),stars)
    await shot('playing')
    await tap('ol li:nth-child(2) .remove')
    assert.deepEqual(await order(),[ids[2],ids[4]])
    assert.equal(await page.getAttribute(set,'aria-label'),'Queue favorites')
    await page.evaluate(()=>{player.currentTime=19.9})
    await playing(ids[2])
    assert.deepEqual(await order(),[ids[4]])
    await page.evaluate(()=>{player.currentTime=19.9})
    await playing(ids[4])
    assert.deepEqual(await order(),[])
    assert(!await page.isChecked('#autoQueue'))
    await page.evaluate(()=>{player.currentTime=19.9})
    await page.waitForSelector('#transport',{state:'hidden'})
    assert(await page.isChecked('#autoQueue'))

    const reload=async list=>{
      favorites=list
      await page.reload()
      await page.waitForSelector('#saved-'+ids[0],{state:'attached'})
      if (!recover) await page.waitForSelector('#playSleeve')
    }
    // Likes and inaccessible files cannot clear a mixed queue.
    await reload([])
    await tap('#playSleeve')
    await playing(ids[0])
    await page.waitForSelector('ol li:nth-child(2)')
    const untouched=await order()
    for (const list of [[],[0,5]]) {
      favorites=list
      await tap('#addQueue')
      await tap('#refresh')
      await page.waitForSelector('#refresh:not([aria-busy])')
      await tap('#close')
      assert(await page.isDisabled(set))
      await page.locator(set).evaluate(button=>button.click())
      assert.deepEqual(await order(),untouched)
      assert(await page.isChecked('#autoQueue'))
    }
    await shot('empty')
    await reload([2])
    await page.evaluate(()=>{window.block=true})
    await tap(set)
    await page.waitForSelector('#playerAlert:not(:empty)')
    assert.match(await page.textContent('#playerAlert'),/Tap Play/)
    assert.equal(await page.textContent('#title'),names[2])
    assert.deepEqual(await order(),[])
    await shot('blocked')
    await tap('#play')
    await playing(ids[2])
    assert.equal(await page.evaluate(()=>attempts),2)
    await tap(set)
    assert(await page.isDisabled(set))
    assert(await page.isChecked('#autoQueue'))
    assert.equal(await page.evaluate(()=>attempts),2)

    await reload([2,3,4,5])
    await tap('#autoQueue')
    await tap(set)
    await playing(ids[2])
    assert.deepEqual(await order(),ids.slice(3,5))
    await tap(set)
    assert.deepEqual(await order(),[])
    assert(!await page.isChecked('#autoQueue'))
    assert.equal(await page.evaluate(()=>attempts),1)
    await tap(set)
    await tap('#autoQueue')
    assert.equal(await page.getAttribute(set,'aria-label'),'Queue favorites')
    assert.equal((await order()).length,4)
    assert.deepEqual((await order()).slice(0,2),ids.slice(3,5))
    assert.equal(await page.evaluate(()=>localStorage.getItem('autoQueue')),'on')

    // Protect in-flight work. Completion does not replace the paused song.
    recover=true
    await reload([2,3,4])
    await page.waitForSelector('ol li')
    await tap('#addQueue')
    await tap('#saved-'+ids[0]+' .playSong')
    await playing(ids[0])
    await tap('#play')
    const request=page.locator('ol li:first-child')
    await request.evaluate(row=>{window.pendingRow=row})
    await tap(set)
    assert(await request.evaluate(row=>row===pendingRow))
    assert.deepEqual((await order()).slice(1),stars)
    await shot('pending')
    store.reserve(job,400000)
    await store.record({id:job,title:'Completed request',createdAt:new Date().toISOString(),seconds:20,cost:40},recording())
    recover=false
    finish.resolve()
    await page.waitForSelector('ol li:first-child .playReady')
    assert(await request.evaluate(row=>row===pendingRow))
    assert.deepEqual(await order(),[job,...stars])
    assert(await page.evaluate(()=>player.paused))
    await tap(set)
    assert.equal((await order())[0],job)
    await tap(set)
    assert.deepEqual(await order(),[job,...stars])
    await shot('recovered')

    more=100
    await reload([2,3,4])
    await tap(set)
    await playing(ids[2])
    assert.equal(await page.textContent('#count'),'102')
    assert.deepEqual(await header(),positions)
    await page.locator('#upnext').evaluate(e=>e.scrollIntoView({block:'start'}))
    await shot('long')
    const undoPoint=await center()
    await page.touchscreen.tap(...undoPoint)
    await sameTarget(undoPoint)
    assert.equal((await order()).length,2)
    await page.touchscreen.tap(...undoPoint)
    assert.equal(await page.textContent('#count'),'102')
    assert.equal(await page.evaluate(()=>attempts),1)
    await tap('#gear')
    await tap('#access')
    await tap('#confirmSignOut')
    await page.waitForSelector('#login')
    assert.equal(await page.locator('ol li').count(),0)
    assert.equal(await page.getAttribute(set,'aria-label'),'Queue favorites')
    assert(await page.isDisabled(set))
    assert(await page.isChecked('#autoQueue'))
    const guest=await page.request.get(origin+'/s/'+ids[0])
    assert.equal(guest.status(),200)
    assert.doesNotMatch(await guest.text(),/favorite|autoQueue|upnext/i)
    assert.deepEqual(errors,[])
    console.log(width,colorScheme,'passed')
  } catch(error) {await shot('error');throw error}
  finally {finish.resolve();await page.close();server.close();await rm(dir,{force:true,recursive:true})}
}
try {
  for(const width of [390,320,1280]) await Promise.all(['light','dark'].map(theme=>run(width,theme)))
} finally {await browser.close()}
