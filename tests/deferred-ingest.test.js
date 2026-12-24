import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {api} from '../src/api.js';
import {create,get,applyDeferredClassification,deferredClassifierPrefix} from '../src/data.js';

// Real SQLite schema + D1's transactional batch contract, without network,
// Workers AI charges or modifying the production bookmark database.
function database(){
 const sql=new DatabaseSync(':memory:');
 for(const file of readdirSync(new URL('../migrations/',import.meta.url)).sort())
   sql.exec(readFileSync(new URL('../migrations/'+file,import.meta.url),'utf8'));
 sql.exec("INSERT OR IGNORE INTO tags(id,name) VALUES('default','default'),('ai','AI'),('music','Music')");
 const db={
  prepare(query){const bind=(...args)=>{const s=sql.prepare(query);return {
   first:async()=>s.get(...args)||null,all:async()=>({results:s.all(...args)}),
   run:async()=>({meta:{changes:Number(s.run(...args).changes)}})
  }};return {...bind(),bind};},
  async batch(statements){sql.exec('BEGIN');try{const result=[];for(const s of statements)result.push(await s.run());sql.exec('COMMIT');return result;}catch(e){sql.exec('ROLLBACK');throw e;}}
 };
 return {db,sql};
}
test('ingest acknowledges a committed unread bookmark before slow AI and repeated POST is idempotent',{timeout:5000},async t=>{
 const {db,sql}=database();t.after(()=>sql.close());
 t.mock.method(globalThis,'fetch',async()=>new Response('',{status:404}));
 let release,started;const modelStarted=new Promise(r=>started=r);
 const classification=new Promise(resolve=>release=resolve);
 const jobs=[];
 const env={DB:db,INGEST_TOKEN:'test-secret',AI:{run:async(_,options)=>{
  if(options.messages?.[0]?.content.includes('個人書籤決定主題標籤')){started();return classification;}
  return {response:JSON.stringify({winner:'original',confidence:1})};
 }}};
 const url='https://example.org/bookmark-fast';
 const post=(path,payload)=>{const req=new Request('https://test.example/bookmarks/api/ingest'+path,{method:'POST',headers:{Authorization:'Bearer test-secret','Content-Type':'application/json'},body:JSON.stringify(payload)});return api(req,env,new URL(req.url),{waitUntil(p){jobs.push(p);}});};
 const raw={url,title:'AI test',summary:'A genuine description of the machine learning research and its findings.',image_url:'https://example.org/image.jpg',defer_classification:true};
 // This must resolve before the held classifier promise.
 const response=await post('',raw);
 assert.equal(response.status,201);const saved=await response.json();
 await modelStarted;
 assert.equal(saved.item.status,0);assert.equal(saved.alreadyExists,false);
 assert.deepEqual((await get(db,saved.item.id,true)).tags,['default']);
 const again=await post('',raw);assert.equal(again.status,201);const repeat=await again.json();
 assert.equal(repeat.alreadyExists,true);assert.equal(repeat.item.id,saved.item.id);
 const check=await post('/status',{urls:[url]});assert.equal(check.status,200);
 assert.deepEqual((await check.json()).map(x=>x.id),[saved.item.id]);
 release({response:'{"tags":["AI"]}'});await Promise.all(jobs);
 assert.deepEqual((await get(db,saved.item.id,true)).tags,['AI']);
 assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM bookmarks').get().n,1);
 assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM bookmark_settings WHERE key=?').get(deferredClassifierPrefix+saved.item.id).n,0);
 const conflicting=await post('/remove',{url,expected_id:'wrong-id'});assert.equal(conflicting.status,409);
 assert.ok(await get(db,saved.item.id,true));
 const removed=await post('/remove',{url,expected_id:saved.item.id});assert.equal((await removed.json()).deleted,true);
 const repeatedRemove=await post('/remove',{url,expected_id:saved.item.id});assert.equal((await repeatedRemove.json()).deleted,false);
});
test('deferred classifier cannot overwrite review or changed selections',async()=>{
 const {db,sql}=database();try{
  const {item}=await create(db,{url:'https://example.org/manual',title:'Manual',tags:['default']},{deferredClassification:true});
  sql.prepare('DELETE FROM bookmark_tags WHERE bookmark_id=?').run(item.id);
  sql.prepare("INSERT INTO bookmark_tags(bookmark_id,tag_id) VALUES(?,'music')").run(item.id);
  assert.equal(await applyDeferredClassification(db,item.id,['default'],['AI']),false);
  assert.deepEqual((await get(db,item.id,true)).tags,['Music']);
  sql.prepare('UPDATE bookmarks SET stage=2 WHERE id=?').run(item.id);
  assert.equal(await applyDeferredClassification(db,item.id,['Music'],['AI']),false);
 }finally{sql.close();}
});

test('metadata-only page recovery creates a private unsummarized record without AI or duplicate writes',async t=>{
 const {db,sql}=database();t.after(()=>sql.close());
 let aiCalls=0;
 const env={DB:db,INGEST_TOKEN:'test-secret',AI:{run(){aiCalls++;throw Error('unexpected AI');}}};
 const post=async payload=>{
  const req=new Request('https://test.example/bookmarks/api/ingest/page',{method:'POST',headers:{Authorization:'Bearer test-secret','Content-Type':'application/json'},body:JSON.stringify(payload)});
  const response=await api(req,env,new URL(req.url),{waitUntil(){throw Error('unexpected background task');}});
  assert.equal(response.status,200);return response.json();
 };
 const url='https://example.org/very-long-article';
 const lookup=await post({mode:'lookup',url});assert.equal(lookup.item,null);
 const saved=await post({mode:'save',url,title_original:'Long article'});
 assert.equal(saved.item.summary,null);assert.deepEqual(saved.item.tags,[]);assert.equal(saved.item.status,1);assert.equal(saved.ready,false);
 const again=await post({mode:'save',url,title_original:'Different title'});
 assert.equal(again.alreadyExists,true);assert.equal(again.item.id,saved.item.id);assert.equal(again.item.title,'Long article');
 assert.equal(aiCalls,0);
 assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM bookmarks').get().n,1);
});

test('long browser capture leaves full cached source and unclassified pending bookmark after AI failure',async t=>{
 const {db,sql}=database();t.after(()=>sql.close());
 const env={DB:db,INGEST_TOKEN:'test-secret',AI:{run:async()=>{throw Error('AI unavailable');}}};
 const url='https://example.org/long-capture-failed';
 const content='Verified article text. '.repeat(10500)+' END OF SOURCE';
 const post=async payload=>{
  const req=new Request('https://test.example/bookmarks/api/ingest/page',{method:'POST',headers:{Authorization:'Bearer test-secret','Content-Type':'application/json'},body:JSON.stringify({url,...payload})});
  return api(req,env,new URL(req.url),{waitUntil(){}});
 };
 assert.ok(content.length>150000);
 const response=await post({mode:'capture',title_original:'Long report',complete:true,repair:true,content});
 assert.ok(response.status>=400);
 const saved=await (await post({mode:'lookup'})).json();
 assert.equal(saved.item.status,1);assert.equal(saved.item.summary,null);assert.deepEqual(saved.item.tags,[]);assert.equal(saved.ready,false);
 const row=sql.prepare('SELECT body,summary FROM article_reading WHERE url=?').get(url);
 assert.equal(row.body,content);assert.equal(row.summary,null);
 const repeated=await (await post({mode:'save',title_original:'Another name'})).json();
 assert.equal(repeated.item.id,saved.item.id);
});
