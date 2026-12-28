import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import assert from 'node:assert/strict';
const root='http://127.0.0.1:8788';
const password='bookmarks-local-ci-auth-token-2026';
const devVars='.dev.vars';
const testConfig='.wrangler-integration.jsonc';
const shellUrl='http://127.0.0.1:8789/notes-shell/';
const shellServer=createServer((req,res)=>{
  res.writeHead(req.url==='/notes-shell/'?200:404,{
    'Content-Type':'text/html; charset=utf-8'
  });
  res.end('<!doctype html><html lang="zh-Hant"><head><title>測試模板</title></head><body>' +
    '<main><div id="notes-content"></div></main></body></html>');
});
await new Promise(resolve=>shellServer.listen(8789,'127.0.0.1',resolve));
// This suite runs only the Bookmarks Worker. Cross-Worker behavior is exercised separately.
const localConfig=JSON.parse(readFileSync('wrangler.jsonc','utf8'));
delete localConfig.ai; // No live Workers AI calls in offline integration; inference mocked in title-translation.test.js.
delete localConfig.services; // No cross-Worker service binding in isolated CI.
writeFileSync(testConfig,JSON.stringify(localConfig,null,2));
writeFileSync(devVars,'AUTH_MODE=local\nLOCAL_ADMIN_TOKEN='+password+'\nBLOG_SHELL_URL='+shellUrl+'\n');
const windows=process.platform==='win32';
const child=spawn(windows?'npx.cmd':'npx',['wrangler','dev','--config',testConfig,'--local','--ip','127.0.0.1','--port','8788','--infer-origin-from-routes=false','--var','AUTH_MODE:local','--var','LOCAL_ADMIN_TOKEN:'+password,'--var','BLOG_SHELL_URL:'+shellUrl],{stdio:['ignore','pipe','pipe'],detached:!windows,shell:windows});
let output='';
child.stdout.on('data',v=>output+=v.toString());
child.stderr.on('data',v=>output+=v.toString());
async function req(path,method='GET',body,authorized=false,extraHeaders={}){
 const response=await fetch(root+path,{method,headers:{...(body?{'Content-Type':'application/json'}:{}),...(authorized?{Authorization:'Bearer '+password}:{}),...extraHeaders},body:body?JSON.stringify(body):undefined});
 const text=await response.text();
 return {status:response.status,text,body:(()=>{try{return JSON.parse(text)}catch{return null}})()};
}
try{
 let ready=false;
 for(let n=0;n<100;n++){
  try{if((await req('/bookmarks/api/')).status===200){ready=true;break;}}catch{}
  await new Promise(resolve=>setTimeout(resolve,300));
 }
 assert(ready,'Worker did not start: '+output.slice(-2500));
 assert.equal((await req('/bookmarks/api/admin/')).status,401);
 const translatePath='/bookmarks/api/admin/title-translation/preview';
 assert.equal((await req(translatePath,'POST',{title_original:'原始中文標題'},false)).status,401);
 assert.deepEqual((await req(translatePath,'POST',{title_original:'原始中文標題'},true)).body,{title_zh:'原始中文標題',saved:false});
 assert.equal((await req('/bookmarks/api/')).body.total,0);
 const denied=await req('/bookmarks/api/ingest','POST',{url:'https://test.example/test',title:'denied'});
 assert.equal(denied.status,401);
 const created=await req('/bookmarks/api/admin/','POST',{url:'https://example.org/sample?keep=1#fragment',title:'Sample article',summary:'Imported description',tags:['AI','AI']},true);
 assert.equal(created.status,201,created.text+'\nWorker output: '+output.slice(-1200));
 assert.equal(created.body.item.status,0);
 const initialQuick=await req('/bookmarks/api/admin/quick?size=6','GET',undefined,true);
 assert.equal(initialQuick.status,200,initialQuick.text);
 assert.equal(initialQuick.body.size,6);
 assert.equal(initialQuick.body.remaining,1);
 assert.equal(initialQuick.body.pending[0].id,created.body.item.id);
 const largerQuick=await req('/bookmarks/api/admin/quick?size=10','GET',undefined,true);
 assert.equal(largerQuick.body.size,10);
 const invalidSize=await req('/bookmarks/api/admin/quick?size=100','GET',undefined,true);
 assert.equal(invalidSize.body.size,3);
 // Deferred items are private and do not block the oldest pending queue.
 const deferred=await req('/bookmarks/api/admin/','POST',{
  url:'https://example.org/deferred-study',title:'Read this paper later',summary:'Deferred bookmark summary for the workflow test.'
 },true);
 assert.equal(deferred.status,201);
 const deferredId=deferred.body.item.id;
 const deferredResponse=await req('/bookmarks/api/admin/'+deferredId,'PATCH',{status:5},true);
 assert.equal(deferredResponse.status,200,deferredResponse.text);
 assert.equal(deferredResponse.body.status,5);
 assert.equal((await req('/bookmarks/api/'+deferredId)).status,404);
 assert.equal((await req('/bookmarks/api/admin/?filter=deferred','GET',undefined,true)).body.total,1);
 assert.equal((await req('/bookmarks/api/admin/?filter=pending','GET',undefined,true)).body.total,1);
 const deferredQuick=await req('/bookmarks/api/admin/quick?size=3','GET',undefined,true);
 assert.equal(deferredQuick.body.deferredRemaining,1);
 assert.equal(deferredQuick.body.deferred[0].id,deferredId);
 assert.equal(deferredQuick.body.remaining,1);
 const restored=await req('/bookmarks/api/admin/'+deferredId,'PATCH',{status:2},true);
 assert.equal(restored.body.status,2);
 assert.equal((await req('/bookmarks/api/admin/?filter=deferred','GET',undefined,true)).body.total,0);
 assert.equal((await req('/bookmarks/api/admin/'+deferredId,'DELETE',undefined,true)).body.deleted,true);
 // A newer unread bookmark must not preempt older pending items.
 const newer=await req('/bookmarks/api/admin/','POST',{
  url:'https://example.org/newer-pending',title:'Newer undecided bookmark'
 },true);
 assert.equal(newer.status,201);
 const quickOldest=await req('/bookmarks/api/admin/quick?size=6','GET',undefined,true);
 assert.deepEqual(quickOldest.body.pending.slice(0,2).map(x=>x.id),[created.body.item.id,newer.body.item.id]);
 const fullOldest=await req('/bookmarks/api/admin/?filter=pending','GET',undefined,true);
 assert.deepEqual(fullOldest.body.items.slice(0,2).map(x=>x.id),[created.body.item.id,newer.body.item.id]);
 const explicitlyNewest=await req('/bookmarks/api/admin/?filter=pending&sort=new','GET',undefined,true);
 assert.deepEqual(explicitlyNewest.body.items.slice(0,2).map(x=>x.id),[newer.body.item.id,created.body.item.id]);
 assert.equal((await req('/bookmarks/api/admin/'+newer.body.item.id,'DELETE',undefined,true)).body.deleted,true);
 const untagged=await req('/bookmarks/api/admin/','POST',{
  url:'https://example.org/uncategorized',title:'Uncategorized',summary:'A sufficient summary exists for category validation.'
 },true);
 const untaggedId=untagged.body.item.id;
 const deniedPublic=await req('/bookmarks/api/admin/'+untaggedId,'PATCH',{status:3},true);
 assert.equal(deniedPublic.status,400,deniedPublic.text);
 assert.match(deniedPublic.body.error,/分類/);
 assert.equal((await req('/bookmarks/api/admin/'+untaggedId,'PATCH',{status:4},true)).status,400);
 assert.equal((await req('/bookmarks/api/admin/'+untaggedId,'PATCH',{status:2},true)).body.status,2);
 assert.equal((await req('/bookmarks/api/admin/'+untaggedId,'PATCH',{status:3,tags:['Science']},true)).body.status,3);
 assert.equal((await req('/bookmarks/api/admin/'+untaggedId,'PATCH',{tags:[]},true)).status,400);
 assert.equal((await req('/bookmarks/api/admin/'+untaggedId,'PATCH',{status:2,tags:[]},true)).body.status,2);
 const bilingual=await req('/bookmarks/api/admin/tags','POST',{
  name:'Test Custom Category',name_zh:'測試自訂分類',bookmark_id:untaggedId
 },true);
 assert.equal(bilingual.status,201,bilingual.text);
 assert.equal(bilingual.body.tag.name_zh,'測試自訂分類');
 assert.ok(bilingual.body.item.tags.includes('Test Custom Category'));
 assert.equal((await req('/bookmarks/api/admin/tags','POST',{
  name:'Test Custom Category',name_zh:'重複',bookmark_id:untaggedId
 },true)).status,400);
 assert.equal((await req('/bookmarks/api/admin/'+untaggedId,'PATCH',{status:3},true)).body.status,3);
 assert.equal((await req('/bookmarks/api/admin/'+untaggedId,'DELETE',undefined,true)).body.deleted,true);
 const invalid=await req('/bookmarks/api/admin/','POST',{
  url:'https://example.org/blocked-summary',title:'Blocked summary',summary:'請啟用 JS 並關閉任何廣告攔截器',tags:['AI']
 },true);
 // Private is a rejection decision, so it must be possible with an invalid summary.
 for(const stage of [3,4]){
  const blocked=await req('/bookmarks/api/admin/'+invalid.body.item.id,'PATCH',{status:stage},true);
  assert.equal(blocked.status,400,blocked.text);
  assert.match(blocked.body.error,/摘要/);
 }
 const invalidId=invalid.body.item.id;
 const clearedQuick=await req('/bookmarks/api/admin/quick?size=6','GET',undefined,true);
 assert.equal(String(clearedQuick.body.pending.find(x=>x.id===invalidId).summary??'').trim(),'');
 assert.equal(String((await req('/bookmarks/api/admin/'+invalidId,'GET',undefined,true)).body.summary??'').trim(),'');
 const wrongSummary='這是一段有內容但其實不符合原文的摘要文字。';
 assert.equal((await req('/bookmarks/api/admin/'+invalidId,'PATCH',{summary:wrongSummary},true)).status,200);
 const clearPath='/bookmarks/api/admin/summary-repair/clear';
 assert.equal((await req(clearPath,'POST',{id:invalidId,summary:wrongSummary},false)).status,401);
 assert.equal((await req(clearPath,'POST',{id:invalidId,summary:'舊的摘要'},true)).status,409);
 assert.equal((await req(clearPath,'POST',{id:invalidId,summary:wrongSummary},true)).body.saved,true);
 assert.equal(String((await req('/bookmarks/api/admin/'+invalidId,'GET',undefined,true)).body.summary??'').trim(),'');
 assert.equal((await req('/bookmarks/api/admin/'+invalid.body.item.id,'PATCH',{status:2},true)).body.status,2);
 assert.equal((await req('/bookmarks/api/admin/'+invalid.body.item.id,'DELETE',undefined,true)).body.deleted,true);
 const blank=await req('/bookmarks/api/admin/','POST',{url:'https://example.org/no-summary',title:'Missing summary',summary:''},true);
 const blankId=blank.body.item.id;
 const blankPrivate=await req('/bookmarks/api/admin/'+blankId,'PATCH',{status:2},true);
 assert.equal(blankPrivate.status,200,blankPrivate.text);
 assert.equal(blankPrivate.body.status,2);
 const triageAuth=await req('/bookmarks/api/admin/triage');
 assert.equal(triageAuth.status,401);
 const triage=await req('/bookmarks/api/admin/triage','GET',undefined,true);
 assert.equal(triage.status,200,triage.text);
 assert.ok(Array.isArray(triage.body.items));
 assert.ok(!triage.body.items.some(x=>x.id===blankId));
 const repairPath='/bookmarks/api/admin/summary-repair';
 assert.equal((await req(repairPath)).status,401);
 assert.ok((await req(repairPath,'GET',undefined,true)).body.items.some(item=>item.id===blankId));
 const description='這是從原文核對後保存的完整繁體中文摘要。';
 const repaired=await req(repairPath,'POST',{id:blankId,description},true);
 assert.equal(repaired.status,200,repaired.text);
 assert.equal(repaired.body.saved,true);
 assert.deepEqual(repaired.body.last_repair.items,[
  {id:blankId,title:'Missing summary',title_original:null,url:'https://example.org/no-summary',summary:description}
 ]);
 const reloaded=await req(repairPath,'GET',undefined,true);
 assert.deepEqual(reloaded.body.last_repair,repaired.body.last_repair);
 assert.ok(!reloaded.body.items.some(item=>item.id===blankId));
 assert.equal((await req(repairPath,'POST',{id:blankId,description:'另一段不應覆寫既有資料的摘要。'},true)).status,400);
 assert.deepEqual((await req(repairPath,'GET',undefined,true)).body.last_repair,repaired.body.last_repair);
 const revisedSummary='手動補充一段有意義的文章摘要。';
 assert.equal((await req('/bookmarks/api/admin/'+blankId,'PATCH',{summary:revisedSummary,status:2},true)).body.status,2);
 const revisedRepair=(await req(repairPath,'GET',undefined,true)).body.last_repair;
 assert.equal(revisedRepair.repaired_at,repaired.body.last_repair.repaired_at);
 assert.equal(revisedRepair.items[0].summary,revisedSummary);
 assert.equal((await req('/bookmarks/api/admin/'+blankId,'DELETE',undefined,true)).body.deleted,true);
 assert.equal((await req(repairPath,'GET',undefined,true)).body.last_repair,null);
 const tagUpdate=await req('/bookmarks/api/admin/tags/ai','PATCH',{name:'AI Research',name_zh:'人工智慧'},true);
 assert.equal(tagUpdate.status,200,tagUpdate.text);
 assert.equal(tagUpdate.body.id,'ai');
 const tags=await req('/bookmarks/api/admin/tags','GET',undefined,true);
 assert.equal(tags.body.find(t=>t.id==='ai').name_zh,'人工智慧');
 assert.equal(tags.body.find(t=>t.id==='ai').count,1,'private category count includes pending bookmark');
 assert.equal((await req('/bookmarks/api/tags')).body.find(t=>t.id==='ai'),undefined,'private tag never appears in public counts');
 const id=created.body.item.id;
 assert.equal((await req('/bookmarks/api/')).body.total,0);
 const again=await req('/bookmarks/api/admin/','POST',{url:'https://example.org/sample?keep=1',title:'duplicate'},true);
 assert.equal(again.body.alreadyExists,true);
 const read=await req('/bookmarks/api/admin/'+id,'PATCH',{status:1},true);
 assert.equal(read.body.status,1);
 assert.equal((await req('/bookmarks/api/admin/?filter=pending','GET',undefined,true)).body.total,1);
 assert.equal((await req('/bookmarks/api/admin/?filter=unread','GET',undefined,true)).body.total,0);
 assert.equal((await req('/bookmarks/api/admin/?filter=readPending','GET',undefined,true)).body.total,1);
 assert.equal((await req('/bookmarks/api/')).body.total,0);
 const madePrivate=await req('/bookmarks/api/admin/'+id,'PATCH',{status:2},true);
 assert.equal(madePrivate.body.status,2);
 const recentlyProcessed=await req('/bookmarks/api/admin/quick?size=6','GET',undefined,true);
 assert.equal(recentlyProcessed.body.remaining,0);
 assert.equal(recentlyProcessed.body.recent.at(-1).id,id);
 assert.equal((await req('/bookmarks/api/admin/?filter=pending','GET',undefined,true)).body.total,0);
 assert.equal((await req('/bookmarks/api/admin/?filter=private','GET',undefined,true)).body.total,1);
 assert.equal((await req('/bookmarks/api/')).body.total,0);
 assert.equal((await req('/bookmarks/feed.xml')).text.includes('Sample article'),false);
 const sourceUrl='https://example.org/sample?keep=1#fragment';
 const alternateUrl='https://archive.is/submit/?url='+encodeURIComponent(sourceUrl);
 const published=await req('/bookmarks/api/admin/'+id,'PATCH',{status:3,redirect_url:alternateUrl},true);
 assert.equal(published.body.status,3);
 // Public/recommended summaries cannot be cleared by either API.
 const publicSummary=published.body.summary;
 for(const level of [3,4]){
  assert.equal((await req('/bookmarks/api/admin/'+id,'PATCH',{status:level},true)).body.status,level);
  for(const summary of ['',null,'   ']){
   assert.equal((await req('/bookmarks/api/admin/'+id,'PATCH',{summary},true)).status,400);
  }
  assert.equal((await req(clearPath,'POST',{id,summary:publicSummary},true)).status,409);
  assert.equal((await req('/bookmarks/api/admin/'+id,'PATCH',{status:2,quick:true},true)).status,400);
  assert.equal((await req('/bookmarks/api/admin/'+id,'PATCH',{status:5,quick:true},true)).status,400);
  assert.equal((await req('/bookmarks/api/admin/'+id,'PATCH',{status:2,summary:''},true)).status,400);
  const unchanged=await req('/bookmarks/api/admin/'+id,'GET',undefined,true);
  assert.equal(unchanged.body.summary,publicSummary);
  assert.equal(unchanged.body.status,level);
  assert.equal(unchanged.body.slug,published.body.slug);
 }
 const editedPublic=await req('/bookmarks/api/admin/'+id,'PATCH',{summary:'A corrected public summary.'},true);
 assert.equal(editedPublic.body.summary,'A corrected public summary.');
 assert.equal(editedPublic.body.status,4);
 const unpublished=await req('/bookmarks/api/admin/'+id,'PATCH',{status:2},true);
 assert.equal(unpublished.body.status,2);
 assert.equal(unpublished.body.summary,'A corrected public summary.');
 assert.equal((await req('/bookmarks/api/'+id)).status,404);
 assert.equal((await req(clearPath,'POST',{id,summary:unpublished.body.summary},true)).body.saved,true);
 assert.equal(String((await req('/bookmarks/api/admin/'+id,'GET',undefined,true)).body.summary??'').trim(),'');
 assert.equal((await req('/bookmarks/api/admin/'+id,'PATCH',{status:3},true)).status,400);
 const restoredSummary=await req('/bookmarks/api/admin/'+id,'PATCH',{summary:publicSummary},true);
 assert.equal(restoredSummary.body.status,2);
 const republished=await req('/bookmarks/api/admin/'+id,'PATCH',{status:3},true);
 assert.equal(republished.body.status,3);
 assert.equal(republished.body.slug,published.body.slug);
 assert.equal((await req('/bookmarks/api/tags')).body.find(t=>t.id==='ai').count,1,'publication updates public count');
 assert.equal((await req('/bookmarks/api/')).body.total,1);
 assert.match((await req('/bookmarks/feed.xml')).text,/Sample article/);
 const sitemapPublished=await req('/bookmarks/sitemap.xml');
 assert.equal(sitemapPublished.status,200);
 assert.match(sitemapPublished.text,/<loc>https:\/\/christorng\.idv\.tw\/bookmarks\/sample-article\/<\/loc>/);
 assert.match(sitemapPublished.text,/<lastmod>\d{4}-\d{2}-\d{2}<\/lastmod>/);
 assert.match((await req('/bookmarks/feed.xml?tag=ai')).text,/人工智慧 · 書籤 RSS/);
 const publicApi=(await req('/bookmarks/api/')).body;
 assert.equal(publicApi.items.length,1);
 assert.equal(publicApi.items[0].slug,'sample-article');
 assert.match((await req('/bookmarks/feed.xml')).text,/\/bookmarks\/sample-article\//);
 assert.match(publicApi.items[0].created_at,/^\d{4}-\d{2}-\d{2}$/);
 assert.equal(publicApi.items[0].read_at,null);
 assert.match(publicApi.items[0].status_at,/^\d{4}-\d{2}-\d{2}$/);
 assert.equal((await req('/bookmarks/api/?q=Sample')).body.total,1);
 assert.equal((await req('/bookmarks/api/?q=not-found-987654')).body.total,0);
 assert.equal((await req('/bookmarks/api/?from=2099-01-01')).body.total,0);
 assert.equal((await req('/bookmarks/api/?to=1999-01-01')).body.total,0);
 assert.equal((await req('/bookmarks/api/?from=1999-01-01&to=2099-12-31')).body.total,1);
 assert.equal((await req('/bookmarks/filters.js')).status,404);
 const htmlPage=await req('/bookmarks/');
 assert.equal(htmlPage.status,200,htmlPage.text.slice(0,1200)+'\n'+output.slice(-1200));
 assert.match(htmlPage.text,/Sample article/,'SSR content appears without browser JS');
 assert.match(htmlPage.text,/Imported description/,'SSR includes full summary');
 assert.match(htmlPage.text,/\/bookmarks\/sample-article\//,'SSR includes a crawlable local permalink');
 for(const path of ['/bookmarks/','/bookmarks/api/embed/'+id,'/bookmarks/feed.xml']){
  const {text}=await req(path);
  assert.ok(text.includes(`href="${sourceUrl}"`),path+' links to the original source');
  assert.ok(text.includes(`替代網址 <a href="${alternateUrl}"`),path+' exposes the alternate source');
 }
 const filteredPage=await req('/bookmarks/?tag=ai');
 assert.equal(filteredPage.status,200,filteredPage.text.slice(0,1200));
 const publicDetail=await req('/bookmarks/api/'+id);
 assert.equal(publicDetail.status,200);
 assert.equal(publicDetail.body.id,id);
 assert.equal(publicDetail.body.redirect_url,alternateUrl);
 const titled=await req('/bookmarks/api/admin/'+id,'PATCH',{redirect_title:'Verified alternative title',
   references:[{url:'https://example.net/original',title:'原作者的心得'},{url:'https://news.ycombinator.com/item?id=123',title:'Actual discussion'}]},true);
 assert.equal(titled.status,200,titled.text);
 assert.equal(titled.body.redirect_title,'Verified alternative title');
 assert.equal(titled.body.references[1].kind,'hacker-news');
 assert.equal((await req('/bookmarks/api/'+id)).body.redirect_title,'Verified alternative title');
 for(const path of ['/bookmarks/','/bookmarks/api/embed/'+id,'/bookmarks/feed.xml']){
  const {text}=await req(path);
  assert.match(text,/Verified alternative title/);
  assert.match(text,/Hacker News 留言：Actual discussion/);
  assert.ok(text.indexOf('原作者的心得')<text.indexOf('Imported description'),path+' places references before summary');
 }

 assert.match(publicDetail.body.status_at,/^\d{4}-\d{2}-\d{2}$/);
 const starred=await req('/bookmarks/api/admin/'+id,'PATCH',{status:4},true);
 assert.equal(starred.body.status,4);
 assert.equal((await req('/bookmarks/api/tags')).body.find(t=>t.id==='ai').count,1,'recommendation keeps count');
 const rotated=await req('/bookmarks/api/admin/ingest-token','POST',{},true);
 assert.equal(rotated.status,200,rotated.text);
 assert.match(rotated.body.token,/^[a-f0-9]{64}$/);
 const check=await req('/bookmarks/api/ingest/status','POST',{urls:['https://example.org/sample?keep=1']},false,{Authorization:'Bearer '+rotated.body.token});
 assert.equal(check.status,200,check.text);
 assert.equal(check.body[0].status,4);

 // Reading metrics use the same ingest authorization, and private bodies must
 // not be exposed in public list/detail endpoints.
 const readingPath='/bookmarks/api/ingest/reading';
 const readingUrl='https://example.org/sample?keep=1';
 const readingAuth={Authorization:'Bearer '+rotated.body.token};
 // Browser capture is intentionally unable to unpublish a public bookmark.
 for(const status of [0,1,3]){
  const attempt=await req('/bookmarks/api/ingest/page','POST',{mode:'status',url:readingUrl,status},false,readingAuth);
  assert.equal(attempt.status,200,attempt.text);
  assert.equal(attempt.body.item.status,4);
 }

 assert.equal((await req(readingPath,'POST',{mode:'lookup',url:readingUrl})).status,401);
 const tracked=await req(readingPath,'POST',{mode:'lookup',url:readingUrl},false,readingAuth);
 assert.equal(tracked.status,200,tracked.text);
 assert.equal(tracked.body.tracked,true);
 assert.equal((await req(readingPath,'POST',{mode:'lookup',url:'https://unrelated.example/unknown'},false,readingAuth)).body.tracked,false);
 const original='This paragraph explains an actual example of writing and reading. '.repeat(4);
 const captured=await req(readingPath,'POST',{mode:'capture',url:readingUrl,content:original,complete:true,stream:true},false,readingAuth);
 assert.equal(captured.status,200,captured.text);
 const frames=captured.text.split('\n\n').filter(x=>x.startsWith('data: ')).map(x=>JSON.parse(x.slice(6)));
 assert.equal(frames[0].type,'start');
 const readingResult=frames.find(x=>x.type==='result')?.result;
 assert.equal(readingResult?.tracked,true,captured.text);
 assert.ok(readingResult.minutes>0);
 assert.equal(readingResult.summary,null);
 assert.equal(readingResult.body,undefined);
 const adminReading=(await req('/bookmarks/api/admin/'+id,'GET',undefined,true)).body.reading;
 assert.equal(adminReading.minutes,readingResult.minutes);
 assert.equal((await req('/bookmarks/api/'+id)).body.reading,undefined);

 const unstarred=await req('/bookmarks/api/admin/'+id,'PATCH',{status:3},true);
 assert.equal(unstarred.body.status,3);
 const privateAgain=await req('/bookmarks/api/admin/'+id,'PATCH',{status:2},true);
 assert.equal(privateAgain.body.status,2);
 assert.equal((await req('/bookmarks/api/tags')).body.find(t=>t.id==='ai'),undefined,'unpublish removes public count');
 assert.equal((await req('/bookmarks/api/')).body.total,0);
 assert.equal((await req('/bookmarks/api/'+id)).status,404);
 const hidden=await req('/bookmarks/api/admin/'+id,'PATCH',{status:0},true);
 assert.equal(hidden.body.status,0);
 assert.equal((await req('/bookmarks/api/')).body.total,0);
 assert.equal((await req('/bookmarks/feed.xml')).text.includes('Sample article'),false);
 assert.doesNotMatch((await req('/bookmarks/sitemap.xml')).text,/sample-article/);
 const deleted=await req('/bookmarks/api/admin/'+id,'DELETE',undefined,true);
 assert.equal(deleted.body.deleted,true);
 assert.equal((await req('/bookmarks/api/admin/tags','GET',undefined,true)).body.find(t=>t.id==='ai'),undefined,'cascade deletion updates all count');
 // Dynamic reader policy, even when an old client sends Nitter.
 const originalX='https://twitter.com/example_test/status/9999999999999999999?s=20';
 const oldX='https://nitter.tiekoetter.com/example_test/status/9999999999999999999';
 const currentX='https://lightbrd.com/example_test/status/9999999999999999999';
 const x=await req('/bookmarks/api/admin/','POST',{url:originalX,redirect_url:oldX,title:'動態轉址測試',title_original:'Fixture redirect',summary:'A test-only summary with no network lookup.',tags:['AI']},true);
 assert.equal(x.status,201,x.text);
 assert.equal(x.body.item.url,originalX);
 assert.equal(x.body.item.stored_redirect_url,null);
 assert.equal(x.body.item.preferred_url,currentX);
 assert.equal(x.body.item.redirect_is_automatic,true);
 const xid=x.body.item.id;
 assert.equal((await req('/bookmarks/api/'+xid)).status,404);
 const quickX=await req('/bookmarks/api/admin/quick?size=10','GET',undefined,true);
 assert.equal(quickX.body.pending.find(b=>b.id===xid).preferred_url,currentX);
 const xp=await req('/bookmarks/api/admin/'+xid,'PATCH',{status:3},true);
 assert.equal(xp.status,200,xp.text);
 const publishedX=await req('/bookmarks/api/'+xid);
 assert.equal(publishedX.body.preferred_url,currentX);
 assert.equal(publishedX.body.url,originalX);
 assert.equal(publishedX.body.stored_redirect_url,undefined);
 assert.ok((await req('/bookmarks/feed.xml')).text.includes(currentX));
 assert.ok((await req('/bookmarks/')).text.includes(currentX));
 assert.ok((await req('/bookmarks/api/embed/'+xid)).text.includes(currentX));
 const alias=await req('/bookmarks/api/ingest/status','POST',{urls:[currentX]},false,readingAuth);
 assert.equal(alias.body[0].status,3);
 await req('/bookmarks/api/admin/'+xid,'DELETE',undefined,true);
 console.log('Integration tests passed: auth, private queue, status transitions, URL de-duplication, RSS and ingest token.');
}finally{
 await new Promise(resolve=>shellServer.close(resolve));
 if(windows)child.kill();
 else {try{process.kill(-child.pid,'SIGTERM')}catch{child.kill()}}
 try{unlinkSync(devVars)}catch{}
 try{unlinkSync(testConfig)}catch{}
}
