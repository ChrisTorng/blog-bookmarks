import test from 'node:test';
import assert from 'node:assert/strict';
import { publicTagsList, publicTagsCachePath, publicCanonicalSlug } from '../src/data.js';

test('public tag catalog uses a normalized internal cache URL', async () => {
  const tags=[{id:'ai',name:'AI',count:4}];
  const env={SITE_URL:'https://example.org/',DB:{prepare(){throw Error('unexpected D1 read')}}};
  const ctx={exports:{PublicCache:{async fetch(req){
    assert.equal(new URL(req.url).pathname,publicTagsCachePath);
    assert.equal(new URL(req.url).search,'');
    assert.equal(req.headers.has('Cookie'),false);
    return Response.json(tags);
  }}}};
  assert.deepEqual(await publicTagsList(env,ctx),tags);
});
test('local public tag catalog bypasses cache', async () => {
  const env={AUTH_MODE:'local',DB:{prepare(sql){
    assert.match(sql,/public_count/);
    return {all:async()=>({results:[]})};
  }}};
  assert.deepEqual(await publicTagsList(env,{exports:{PublicCache:{fetch(){throw Error('unexpected cache call')}}}}),[]);
});
test('canonical lookup reads only published slug and resolves aliases',async()=>{
  const queries=[];
  const db={prepare(sql){queries.push(sql);return {bind(key){assert.equal(key,'old');return {first:async()=>queries.length===1?null:{slug:'new'}}}}}};
  assert.equal(await publicCanonicalSlug(db,'old'),'new');
  assert.equal(queries.length,2);
  for(const sql of queries){assert.match(sql,/stage>=3/);assert.doesNotMatch(sql,/title|summary|bookmark_tags/)}
});
test('private or missing ID cannot produce a public redirect',async()=>{
  let reads=0;
  const db={prepare(sql){assert.match(sql,/id=\? AND stage>=3/);reads++;return {bind(){return {first:async()=>null}}}}};
  assert.equal(await publicCanonicalSlug(db,'missing',true),null);
  assert.equal(reads,1);
});
