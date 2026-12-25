import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {api} from '../src/api.js';
import {create} from '../src/data.js';
import {attachPublicReading} from '../src/reading-format.js';
import {readingAdminPage} from '../src/admin-reading.js';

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
test('protected admin lookup and long-document synthesis share one saved result and preserve original bookmark',async t=>{
 const {db,sql}=database();t.after(()=>sql.close());
 const url='https://example.org/long-report';
 const {item}=await create(db,{url,title:'Long report',summary:'Original short summary',tags:['AI']});
 const long='<div class="article-content"><h2>Beginning</h2><p>'+('First part. '.repeat(14000))+'</p><h2>End</h2><p>'+('Last part. '.repeat(10000))+'FINAL SENTINEL</p></div>';
 t.mock.method(globalThis,'fetch',async()=>new Response(long,{headers:{'content-type':'text/html'}}));
 const seen=[];
 const env={DB:db,AUTH_MODE:'local',LOCAL_ADMIN_TOKEN:'bookmarks-local-test-secret-2026',AI:{run:async(_,options)=>{
  seen.push(options.messages[1].content);
  return {response:'完整摘要',usage:{prompt_tokens:1000,completion_tokens:30}};
 }}};
 const post=async(raw,auth=true)=>{
  const req=new Request('http://localhost/bookmarks/api/admin/reading',{method:'POST',headers:{'Content-Type':'application/json',...(auth?{Authorization:'Bearer bookmarks-local-test-secret-2026'}:{})},body:JSON.stringify({id:item.id,...raw})});
  return api(req,env,new URL(req.url),{waitUntil(){}});
 };
 assert.equal((await post({mode:'manual'},false)).status,401);
 const first=await post({mode:'lookup'});assert.equal(first.status,200);assert.equal((await first.json()).summary,null);
 const response=await post({mode:'manual',stream:true});assert.equal(response.status,200);
 const frames=(await response.text()).split('\n\n').filter(x=>x.startsWith('data:')).map(x=>JSON.parse(x.slice(5)));
 assert.ok(frames.some(x=>x.type==='stage'&&x.text.includes('長文')));
 const result=frames.find(x=>x.type==='result')?.result;assert.equal(result.summary,'完整摘要');
 assert.ok(result.chars>160000);
 assert.ok(seen.slice(0,-1).join('').includes('FINAL SENTINEL'));
 assert.ok(seen.length>=3);
 const readback=await (await post({mode:'lookup'})).json();assert.equal(readback.summary,result.summary);assert.equal(readback.title,item.title);
 const unchanged=sql.prepare('SELECT summary,stage,created_at,updated_at FROM bookmarks WHERE id=?').get(item.id);
 assert.equal(unchanged.summary,'Original short summary');assert.equal(unchanged.stage,0);assert.equal(unchanged.updated_at,item.updated_at);
 assert.equal((await (await post({mode:'manual'})).json()).summary,result.summary);
 assert.equal(sql.prepare('SELECT total FROM article_reading_budget').get().total,seen.length*10);
 const before=sql.prepare('SELECT body,body_hash,chars FROM article_reading WHERE url=?').get(url);
 const beforeCalls=seen.length;
 assert.equal((await post({mode:'delete'},false)).status,401);
 const deleted=await (await post({mode:'delete'})).json();
 assert.equal(deleted.summary,null);assert.equal(deleted.auto_eligible,false);
 assert.equal((await attachPublicReading(db,[{url}]))[0].reading_summary,null);
 assert.deepEqual(sql.prepare('SELECT body,body_hash,chars FROM article_reading WHERE url=?').get(url),before);
 assert.deepEqual(sql.prepare('SELECT summary,stage,created_at,updated_at FROM bookmarks WHERE id=?').get(item.id),unchanged);
 const ingest=async raw=>{const req=new Request('http://localhost/bookmarks/api/ingest/reading',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer test-secret'},body:JSON.stringify({url,...raw})});return api(req,{...env,INGEST_TOKEN:'test-secret'},new URL(req.url),{waitUntil(){}});};
 assert.equal((await (await ingest({mode:'prepare'})).json()).summary,null);
 assert.equal(seen.length,beforeCalls);
 assert.equal((await (await post({mode:'manual'})).json()).summary,'完整摘要');
 assert.ok(seen.length>beforeCalls);
});
test('reading administration page is access protected',async()=>{
 const req=new Request('https://example.org/bookmarks/admin/reading/?id=00000000-0000-0000-0000-000000000001');
 const denied=await readingAdminPage(req,{}, {authenticate:async()=>false});
 assert.equal(denied.status,401);
 const good=await readingAdminPage(req,{}, {authenticate:async()=>true});
 assert.equal(good.status,200);assert.match(good.headers.get('Cache-Control'),/no-store/);
 const html=await good.text();assert.match(html,/產生精讀摘要/);assert.match(html,/刪除精讀摘要/);assert.match(html,/\/bookmarks\/api\/admin\/reading/);
 const script=html.match(/<script type="module">([\s\S]+)<\/script>/)[1];assert.doesNotThrow(()=>new Function(script));
});

test('admin regeneration uses the same budget and retains current summary on inference failure',async t=>{
 const {db,sql}=database();t.after(()=>sql.close());
 const {item}=await create(db,{url:'https://example.org/short',title:'Report',summary:'Short summary',tags:['AI']});
 let answer='第一份精讀',fail=false;
 const env={DB:db,AUTH_MODE:'local',LOCAL_ADMIN_TOKEN:'bookmarks-local-test-secret-2026',AI:{run:async()=>{if(fail)throw Error('mock failure');return {response:answer,usage:{prompt_tokens:100,completion_tokens:10}};}}};
 const post=async raw=>{const req=new Request('http://localhost/bookmarks/api/admin/reading',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer bookmarks-local-test-secret-2026'},body:JSON.stringify({id:item.id,...raw})});return (await api(req,env,new URL(req.url),{waitUntil(){}})).json();};
 assert.equal((await post({mode:'manual',content:'完整文章正文。'.repeat(60),complete:true})).summary,'第一份精讀');
 answer='第二份精讀';
 assert.equal((await post({mode:'manual',regenerate:true})).summary,'第二份精讀');
 fail=true;
 const failed=await post({mode:'manual',regenerate:true});
 assert.equal(failed.summary,'第二份精讀');assert.ok(failed.error);
 const req=new Request('http://localhost/bookmarks/api/admin/'+item.id,{headers:{Authorization:'Bearer bookmarks-local-test-secret-2026'}});
 const detail=await (await api(req,env,new URL(req.url),{waitUntil(){}})).json();
 assert.equal(detail.reading.summary,'第二份精讀');assert.equal(detail.summary,'Short summary');
 await post({mode:'delete'});
 const deletedDetail=await (await api(req.clone(),env,new URL(req.url),{waitUntil(){}})).json();
 assert.equal(deletedDetail.reading.summary,null);assert.equal(deletedDetail.summary,'Short summary');
});
