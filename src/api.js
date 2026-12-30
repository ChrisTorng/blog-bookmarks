import { isManagedRedirect } from './redirect.js';
import { bookmarkWindow } from './bookmark-window.js';
import {isAdmin,safeOrigin,sameToken} from './auth.js';
import {suggestBookmarkTags,mergeBookmarkTags,CLASSIFIER_VERSION} from './classify.js';
import {bulkStatus,updateTags} from './ingest.js';
import {review,invalidSummary} from './metadata.js';
import {safeArticleUrl} from './auto-summary.js';
import {lookupReference,previewReferenceSummary} from './references.js';
import {needsSummaryRepair,repairCandidates,readSubmittedContent,commitArticleSummary,summarizeSubmittedArticle,validSummaryBodySize} from './summary-repair.js';
import {autoReviewNewSummary} from './auto-summary.js';
import {autoCompleteImage,backfillMissingImages} from './auto-image.js';
import {triageList,scoreTriage,inspectTriage,countText} from './triage.js';
import {previewInsights} from './preview.js';
import {readingRequest,readingStreamResponse,attachReading,cachedBrowserBody} from './reading.js';
import {validIngestToken,rotateIngestToken} from './token.js';
import {list,get,byUrl,create,patch,remove,tagsList,renameTag,reviewWindow,createAndAttachTag,normalizeImageUrl,publicTagsList,deferredClassifierPrefix,applyDeferredClassification} from './data.js';
import {bookmarkArticleHtml,bookmarkPermalink} from './public-content.js';
import {relatedNoteHtml} from './note-references.js';
import {needsLocalizedTitle,translateBookmarkTitle,localizeMissingTitle} from './title-translation.js';
import {cacheRedirectTitle} from './redirect-title.js';
const json=(value,status=200)=>new Response(JSON.stringify(value),{status,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'}});
// A public bookmark may also appear in Notes/RSS; invalidate both Workers.
async function invalidateAfterWrite(env,ctx) {
 if(env.AUTH_MODE==='local')return;
 try {
  if(!ctx?.exports?.PublicCache?.purgePublic || !env.NOTE_REFERENCES?.invalidatePublic)
   throw new Error('Public cache invalidation entrypoint missing');
  await ctx.exports.PublicCache.purgePublic();
  await env.NOTE_REFERENCES.invalidatePublic();
 } catch(error) {
  console.error('Bookmark saved but public cache purge failed',String(error));
  const failure=new Error('書籤已儲存，但公開快取尚未全部更新；請稍後重新整理或再次儲存。');
  failure.httpStatus=503;failure.code='PUBLIC_CACHE_PURGE_FAILED';
  failure.publicMessage=failure.message;failure.saved=true;
  throw failure;
 }
}
function refreshRedirectTitle(env,ctx,item) {
 if(!ctx?.waitUntil || !item?.redirect_url || item.redirect_title || isManagedRedirect(item.url,item.redirect_url))return;
 ctx.waitUntil(cacheRedirectTitle(env.DB,item).then(async saved=>{
   if(saved && (await get(env.DB,item.id,false,false))?.redirect_url===item.redirect_url)
     await invalidateAfterWrite(env,ctx);
 }).catch(error=>console.warn('Bookmark alternative title lookup failed',String(error))));
}
export function opts(url,privateList=false){
 const filter=url.searchParams.get('filter')||(privateList?'pending':'published');
 const defaultSort=privateList&&['pending','unread','readPending','deferred'].includes(filter)?'old':'new';
 return {privateList,filter,tag:url.searchParams.get('tag')||'',page:url.searchParams.get('page')||1,sort:url.searchParams.get('sort')||defaultSort,q:url.searchParams.get('q')||'',from:url.searchParams.get('from')||'',to:url.searchParams.get('to')||'',recommended:!privateList&&url.searchParams.get('recommended')==='1'};
}
async function input(req){
 if(!req.headers.get('Content-Type')?.startsWith('application/json'))throw Error('需要 JSON 格式');
 const length=Number(req.headers.get('Content-Length')||0);if(length>100000)throw Error('資料過大');
 const str=await req.text();if(str.length>100000)throw Error('資料過大');
 return JSON.parse(str);
}
// Preserve the original suggestions, independently of later edits.
async function recordClassifierFeedback(db,item,inferred,manual,basis) {
 if(!item?.id)return;
 const at=new Date().toISOString();
 const snapshot={version:CLASSIFIER_VERSION,inferred,manual,basis,initial_tags:item.tags??null,title:item.title_original||item.title,summary:item.summary||'',assessed_at:at};
 try {
  await db.prepare('INSERT OR IGNORE INTO bookmark_settings(key,value,updated_at) VALUES(?,?,?)')
   .bind('classifier-history:'+CLASSIFIER_VERSION+':'+item.id,JSON.stringify(snapshot),at).run();
 }catch(error){console.warn('Classifier feedback snapshot failed',String(error));}
}
// Astronomy news is always Space; preserve other AI and manual tags.
function sourceTags(url){
 try{const u=new URL(url);return u.hostname==='tam.gov.taipei'&&/^\/News_Content\.aspx$/i.test(u.pathname)?['Space']:[];}catch{return [];}
}
// The BetaCats star is a write acknowledgement, not a synchronous AI call.
async function runDeferredClassification(env,id){
 if(!env.AI)return;
 const key=deferredClassifierPrefix+id,now=Date.now();
 const row=await env.DB.prepare('SELECT value,updated_at FROM bookmark_settings WHERE key=?').bind(key).first();
 if(!row)return;
 let job;try{job=JSON.parse(row.value)}catch{return;}
 if(!Array.isArray(job.initialTags)||job.attempts>=3){await env.DB.prepare('DELETE FROM bookmark_settings WHERE key=? AND value=?').bind(key,row.value).run();return;}
 if(Number(job.leaseUntil)>now)return;
 const lease=JSON.stringify({...job,attempts:(Number(job.attempts)||0)+1,leaseUntil:now+120000});
 const claim=await env.DB.prepare('UPDATE bookmark_settings SET value=?,updated_at=? WHERE key=? AND value=?').bind(lease,new Date(now).toISOString(),key,row.value).run();
 if(!claim.meta.changes)return;
 const clear=()=>env.DB.prepare('DELETE FROM bookmark_settings WHERE key=? AND value=?').bind(key,lease).run();
 try{
  const item=await get(env.DB,id,true);
  const same=(a,b)=>JSON.stringify(a.map(x=>String(x).toLowerCase()).sort())===JSON.stringify(b.map(x=>String(x).toLowerCase()).sort());
  if(!item||![0,1].includes(item.status)||!same(item.tags,job.initialTags)){await clear();return;}
  const inferred=await suggestBookmarkTags(env,item);
  const changed=await applyDeferredClassification(env.DB,id,job.initialTags,inferred);
  if(changed||inferred.length===0){
   const final=await get(env.DB,id,true);
   if(final&&[0,1].includes(final.status))await recordClassifierFeedback(env.DB,final,inferred,job.initialTags.filter(t=>String(t).toLowerCase()!=='default'),'summary');
  }
  await clear();
 }catch(error){
  console.warn('Deferred bookmark classification failed',String(error).slice(0,180));
  if(job.attempts+1>=3)await clear();
  // Keep the durable job claimed until the next limited scheduled retry.
 }
}
export async function retryDeferredClassifications(env){
 if(!env.AI)return;
 const prefix=deferredClassifierPrefix,cutoff=new Date(Date.now()-120000).toISOString();
 const rows=await env.DB.prepare('SELECT key FROM bookmark_settings WHERE key>=? AND key<? AND updated_at<=? ORDER BY updated_at LIMIT 3').bind(prefix,prefix+'~',cutoff).all();
 for(const row of rows.results||[])await runDeferredClassification(env,row.key.slice(prefix.length));
}
function queueNewEnrichment(env,ctx,saved){
 if(saved.alreadyExists)return;
 refreshRedirectTitle(env,ctx,saved.item);
 if(env.AI&&ctx?.waitUntil&&needsLocalizedTitle(saved.item))ctx.waitUntil(localizeMissingTitle(env.DB,env.AI,saved.item).then(async title=>{if(title&&(await get(env.DB,saved.item.id,true))?.status>=3)await invalidateAfterWrite(env,ctx);}).catch(e=>console.warn('Bookmark title translation failed',String(e))));
 if(!saved.item.image_url&&ctx?.waitUntil)ctx.waitUntil(autoCompleteImage(env,saved.item).catch(e=>console.warn('New bookmark image enrichment failed',String(e))));
 if(ctx?.waitUntil&&(env.AI||needsSummaryRepair(saved.item.summary)))ctx.waitUntil(autoReviewNewSummary(env,saved.item).catch(e=>console.warn('New bookmark summary review failed',String(e))));
}
async function createCategorized(env,raw,ctx) {
  // Check duplicates before spending inference or altering an existing manual decision.
  const exists=await byUrl(env.DB,raw.url);
  if(exists)return {item:exists,alreadyExists:true};
  if(raw.defer_classification===true&&raw.source==='tampermonkey'&&ctx?.waitUntil){
    const tags=mergeBookmarkTags(raw.tags,sourceTags(raw.url));
    const saved=await create(env.DB,{...raw,tags:tags.length?tags:['default']},{deferredClassification:!!env.AI});
    if(!saved.alreadyExists&&env.AI)ctx.waitUntil(runDeferredClassification(env,saved.item.id).catch(e=>console.warn('Deferred classification queue',String(e).slice(0,180))));
    queueNewEnrichment(env,ctx,saved);
    return saved;
  }
  let inferred=[];
  try {
    inferred=await suggestBookmarkTags(env,raw);
  }catch(error){
    console.warn('Bookmark auto-categorization failed',String(error));
  }
  // Preserve manual tags. The placeholder allows the user to revisit AI failures.
  const tags=mergeBookmarkTags(mergeBookmarkTags(raw.tags,sourceTags(raw.url)),inferred);
  const saved=await create(env.DB,{...raw,tags:tags.length?tags:['default']});
  if(!saved.alreadyExists)await recordClassifierFeedback(env.DB,saved.item,inferred,Array.isArray(raw.tags)?raw.tags:[],'summary');
  queueNewEnrichment(env,ctx,saved);
  return saved;
}
// Explicit browser capture only. A lookup does not create records or call AI.
async function pageIngest(env,raw,ctx) {
 const mode=raw.mode, url=String(raw.url||'');
 if(!safeArticleUrl(url)&&!safeArticleUrl(url.replace(/^http:/,'https:')))throw Error('文章網址無效');
 let existing=await byUrl(env.DB,url);
 const ready=item=>!!item&&!needsSummaryRepair(item.summary)&&(item.tags||[]).some(t=>String(t).toLowerCase()!=='default');
 if(mode==='lookup')return {item:existing||null,ready:ready(existing)};
 // Metadata-only recovery is deliberately independent of AI, body length,
 // and background enrichment. Never overwrite or publish an existing item.
 if(mode==='save'||mode==='capture'&&!existing){
  if(existing){
   if(existing.status===0&&!ready(existing))existing=await patch(env.DB,existing.id,{status:1},()=>env.NOTE_REFERENCES?.hasReference(existing.id));
   return {item:existing,alreadyExists:true,ready:ready(existing)};
  }
  const original=String(raw.title_original||raw.title||'').trim().slice(0,500)||new URL(url).hostname;
  let image_url=null;
  try{image_url=normalizeImageUrl(raw.image_url);}catch{}
  const saved=await create(env.DB,{url,title:original,title_original:original,summary:null,source:'browser-page',image_url,tags:[]},{pending:true});
  if(mode==='save')return {...saved,ready:ready(saved.item)};
  existing=saved.item;
 }
 if(mode==='status'){
  if(!existing)throw Error('書籤 ID 不存在');
  const status=raw.status;
  if(![0,1,3,4].includes(status))throw Error('狀態無效');
  // The quick panel cannot unpublish, demote a recommendation, or undo an explicit private decision.
  if(existing.status>=3&&status<existing.status || existing.status===2&&status<3)
   return {item:existing};
  const item=await patch(env.DB,existing.id,{status},()=>env.NOTE_REFERENCES?.hasReference(existing.id),env.AI);
  if(item.status>=3)await invalidateAfterWrite(env,ctx);
  return {item};
 }
 if(mode==='refresh'){
  if(!existing)throw Error('書籤 ID 不存在');
  const content=typeof raw.content==='string'?raw.content.trim():'';
  if(!validSummaryBodySize(content)||raw.complete!==true||content.length<120||needsSummaryRepair(content.slice(0,300)))throw Error('未取得可信的完整文章正文');
  const cached=await cachedBrowserBody(env.DB,existing.normalized_url||existing.url);
  if(cached&&cached.length>content.length*1.5)throw Error('此次正文比已儲存的全文短，請確認文章完整載入後再試。');
  if(!env.AI)throw Error('Workers AI 尚未設定');
  await readingRequest(env,{mode:'store',url:existing.url,content,complete:true},ctx);
  const summary=await summarizeSubmittedArticle(env,existing,content,85000);
  if(!summary||summary.length>5000||needsSummaryRepair(summary))throw Error('來源摘要未通過品質檢查');
  // A direct, owner-triggered refresh replaces only the summary and only
  // if that summary has not changed while inference was running.
  const result=await env.DB.prepare('UPDATE bookmarks SET summary=?,updated_at=? WHERE id=? AND summary IS ?')
   .bind(summary,new Date().toISOString(),existing.id,existing.summary??null).run();
  if(!result.meta?.changes)throw Error('摘要已被其他操作更新，請重新整理');
  const item=await get(env.DB,existing.id,true);
  if(item?.status>=3)await invalidateAfterWrite(env,ctx);
  return {item,ready:ready(item)};
 }
 if(mode!=='capture')throw Error('書籤操作格式無效');
 if(existing.status===0&&!ready(existing)&&raw.repair)existing=await patch(env.DB,existing.id,{status:1},()=>env.NOTE_REFERENCES?.hasReference(existing.id));
 if(existing&&(!raw.repair||[3,4].includes(existing.status)||ready(existing)))return {item:existing,alreadyExists:true,ready:ready(existing)};
 const content=typeof raw.content==='string'?raw.content.trim():'';
 if(!validSummaryBodySize(content))throw Error('正文超過 50 萬字元或 1.2 MB，書籤仍保留供手動處理');
 if(raw.complete!==true||content.length<120||needsSummaryRepair(content.slice(0,300)))
  throw Error('未取得可信的完整文章正文，請完成驗證後重試');
 const original=String(raw.title_original||raw.title||'').trim().slice(0,500);
 if(!original)throw Error('缺少文章標題');
 let image_url=null;
 try{image_url=normalizeImageUrl(raw.image_url);}catch{}
 const candidate={url,title:original,title_original:original,source:'browser-page',image_url};
 // Cache the entire verified article before inference, so an AI failure still
 // leaves both the draft bookmark and the source available for manual repair.
 await readingRequest(env,{mode:'store',url:existing.url,content,complete:true},ctx);
 const translate=()=>translateBookmarkTitle(env.AI,original,existing?.summary);
 if(!env.AI)throw Error('Workers AI 尚未設定');
 const [summary,title_zh]=await Promise.all([
  existing&&!needsSummaryRepair(existing.summary)?existing.summary:summarizeSubmittedArticle(env,candidate,content,85000),
  existing?.title_zh||translate()
 ]);
 const manual=(existing?.tags||[]).filter(t=>String(t).toLowerCase()!=='default');
 const inferred=manual.length?[]:await suggestBookmarkTags(env,{...candidate,title_zh,summary});
 const tags=mergeBookmarkTags(sourceTags(url),manual.length?manual:inferred);
 // Repair first, publish separately. Don't change a previously curated category/title/image.
 const latest=await get(env.DB,existing.id,true);
 if(!latest)throw Error('書籤已不存在');
 if([3,4].includes(latest.status)||ready(latest))return {item:latest,ready:ready(latest)};
 const changes={};
 if(needsSummaryRepair(latest.summary))changes.summary=summary;
 if(!latest.title_zh){changes.title_zh=title_zh;changes.title=title_zh;}
 if(!(latest.tags||[]).some(t=>String(t).toLowerCase()!=='default'))changes.tags=tags.length?tags:['default'];
 if(!latest.image_url&&image_url){
  await env.DB.prepare("UPDATE bookmarks SET image_url=? WHERE id=? AND (image_url IS NULL OR image_url='') AND image_suppressed=0").bind(image_url,latest.id).run();
 }
 const item=await patch(env.DB,latest.id,changes,()=>env.NOTE_REFERENCES?.hasReference(latest.id),env.AI);
 if(changes.tags&&inferred.length)await recordClassifierFeedback(env.DB,item,inferred,sourceTags(url),'summary-from-fulltext');
 if(!item.image_url){
  try{const result=await autoCompleteImage(env,item);if(result.saved)item.image_url=result.image_url;}catch(e){console.warn('Browser bookmark image:',String(e));}
 }
 return {item,ready:ready(item)};
}
export async function api(req,env,url,ctx){
 const p=url.pathname;
 const privateApi=p==='/bookmarks/api/admin'||p.startsWith('/bookmarks/api/admin/');
 if(privateApi && !await isAdmin(req,env))return json({error:'未經管理員驗證'},401);
 if(!p.startsWith('/bookmarks/api/ingest') && !safeOrigin(req)&&!['GET','HEAD'].includes(req.method))return json({error:'Origin 不符'},403);
 try{
  if(p==='/bookmarks/api/admin'||p==='/bookmarks/api/admin/'){
   if(req.method==='GET'){const result=await list(env.DB,opts(url,true));return json({...result,items:await attachReading(env.DB,result.items)});}
   if(req.method==='POST')return json(await createCategorized(env,await input(req),ctx),201);
  }
  // Owner-only reading controls reuse the same processing and budget as TM.
  if(p==='/bookmarks/api/admin/reading'&&req.method==='POST'){
   if(!req.headers.get('Content-Type')?.startsWith('application/json'))throw Error('需要 JSON 格式');
   if(Number(req.headers.get('Content-Length')||0)>2000000)throw Error('資料過大');
   const text=await req.text();if(text.length>1600000)throw Error('資料過大');
   const raw=JSON.parse(text);
   if(!/^[a-f0-9-]{36}$/i.test(String(raw.id||''))||!['lookup','manual','delete'].includes(raw.mode))throw Error('精讀摘要操作無效');
   const item=await env.DB.prepare('SELECT url,title FROM bookmarks WHERE id=?').bind(raw.id).first();
   if(!item)return json({error:'找不到書籤'},404);
   const input={mode:raw.mode,url:item.url,regenerate:raw.mode==='manual'&&raw.regenerate===true,...(typeof raw.content==='string'?{content:raw.content,complete:raw.complete===true}:{})};
   if(raw.mode==='manual'&&raw.stream===true)return readingStreamResponse(env,input,ctx);
   return json({...await readingRequest(env,input,ctx),title:item.title});
  }
  if(p==='/bookmarks/api/admin/triage'&&req.method==='GET')
    return json(await triageList(env.DB,url.searchParams.get('deferred')==='1'));
  if(p==='/bookmarks/api/admin/triage/score'&&req.method==='POST'){
    const body=await input(req);
    return json(await scoreTriage(env,body.ids));
  }
  if(p==='/bookmarks/api/admin/triage/inspect'&&req.method==='POST'){
    const body=await input(req);
    const report=await inspectTriage(env,String(body.id||''));
    if(!report.available)return json(report);
    try{
      const scored=await scoreTriage(env,[String(body.id)],{fullText:report});
      const {text,...metrics}=report;
      return json({...metrics,analysis:scored.updated[0]?.analysis});
    }catch(error){
      const {text,...metrics}=report;
      return json({...metrics,score_error:String(error?.message||error)});
    }
  }
  if(p==='/bookmarks/api/admin/triage/paste'&&req.method==='POST'){
    const body=await readSubmittedContent(req);
    const text=body.content.trim();
    if(text.length<300)throw Error('請提供至少 300 字元的文章正文');
    const report={source:'pasted-text',...countText(text),text:text.slice(0,50000)};
    const scored=await scoreTriage(env,[body.id],{fullText:report});
    const {text:unused,...metrics}=report;
    return json({available:true,...metrics,analysis:scored.updated[0]?.analysis});
  }
  if(p==='/bookmarks/api/admin/image/backfill'&&req.method==='POST'){
    const body=await input(req);
    const updated=await backfillMissingImages(env,Math.min(10,Math.max(1,Number(body.limit)||5)));
    if(updated?.saved>0)await invalidateAfterWrite(env,ctx);
    return json(updated);
  }
  if(p==='/bookmarks/api/admin/quick'&&req.method==='GET'){
    const result=await reviewWindow(env.DB,url.searchParams.get('size'));
    const groups=['recent','pending','deferred'];const all=await attachReading(env.DB,groups.flatMap(k=>result[k]||[]));
    const byId=new Map(all.map(x=>[x.id,x]));
    for(const k of groups)result[k]=(result[k]||[]).map(x=>byId.get(x.id));
    return json(result);
  }
  if(p==='/bookmarks/api/admin/summary-repair'){
    if(req.method==='GET')return json(await repairCandidates(env.DB));
    if(req.method==='POST'){
      const body=await readSubmittedContent(req,{allowDescription:true});
      const updated=await commitArticleSummary(env,body.id,body);
      await invalidateAfterWrite(env,ctx);
      return json(updated);
    }
  }
  if(p==='/bookmarks/api/admin/summary-repair/from-reading' && req.method==='POST'){
    const body=await input(req);
    if(!/^[0-9a-f-]{36}$/i.test(String(body.id||'')))return json({error:'書籤 ID 無效'},400);
    const item=await get(env.DB,body.id,true);
    if(!item)return json({error:'書籤不存在'},404);
    if([3,4].includes(item.status)||!needsSummaryRepair(item.summary))return json({saved:false,summary:item.summary});
    const content=await cachedBrowserBody(env.DB,item.normalized_url||item.url);
    if(!content)return json({saved:false,reason:'no-body'});
    return json(await commitArticleSummary(env,item.id,{content}));
  }
  if(p==='/bookmarks/api/admin/summary-repair/clear' && req.method==='POST'){
    const body=await input(req);
    if(!/^[0-9a-f-]{36}$/i.test(String(body.id||''))||typeof body.summary!=='string')
      return json({error:'書籤或摘要無效'},400);
    const result=await env.DB.prepare(
      "UPDATE bookmarks SET summary=NULL,updated_at=? WHERE id=? AND stage IN (0,1,2) AND summary IS ?"
    ).bind(new Date().toISOString(),body.id,body.summary).run();
    if(!result.meta.changes){
      const item=await get(env.DB,body.id,true);
      if([3,4].includes(item?.status))return json({error:'公開或推薦的摘要不可清空，請先至完整書籤管理退回未公開'},409);
      return json({error:'摘要已變更或書籤已不存在，請重新整理'},409);
    }
    return json({id:body.id,summary:null,saved:true});
  }
  if(p==='/bookmarks/api/admin/title-translation/preview' && req.method==='POST'){
    const body=await input(req);
    const item=body.id?await get(env.DB,body.id,true):null;
    if(body.id&&!item)return json({error:'書籤不存在'},404);
    return json({title_zh:await translateBookmarkTitle(env.AI,body.title_original||item?.title_original||item?.title,body.summary??item?.summary),saved:false});
  }
  if(p==='/bookmarks/api/admin/summary-repair/preview' && req.method==='POST'){
    const body=await readSubmittedContent(req);
    const item=await get(env.DB,body.id,true);
    if(!item)return json({error:'書籤不存在'},404);
    const summary=await summarizeSubmittedArticle(env,item,body.content);
    let title_zh=null,title_error=null;
    if(needsLocalizedTitle(item)){
     try{title_zh=await translateBookmarkTitle(env.AI,item.title_original||item.title,summary);}
     catch(e){title_error=String(e.message||e);}
    }
    return json({summary,title_zh,title_error,saved:false});
  }
  if(p==='/bookmarks/api/admin/reference/lookup' && req.method==='POST'){
    return json(await lookupReference(await input(req)));
  }
  if(p==='/bookmarks/api/admin/reference/summary' && req.method==='POST'){
    return json(await previewReferenceSummary(env,await input(req)));
  }
  if(p==='/bookmarks/api/admin/enrich' && req.method==='POST'){
    const body=await input(req);
    if(!/^[0-9a-f-]{36}$/.test(String(body.id||'')))return json({error:'書籤 ID 無效'},400);
    const item=await get(env.DB,body.id,true);
    if(!item)return json({error:'書籤不存在'},404);
    const report=await review(item);
    const title=!item.title_original&&report.verified?report.title_original:null;
    const summary=invalidSummary(item.summary)&&report.verified?report.summary:null;
    if(body.apply===true&&(title||summary)){
      await env.DB.prepare('UPDATE bookmarks SET title_original=COALESCE(NULLIF(title_original,\'\'),?),summary=CASE WHEN ? IS NOT NULL THEN ? ELSE summary END,updated_at=? WHERE id=?')
        .bind(title,summary,summary,new Date().toISOString(),item.id).run();
    }
    if(body.apply===true&&(title||summary))await invalidateAfterWrite(env,ctx);
    return json({...report,proposed:{title_original:title,summary},updated:body.apply===true&&!!(title||summary)});
  }
  if(p==='/bookmarks/api/admin/ingest-token'&&req.method==='POST')return json(await rotateIngestToken(env.DB));
  if(p==='/bookmarks/api/admin/tags'&&req.method==='GET')return json(await tagsList(env.DB,true));
  if(p==='/bookmarks/api/admin/tags'&&req.method==='POST'){
    const created=await createAndAttachTag(env.DB,await input(req));
    if(created.item?.status>=3)await invalidateAfterWrite(env,ctx);
    return json(created,201);
  }
  const tagMatch=p.match(/^\/bookmarks\/api\/admin\/tags\/([^/]+)\/?$/);
  if(tagMatch&&req.method==='PATCH'){
   const changed=await renameTag(env.DB,decodeURIComponent(tagMatch[1]),await input(req));
   if(changed)await invalidateAfterWrite(env,ctx);
   return changed?json(changed):json({error:'找不到標籤'},404);
  }
  if(p==='/bookmarks/api/admin/check'&&req.method==='GET'){
   const target=url.searchParams.get('url');return json(target?await byUrl(env.DB,target):null);
  }
  const match=p.match(/^\/bookmarks\/api\/admin\/([0-9a-f-]{36})\/?$/);
  if(match){
   if(req.method==='GET'){const item=await get(env.DB,match[1],true);return json(item?(await attachReading(env.DB,[item]))[0]:null);}
   if(req.method==='PATCH'){
    const id=match[1];
    const body=await input(req);
    const item=await patch(env.DB,id,body,
      () => env.NOTE_REFERENCES?.hasReference(id),env.AI);
    if(item&&(item.status>=3||item._wasPublic))await invalidateAfterWrite(env,ctx);
    if('redirect_url' in body || (item?.status>=3 && 'status' in body))refreshRedirectTitle(env,ctx,item);
    return json(item);
   }
   if(req.method==='DELETE'){
    const deleted=await remove(env.DB,match[1]);
    if(deleted)await invalidateAfterWrite(env,ctx);
    return json({deleted});
   }
  }
  if(p==='/bookmarks/api/ingest/page'&&req.method==='POST'){
   if(!await validIngestToken(req,env))return json({error:'Token 無效'},401);
   if(!req.headers.get('Content-Type')?.startsWith('application/json'))throw Error('需要 JSON 格式');
   if(Number(req.headers.get('Content-Length')||0)>2000000)throw Error('資料過大');
   const text=await req.text();if(text.length>1600000)throw Error('資料過大');
   return json(await pageIngest(env,JSON.parse(text),ctx));
  }
  if(p==='/bookmarks/api/ingest/reading'&&req.method==='POST'){
    if(!await validIngestToken(req,env))return json({error:'Token 無效'},401);
    if(!req.headers.get('Content-Type')?.startsWith('application/json'))throw Error('需要 JSON 格式');
    if(Number(req.headers.get('Content-Length')||0)>2000000)throw Error('資料過大');
    const text=await req.text();if(text.length>1600000)throw Error('資料過大');
    const raw=JSON.parse(text);
    if(raw.stream===true&&['manual','prepare','capture'].includes(raw.mode))return readingStreamResponse(env,raw,ctx);
    const result=await readingRequest(env,raw,ctx);
    // A verified browser capture can repair an empty/invalid ordinary summary.
    // Never replace a valid short summary or spend the deep-reading budget.
    if(raw.mode==='store'&&result.body_changed&&result.has_body&&ctx?.waitUntil&&env.AI){
      ctx.waitUntil((async()=>{
        const item=await byUrl(env.DB,result.url);
        if(!item||![0,1,5].includes(item.status)||!needsSummaryRepair(item.summary))return;
        const content=await cachedBrowserBody(env.DB,result.url);
        if(content)await commitArticleSummary(env,item.id,{content});
      })().catch(error=>console.warn('Browser short summary fallback:',String(error))));
    }
    return json(result);
  }
  if(p==='/bookmarks/api/ingest/preview'&&req.method==='POST'){
    if(!await validIngestToken(req,env))return json({error:'Token 無效'},401);
    return json(await previewInsights(env,await input(req),ctx));
  }
  if(p==='/bookmarks/api/ingest/status'&&req.method==='POST'){
    const result=await bulkStatus(req,env);
    if(result.ok && result.headers.get('X-Public-Content-Changed')==='1')await invalidateAfterWrite(env,ctx);
    return result;
  }
  if(p==='/bookmarks/api/ingest/remove'&&req.method==='POST'){
   if(!await validIngestToken(req,env))return json({error:'Token 無效'},401);
   const body=await input(req),item=await byUrl(env.DB,body.url);
   if(!item)return json({deleted:false});
   if(body.expected_id&&body.expected_id!==item.id)return json({error:'書籤已被其他操作變更，請重新整理'},409);
   const deleted=await remove(env.DB,item.id);
   if(deleted&&item.status>=3)await invalidateAfterWrite(env,ctx);
   return json({deleted});
  }
  if(p==='/bookmarks/api/ingest/update-tags'&&req.method==='POST'){
    const result=await updateTags(req,env);
    if(result.ok && result.headers.get('X-Public-Content-Changed')==='1')await invalidateAfterWrite(env,ctx);
    return result;
  }
  if(p==='/bookmarks/api/ingest/tags'&&req.method==='GET'){
   if(!await validIngestToken(req,env))return json({error:'Token 無效'},401);
   return json(await tagsList(env.DB,true));
  }
  if(p==='/bookmarks/api/ingest'&&req.method==='POST'){
   const token=req.headers.get('Authorization')?.replace(/^Bearer\s+/i,'');
   if(!await validIngestToken(req,env))return json({error:'無效的新增 Token'},401);
   return json(await createCategorized(env,{...await input(req),source:'tampermonkey'},ctx),201);
  }
  // Public, live HTML representation used by Notes permalink and RSS.
  // A private/deleted bookmark is never exposed by the embed endpoint.
  const embed=p.match(/^\/bookmarks\/api\/embed\/([0-9a-f-]{36})\/?$/);
  if(embed && req.method==='GET'){
    const showReading=url.searchParams.get('reading')!=='0';
    const item=await get(env.DB,embed[1],false,showReading);
    if(!item)return json({error:'書籤未公開或不存在'},404);
    const categories=await publicTagsList(env,ctx);
    return new Response(bookmarkArticleHtml(item,categories,'',bookmarkPermalink(item),false,{showReading,asReference:true,mathMode:url.searchParams.get('math')==='rss'?'rss':'web'}),{
      headers:{'Content-Type':'text/html; charset=utf-8',
        'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}
    });
  }
  const publicDetail=p.match(/^\/bookmarks\/api\/([0-9a-f-]{36})\/?$/);
  if(publicDetail && req.method==='GET'){
    const item=await get(env.DB,publicDetail[1]);
    if(!item)return json({error:'書籤不存在'},404);
    const notes=await relatedNoteHtml(env,[item]);
    return json({...item,related_notes_html:notes[item.id]});
  }
  if((p==='/bookmarks/api'||p==='/bookmarks/api/')&&req.method==='GET'){
    const options=opts(url);
    if(bookmarkWindow(options.from,options.to).invalid)return json({error:'起迄時間無效',code:'invalid_bookmark_time_range'},400);
    const data=await list(env.DB,options);
    const notes=await relatedNoteHtml(env,data.items);
    return json({...data,items:data.items.map(item=>({...item,related_notes_html:notes[item.id]}))});
  }
  if(p==='/bookmarks/api/tags'&&req.method==='GET')return json(await publicTagsList(env,ctx));
  return json({error:'不存在的 API'},404);
 }catch(e){
  // An opaque 500 prevented the administrator from knowing whether the list,
  // tag catalog or publishing operation had failed. Keep internal details in
  // server logs; return a stable route-specific code and Cloudflare Ray ID.
  const endpoint=p==='/bookmarks/api/admin'||p==='/bookmarks/api/admin/'?'ADMIN_LIST'
    :p==='/bookmarks/api/admin/tags'?'ADMIN_TAGS'
    :/^\/bookmarks\/api\/admin\/[0-9a-f-]{36}\/?$/.test(p)?(req.method==='PATCH'?'BOOKMARK_UPDATE':'BOOKMARK_ITEM')
    :p.includes('/triage')?'ADMIN_TRIAGE':'BOOKMARK_API';
  const ray=(req.headers.get('cf-ray')||'').slice(0,80);
  const bad=e instanceof TypeError||e instanceof SyntaxError||
   /網址|標題|摘要|標籤|分類|JSON|狀態|資料過大|格式|HTTP|原文|文章|書籤 ID|已被|模型|片段|Workers AI|參考/.test(String(e?.message));
  const status=e?.httpStatus||(bad?400:500);
  const code=e?.code||endpoint+(status>=500?'_FAILED':'_INVALID');
  console.error('Bookmark API failure',JSON.stringify({code,method:req.method,path:p,ray,message:String(e?.message||e).slice(0,600),stack:String(e?.stack||'').slice(0,1800)}));
  const safeMessage=e?.publicMessage||(status>=500?'伺服器錯誤':String(e?.message||'請求無效'));
  return json({error:safeMessage,code,...(e?.saved?{saved:true}:{}),...(ray?{ray}:{})},status);
 }
}
