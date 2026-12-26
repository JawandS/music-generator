import test from 'node:test'
import assert from 'node:assert/strict'
import {indexSong,matches} from '../public/catalog.js'

test('combined words and filters find mixed and untagged songs',()=>{
  const song=indexSong({title:'Café road',prompt:'Slow jazz with a warm guitar. No rap.',refinedPrompt:'Dreamy folk with brass'})
  assert.deepEqual(song.tags,{genre:['Folk','Jazz'],mood:['Dreamy','Warm']})
  assert(matches(song,'BRASS cafe guitar',{genre:'jazz',mood:'dreamy'}))
  assert(!matches(song,'brass',{genre:'rap'}))
  assert(matches(indexSong({title:'One',prompt:'Plucked strings'}),'str one',{}))
})

test('automatic tags ignore legacy overrides and index submitted choices on fallback',()=>{
  const tags={genre:['Percussive'],mood:['Dawn']}
  const song=indexSong({prompt:'',submittedPrompt:'style: Hip-hop; mood: mellow',tags})
  assert.deepEqual(song.tags,{genre:['Hip-hop'],mood:['Mellow']})
  assert(!matches(song,'dawn',{}))
  assert.deepEqual(tags.genre,['Percussive'])
})

import {shortTitle} from '../public/ui.js'
test('presentation hides only the generated suffix and retains the original title',()=>{
  const song={title:'Ruby Echo · 4FA0'}
  assert.equal(shortTitle(song),'Ruby Echo')
  assert.equal(song.title,'Ruby Echo · 4FA0')
  assert.equal(shortTitle({title:'Side A · Blue Moon'}),'Side A · Blue Moon')
})

test('bookmarks and likes filter independently and intersect search, genre and mood',()=>{
  for(const rating of ['like','dislike',null]) for (const favorite of [undefined,false,true]){
    const song=indexSong({title:'Neon Shop',prompt:'Moody jazz with a brushed snare',rating,favorite})
    const filters={genre:'jazz',mood:'moody'}
    assert.equal(matches(song,'snare',{...filters,favorites:true}),favorite===true)
    assert.equal(matches(song,'snare',{...filters,likes:true}),rating==='like')
    assert.equal(matches(song,'snare',{...filters,likes:true,favorites:true}),favorite===true && rating==='like')
    assert(!matches(song,'horn',{favorites:true}))
    assert(!matches(song,'',{genre:'disco',favorites:true}))
  }
})
