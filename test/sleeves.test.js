import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {get} from 'node:http'
import {mkdtempSync,rmSync,readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import jpeg from 'jpeg-js'
import {library,sharedPage} from '../library.js'
import {sleeve} from '../public/sleeve.js'
import {playbackLog} from '../public/ui.js'
import {station} from '../server.js'

test('message previews use only an escaped public title and guest-safe artwork',()=>{
  const id=randomUUID(), origin='https://radio.jawand.dev'
  const song={id,public:true,title:'"Salt" & Sea · ABCD',prompt:'hidden request',rating:'dislike',cover:true}
  const head=fields=>sharedPage({...song,...fields}).toString().split('</head>')[0]
  const tags=head({})
  assert.match(tags,/<meta property="og:title" content="&quot;Salt&quot; &amp; Sea">/)
  assert.ok(tags.includes(`<meta property="og:url" content="${origin}/s/${id}">`))
  assert.ok(tags.includes(`<meta property="og:image" content="${origin}/songs/${id}/cover">`))
  assert.ok(tags.includes(`<meta name="twitter:image" content="${origin}/songs/${id}/cover">`))
  assert.doesNotMatch(tags,/hidden request|dislike|ABCD|<body/)
  for(const state of [{photoCover:true},{cover:false},{cover:false,coverPending:true}]) {
    const fallback=head(state)
    assert.ok(fallback.includes(`<meta property="og:image" content="${origin}/icon-512.png">`))
    assert.doesNotMatch(fallback,/\/cover|data:image|photoCover/)
  }
})

test('public preview URLs stay on the station and omit query strings', {skip:!process.env.CI}, async t=>{
  const dir=mkdtempSync(join(tmpdir(),'preview-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const id=randomUUID(), store=library(dir)
  store.reserve(id,10000)
  await store.record({id,title:'Salt Air',public:true},Buffer.from('audio'))
  await store.illustrate(id,async()=>jpeg.encode({width:1,height:1,data:Buffer.alloc(4)}).data)
  const server=station({RADIO_DATA_DIR:dir})
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  t.after(()=>server.close())
  const url='http://127.0.0.1:'+server.address().port+'/s/'+id+'?private-query'
  for(const host of ['radio.jawand.dev','radio-preview.up.railway.app','other.example']) {
    const headers={host,'x-forwarded-host':'other.example'}
    const page=await new Promise((resolve,reject)=>get(url,{headers},resolve).on('error',reject))
    const html=await new Response(page).text()
    const origin='https://'+(host==='other.example'?'radio.jawand.dev':host)
    assert.ok(html.includes(`content="${origin}/s/${id}"`))
    assert.ok(html.includes(`content="${origin}/songs/${id}/cover"`))
    assert.doesNotMatch(html,/other\.example|private-query/)
  }
})

test('missing, failed and orphaned art survive restart without writing on read',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'sleeve-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const store=library(dir), id=randomUUID()
  store.reserve(id,10000)
  await store.record({id,title:'Fixture',cover:false},Buffer.from('audio'))
  assert.equal(store.get(id).coverState,'absent')
  const attempt=store.illustrate(id,async()=>{throw Error('private')})
  assert.equal(store.get(id).coverState,'pending')
  await assert.rejects(attempt)
  const song=library(dir).get(id)
  assert.equal(song.coverState,'failed')
  assert.ok(sharedPage(song).toString().includes(sleeve(id)))
  assert.notEqual(sleeve(id),sleeve(randomUUID()))
  const saved=()=>readFileSync(join(dir,id,'song.json'),'utf8')
  const original=saved()
  assert.doesNotMatch(original,/private|coverState|coverPending/)
  const path=join(dir,id,'cover.jpg')
  writeFileSync(path,Buffer.from([255,216,1,255,217]))
  assert.equal(store.get(id).cover,false)
  writeFileSync(path,jpeg.encode({width:1,height:1,data:Buffer.alloc(4)}).data)
  assert.equal(library(dir).get(id).coverState,'ready')
  assert.equal(saved(),original)
  store.update(id,{photoCover:true,cover:false})
  assert.equal(store.get(id).cover,false)
  assert.ok(sharedPage(store.get(id)).toString().includes('/icon-512.png'))
})

test('playback log is opt-in, bounded and ignores late results after lock',async()=>{
  const nodes={}
  globalThis.window=new EventTarget()
  globalThis.document=Object.assign(new EventTarget(),{getElementById:id=>nodes[id]??=new EventTarget()})
  const audio=Object.assign(new EventTarget(),{volume:.8,muted:true,currentTime:9,readyState:4,play:async()=>{}})
  const log=playbackLog(audio,()=>'pending')
  await log.start('tap')
  assert.equal(nodes.traceOutput.textContent,undefined)
  nodes.traceToggle.onclick()
  log.begin()
  log.timing('refine;dur=4512, buffer;dur=45, music;dur=private, private;dur=3')
  assert.match(nodes.traceOutput.textContent,/refine=4512ms/)
  assert.doesNotMatch(nodes.traceOutput.textContent,/private/)
  log.note('system-play')
  await log.start('system')
  assert.match(nodes.traceOutput.textContent,/system-accepted .*vol=0.80 muted next=pending/)
  for (let i=0;i<85;i++) audio.dispatchEvent(new Event('pause'))
  assert.equal(nodes.traceOutput.textContent.split('\n').length,80)
  const pending=log.start('tap')
  log.reset()
  await pending
  assert.equal(nodes.traceOutput.textContent,'')
})
