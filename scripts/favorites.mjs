// Disposable local recordings only. No owner data or provider requests.
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {mkdtemp,rm} from 'node:fs/promises'
import {join,resolve} from 'node:path'
import {tmpdir} from 'node:os'
import {recording} from './recording.mjs'
const before=process.argv[2]==='--before'
const root=resolve(before ? process.argv[3] : '.')
const {library}=await import(join(root,'library.js'))
const {station}=await import(join(root,'server.js'))
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE || 'playwright-core')
const frames=await mkdtemp(join(tmpdir(),'stars-'))
console.log('Private frames in',frames)
const browser=await chromium.launch()
const names=['A Window Over the Harbor at the End of Winter','Side Street','Old Station','City Light','After Hours']
const ids=names.map((_,i)=>'721ddc98-f365-4394-a832-d4e8e946cc0'+i)
async function run(width,colorScheme) {
  const dir=await mkdtemp(join(tmpdir(),'songs-'))
  const password=randomUUID(),store=library(dir)
  for (const [i,id] of ids.entries()) {
    store.reserve(id,400000)
    await store.record({id,title:names[i],prompt:i<2?'Dreamy jazz with muted brass':'Bright rock',
      createdAt:new Date(1774000000000-i*60000).toISOString(),seconds:20,rating:['like',null,'dislike'][i]??null,
      public:!i,cost:80},recording())
  }
  const server=station({RADIO_DATA_DIR:dir,RADIO_PASSWORD:password,ELEVENLABS_API_KEY:'fixture'},url=>{
    assert(url.endsWith('/subscription'))
    return Response.json({character_limit:100,character_count:5})
  })
  await new Promise(r=>server.listen(0,'127.0.0.1',r))
  const origin='http://127.0.0.1:'+server.address().port
  const page=await browser.newPage({viewport:{width,height:width===320?640:844},deviceScaleFactor:1,
    isMobile:width<768,hasTouch:true,colorScheme})
  page.setDefaultTimeout(12000)
  await page.addInitScript(()=>{
    const Native=window.Audio
    window.Audio=class extends Native {constructor(...args){super(...args);if(!args.length)window.player=this}}
  })
  const shot=label=>page.screenshot({path:join(frames,width+'-'+colorScheme+'-'+label+'.png')})
  const tap=s=>page.tap(s)
  const info=i=>'#saved-'+ids[i]+' .trackInfo'
  const visible=()=>page.locator('#pickList li:visible b').allTextContents()
  const settled=(selected,s='#favorite')=>page.waitForSelector(s+'[aria-pressed='+selected+']:not([aria-busy])',{state:'attached'})
  const writes=[],errors=[]
  let action,read
  page.on('pageerror',error=>errors.push(error.message))
  await page.route('**/*',async route=>{
    const req=route.request(),{pathname}=new URL(req.url())
    if (['/song','/suggest','/refine','/match'].includes(pathname)) {
      errors.push(pathname)
      return route.abort()
    }
    if (pathname==='/library' && read) {
      const gate=read
      read=null
      const response=await route.fetch()
      gate.ready.resolve()
      await gate.promise
      return route.fulfill({response})
    }
    if (pathname!=='/favorite') return route.continue()
    writes.push(req.postDataJSON())
    const mode=action
    action=null
    if (!mode) return route.continue()
    if (mode==='failed' || mode.rejectSave) {
      await mode.promise
      return route.fulfill({status:507,json:{error:'Unavailable'}})
    }
    const response=await route.fetch()
    if (mode==='lost') return route.abort()
    await mode.promise
    await route.fulfill({response})
  })
  async function hitboxes(selector) {
    const boxes=await page.locator(selector).evaluateAll(nodes=>nodes.map(b=>b.getBoundingClientRect().toJSON()))
    boxes.forEach((b,i)=>{
      assert(b.width>=44 && b.height>=44 && b.x>=0 && b.right<=width)
      if(i) assert(boxes[i-1].right<=b.left)
    })
    return boxes
  }
  try {
    await page.goto(origin)
    await page.fill('#password',password)
    await tap('#login button')
    await tap('#playSleeve')
    await page.waitForFunction(()=>player.currentTime>.15)
    await page.waitForSelector('ol li:nth-child(2)')
    assert.equal(await page.textContent('#title'),names[0])
    await shot('liked')
    if (!before) {
      const boxes=await hitboxes('.controls button')
      assert.equal(boxes.length,5)
      assert.equal(boxes[2].x+boxes[2].width/2,(boxes[0].x+boxes[4].right)/2)
      assert.equal(await page.getAttribute('#vote [value=like]','title'),'Undo like')
      await settled(false)
      const queue=await page.locator('ol').innerText()
      const time=await page.evaluate(()=>player.currentTime)
      const gate=action=Promise.withResolvers()
      await tap('#favorite')
      await page.waitForSelector('#favorite[aria-busy=true][aria-pressed=true]')
      await tap('#favorite')
      gate.resolve()
      await settled(false)
      assert.deepEqual(writes,[true,false].map(favorite=>({id:ids[0],favorite})))
      action='lost'
      await tap('#favorite')
      await settled(true)
      assert.equal(store.get(ids[0]).favorite,true)
      assert.equal(await page.locator('ol').innerText(),queue)
      assert.deepEqual(await hitboxes('.controls button'),boxes)
      assert(await page.evaluate(t=>!player.paused && player.currentTime>t,time))
      await shot('starred')
    }
    await tap('#play')
    await tap('#addQueue')
    await tap('#filters')
    await tap('#favorites')
    await page.selectOption('#genre','jazz')
    await page.selectOption('#mood','dreamy')
    await shot('filters')
    await tap('#done')
    await page.fill('#pickSearch','harbor')
    assert.deepEqual(await visible(),[names[0]])
    await shot('filtered')
    await tap(info(0))
    await shot('details')
    if (before) return
    const row=await hitboxes('#songBody > .row button')
    assert.equal(row.length,5)
    await settled(true,'#detailFavorite')
    await tap('#detailFavorite')
    await settled(false,'#detailFavorite')
    assert.deepEqual(await hitboxes('#songBody > .row button'),row)
    assert.equal(await page.getAttribute('#ratings [value=like]','aria-pressed'),'true')
    assert(await page.evaluate(()=>player.paused))
    await page.goBack()
    await page.waitForSelector('#resetFilters')
    assert(await page.locator('#resetFilters').evaluate(el=>el===document.activeElement))
    await shot('empty')
    await tap('#resetFilters')
    await tap('#recent')
    assert.deepEqual(await visible(),names)
    // A late failure belongs to its own song, even after Back.
    await tap(info(3))
    const failure=action={...Promise.withResolvers(),rejectSave:true}
    await tap('#detailFavorite')
    await page.waitForSelector('#detailFavorite[aria-busy=true]')
    await tap('#close')
    await page.waitForSelector('#picker')
    const bounds=await page.locator(info(3)).boundingBox()
    failure.resolve()
    await page.waitForSelector(info(3)+' [role=alert]')
    assert.deepEqual(await page.locator(info(3)).boundingBox(),bounds)
    assert.equal(await page.textContent('#playerAlert'),'')
    await shot('back')
    await tap(info(3))
    await settled(false,'#detailFavorite')
    assert.match(await page.textContent('#sheetError'),/retry/)
    for (const state of [true,false]) {
      await tap('#detailFavorite')
      await settled(state,'#detailFavorite')
      assert.equal(await page.textContent('#sheetError'),'')
    }
    await tap('#close')
    assert.equal(await page.locator('#pickList [role=alert]').count(),0)
    for (const i of [1,2]) {
      await tap(info(i))
      if (i===1) {
        const position=await page.locator('#detailFavorite').boundingBox()
        action='failed'
        await tap('#detailFavorite')
        await page.waitForSelector('#sheetError:not(:empty)')
        await settled(false,'#detailFavorite')
        assert.deepEqual(await page.locator('#detailFavorite').boundingBox(),position)
        assert((await page.locator('#sheetTitle').boundingBox()).height<40)
        await shot('failed')
      }
      await tap('#detailFavorite')
      await settled(true,'#detailFavorite')
      assert.equal(await page.textContent('#sheetError'),'')
      assert.equal(store.get(ids[i]).rating,i===1?null:'dislike')
      assert.equal(store.get(ids[i]).public,false)
      await tap('#close')
    }
    assert.deepEqual(await visible(),names)
    await tap('#filters')
    await tap('#likes')
    await tap('#done')
    assert.deepEqual(await visible(),[names[0]])
    await tap('#filters')
    await tap('#favorites')
    await tap('#done')
    assert.deepEqual(await visible(),[])
    await tap('#chips button:has-text("Likes")')
    assert.deepEqual(await visible(),[names[1],names[2]])
    await tap('#recommended')
    assert.deepEqual((await visible()).sort(),[names[1],names[2]].sort())
    await page.reload()
    await tap('#playSleeve')
    await settled(false)
    await tap('#addQueue')
    await tap(info(2))
    await settled(true,'#detailFavorite')
    await shot('disliked')
    await tap('#ratings [value=dislike]')
    await page.waitForSelector('#ratings [value=dislike][aria-pressed=false]')
    await settled(true,'#detailFavorite')
    assert.equal(store.get(ids[2]).favorite,true)
    await tap('#close')
    const delayed=read={...Promise.withResolvers(),ready:Promise.withResolvers()}
    await tap('#refresh')
    await delayed.ready.promise
    await tap(info(0))
    await tap('#detailFavorite')
    await settled(true,'#detailFavorite')
    delayed.resolve()
    await page.waitForSelector('#refresh:not([aria-busy])',{state:'attached'})
    await settled(true,'#detailFavorite')
    await tap('#close')
    await tap('#close')
    await settled(true)
    const old=action=Promise.withResolvers()
    await tap('#favorite')
    const sent=page.waitForResponse(origin+'/favorite')
    await tap('#skip')
    await page.waitForFunction(title=>document.querySelector('#title').textContent!==title,names[0])
    const selected=await page.textContent('#title')
    const next=ids[names.indexOf(selected)]
    assert(next)
    old.resolve()
    await sent
    await settled(store.get(next).favorite)
    // Playback can advance behind the sheet. Back must label the new song.
    await tap('#addQueue')
    await tap(info(0))
    await page.evaluate(()=>{player.currentTime=19.9})
    await page.waitForFunction(title=>document.querySelector('#title').textContent!==title && !player.paused,selected)
    const current=ids[names.indexOf(await page.textContent('#title'))]
    assert(current && current!==next)
    await tap('#close')
    await page.waitForSelector('#saved-'+current+' .pick[aria-label^=Playing]')
    assert.equal(await page.locator('#pickList .pick[aria-label^=Playing]').count(),1)
    await tap('#close')
    const late=action=Promise.withResolvers()
    await tap('#favorite')
    const locked=page.waitForResponse(origin+'/favorite')
    await tap('#gear')
    await tap('#access')
    await tap('#confirmSignOut')
    await page.waitForSelector('#login')
    late.resolve()
    await locked
    assert.equal(await page.locator('#pickList li').count(),0)
    assert.equal(await page.getAttribute('#favorite','aria-label'),'Favorite')
    assert.deepEqual(errors,[])
    console.log(width,colorScheme,'passed')
  } catch (e) {await shot('error');throw e}
  finally {await page.close();server.close();await rm(dir,{force:true,recursive:true})}
}
try {
  for (const width of [390,320,1280]) await Promise.all(['light','dark'].map(theme=>run(width,theme)))
} finally {await browser.close()}
