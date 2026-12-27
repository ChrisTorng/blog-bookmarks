import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {needsLocalizedTitle,localizeMissingTitle} from '../src/title-translation.js';
import {DatabaseSync} from 'node:sqlite';
const data=readFileSync(new URL('../src/data.js',import.meta.url),'utf8');
const api=readFileSync(new URL('../src/api.js',import.meta.url),'utf8');
const source=data.slice(data.indexOf('export async function patch('),data.indexOf('export async function remove(')).replace('export async','async');
function fixture(stage){
 const sqlite=new DatabaseSync(':memory:');
 sqlite.exec(`CREATE TABLE bookmarks(id TEXT PRIMARY KEY,stage INTEGER,deferred INTEGER,status INTEGER,summary TEXT,slug TEXT,url TEXT,normalized_url TEXT,redirect_url TEXT,title TEXT,title_original TEXT,title_zh TEXT,image_url TEXT,reference_links TEXT,image_suppressed INTEGER,read_at TEXT,published_at TEXT,starred_at TEXT,updated_at TEXT);
 INSERT INTO bookmarks(id,stage,deferred,status,summary,slug,url,normalized_url,title,image_suppressed) VALUES('x',${stage},0,0,'original summary','original-slug','https://example.org','https://example.org','Title',0);`);
 const db={prepare(sql){return {bind(...values){return {first:async()=>sqlite.prepare(sql).get(...values),run:async()=>({meta:{changes:sqlite.prepare(sql).run(...values).changes}})};}};}};
 const get=async()=>{const row=sqlite.prepare('SELECT * FROM bookmarks WHERE id=?').get('x');return {...row,status:row.stage===1&&row.deferred===1?5:row.stage,tags:['AI'],references:[]};};
 const validate=raw=>({...raw,summary:String(raw.summary??'').trim()||null,redirect_url:raw.redirect_url??null,title_original:raw.title_original??null,title_zh:raw.title_zh??null,image_url:raw.image_url??null});
 const patch=new Function('get','needsSummaryRepair','validate','replaceTags','translatedBookmarkSlug','ensureSlug','needsLocalizedTitle','localizeMissingTitle',source+';return patch;')(get,s=>!String(s??'').trim(),validate,async()=>{},async()=>'',async()=>{},needsLocalizedTitle,localizeMissingTitle);
 return {db,sqlite,get,patch:raw=>patch(db,'x',raw)};
}
test('public summary changes cannot clear, but valid edits and explicit unpublish are allowed',async()=>{
 for(const stage of [3,4]){
  const {patch,get,sqlite}=fixture(stage);
  for(const summary of ['',null,'   ']){
   await assert.rejects(patch({summary}),/摘要不可清空/);
   await assert.rejects(patch({status:2,summary}),/摘要不可清空/);
  }
  await assert.rejects(patch({status:2,quick:true}),/完整書籤管理/);
  await assert.rejects(patch({status:5,quick:true}),/完整書籤管理/);
  assert.equal((await get()).status,stage);
  assert.equal((await patch({summary:'corrected summary'})).summary,'corrected summary');
  assert.equal((await patch({status:2})).status,2);
  assert.equal((await patch({summary:''})).summary,null);
  await assert.rejects(patch({status:3}),/摘要空白/);
  await patch({summary:'fixed summary'});
  const result=await patch({status:3});
  assert.equal(result.status,3);
  assert.equal(result.slug,'original-slug');
  sqlite.close();
 }
});
test('dedicated clear SQL rejects public/recommended stage, permits private with matching summary',()=>{
 const sql=api.match(/"(UPDATE bookmarks SET summary=NULL,updated_at=\? WHERE id=\? AND stage IN \(0,1,2\) AND summary IS \?)"/)?.[1];
 assert.ok(sql);
 for(const status of [0,1,2,3,4]){
  const {sqlite}=fixture(status);
  const statement=sqlite.prepare(sql);
  assert.equal(statement.run('now','x','stale summary').changes,0);
  assert.equal(statement.run('now','x','original summary').changes,[3,4].includes(status)?0:1);
  sqlite.close();
 }
});

test('repair, recommendation, unpublish and republish retain the first public timestamp',async()=>{
 const {patch,sqlite}=fixture(3);
 const first='2026-11-08T16:01:02.345Z';
 sqlite.prepare("UPDATE bookmarks SET published_at=? WHERE id='x'").run(first);
 for(const update of [{summary:'Corrected summary'}, {status:4}, {status:2}, {summary:'Summary repaired while private'}, {status:3}, {status:4}]){
   const result=await patch(update);
   assert.equal(result.published_at,first);
   assert.equal(result.slug,'original-slug');
 }
 sqlite.close();
 const fresh=fixture(0);
 assert.equal((await fresh.patch({status:1})).published_at,null);
 const published=await fresh.patch({status:3});
 assert.match(published.published_at,/^\d{4}-\d{2}-\d{2}T/);
 fresh.sqlite.close();
});
