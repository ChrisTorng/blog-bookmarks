import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source=readFileSync(new URL('../src/api.js',import.meta.url),'utf8');
const code=source.slice(source.indexOf('async function pageIngest('),source.indexOf('export async function api('));
function harness(initial,cached=null){
 let item=initial,summaryCalls=0,classificationCalls=0,patches=[],stores=0;
 const invoke=new Function('f',`
 const {byUrl,get,patch,create,readingRequest,summarizeSubmittedArticle,suggestBookmarkTags}=f;
 const cachedBrowserBody=async()=>f.cached;
 const needsSummaryRepair=s=>!s;
 const validSummaryBodySize=s=>s.length<=500000;
 const safeArticleUrl=s=>s.startsWith('https://');
 const normalizeImageUrl=s=>s||null;
 const sourceTags=()=>[],mergeBookmarkTags=(a,b)=>[...new Set([...a,...b])];
 const translateBookmarkTitle=async()=> '中文標題';
 const recordClassifierFeedback=async()=>{},refreshRedirectTitle=()=>{},invalidateAfterWrite=async()=>{};
 const autoCompleteImage=async()=>({saved:false});
 ${code}
 return pageIngest;`)({
  cached,byUrl:async()=>item,get:async()=>item,
  patch:async(db,id,raw)=>{patches.push(raw);item={...item,...raw};return item;},
  create:async(db,raw,options)=>{item={...raw,id:'new',status:options?.pending?1:0};return {item,alreadyExists:false};},
  readingRequest:async()=>{stores++;},
  summarizeSubmittedArticle:async()=>{summaryCalls++;return '摘要';},
  suggestBookmarkTags:async()=>{classificationCalls++;return ['AI'];}
 });
 const env={DB:{prepare:()=>({bind:(summary,_date,id,previous)=>({run:async()=>{
   if(item.id!==id||item.summary!==previous)return {meta:{changes:0}};
   item={...item,summary};return {meta:{changes:1}};
  }})})},AI:{run:async()=>({response:'中文標題'})}};
 const request=(mode,extra={})=>invoke(env,{mode,url:'https://example.com/article',...extra},{});
 return {request,metrics:()=>({summaryCalls,classificationCalls,patches,stores})};
}
const raw={complete:true,content:'完整正文'.repeat(50),title_original:'Original title',repair:true};
test('page lookup is read-only and existing publication is never recaptured',async()=>{
 const h=harness({id:'id',url:'https://example.com/article',status:4,summary:'existing',tags:['AI']});
 assert.equal((await h.request('lookup')).ready,true);
 assert.equal((await h.request('capture',raw)).item.status,4);
 assert.deepEqual(h.metrics(),{summaryCalls:0,classificationCalls:0,patches:[],stores:0});
});
test('repair incomplete existing bookmark before explicit publish, retaining manual tags and image',async()=>{
 const h=harness({id:'id',url:'https://example.com/article',status:0,summary:null,tags:['Personal'],title_zh:'現有標題',image_url:'https://example.com/image.png'});
 const saved=await h.request('capture',raw);
 assert.equal(saved.ready,true);
 assert.equal(saved.item.status,1);
 assert.deepEqual(saved.item.tags,['Personal']);
 assert.equal(saved.item.image_url,'https://example.com/image.png');
 assert.equal(h.metrics().summaryCalls,1);
 assert.equal(h.metrics().classificationCalls,0);
 assert.equal(h.metrics().stores,1);
 assert.equal((await h.request('status',{status:3})).item.status,3);
});
test('repair missing category without replacing an existing valid summary',async()=>{
 const h=harness({id:'id',url:'https://example.com/article',status:1,summary:'既有摘要',tags:['default'],title_zh:'現有標題',image_url:'https://example.com/image.png'});
 const saved=await h.request('capture',raw);
 assert.equal(saved.ready,true);
 assert.deepEqual(saved.item.tags,['AI']);
 assert.equal(saved.item.summary,'既有摘要');
 assert.equal(h.metrics().summaryCalls,0);
 assert.equal(h.metrics().classificationCalls,1);
});

test('new long article is created pending before full text inference and can then publish',async()=>{
 const h=harness(null);
 const saved=await h.request('capture',{...raw,content:'完整長文'.repeat(60000)});
 assert.equal(saved.item.status,1);
 assert.equal(saved.ready,true);
 assert.equal(h.metrics().stores,1);
 assert.equal(h.metrics().summaryCalls,1);
 assert.equal((await h.request('status',{status:3})).item.status,3);
});
test('oversized direct capture creates a pending bookmark before rejecting the content',async()=>{
 const h=harness(null);
 await assert.rejects(()=>h.request('capture',{...raw,content:'超長'.repeat(260000)}),/50 萬/);
 const draft=await h.request('lookup');
 assert.equal(draft.item.status,1);
 assert.equal(draft.item.summary,null);
 assert.equal(h.metrics().summaryCalls,0);
});

test('explicit refresh updates only summary and preserves published status and categories',async()=>{
 const initial={id:'id',url:'https://example.com/article',status:4,summary:'existing',tags:['AI'],title_zh:'現有標題',image_url:'https://example.com/image.png'};
 const h=harness(initial,'short');
 const updated=await h.request('refresh',raw);
 assert.deepEqual(updated.item,{...initial,summary:'摘要'});
 assert.deepEqual(h.metrics(),{summaryCalls:1,classificationCalls:0,patches:[],stores:1});
});
test('refresh rejects capture substantially shorter than already stored browser article',async()=>{
 const h=harness({id:'id',url:'https://example.com/article',status:4,summary:'existing',tags:['AI']},'完整文章'.repeat(2000));
 await assert.rejects(()=>h.request('refresh',raw),/比已儲存的全文短/);
 assert.equal(h.metrics().summaryCalls,0);assert.equal(h.metrics().stores,0);
});
