import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source=readFileSync(new URL('../src/api.js',import.meta.url),'utf8');
const code=source.slice(source.indexOf('async function pageIngest('),source.indexOf('export async function api('));
function harness(initial){
 let item=initial,summaryCalls=0,classificationCalls=0,patches=[],stores=0;
 const invoke=new Function('f',`
 const {byUrl,get,patch,create,readingRequest,summarizeSubmittedArticle,suggestBookmarkTags}=f;
 const needsSummaryRepair=s=>!s;
 const safeArticleUrl=s=>s.startsWith('https://');
 const normalizeImageUrl=s=>s||null;
 const sourceTags=()=>[],mergeBookmarkTags=(a,b)=>[...new Set([...a,...b])];
 const CLASSIFIER_MODEL='test';
 const recordClassifierFeedback=async()=>{},refreshRedirectTitle=()=>{},invalidateAfterWrite=async()=>{};
 const autoCompleteImage=async()=>({saved:false});
 ${code}
 return pageIngest;`)({
  byUrl:async()=>item,get:async()=>item,
  patch:async(db,id,raw)=>{patches.push(raw);item={...item,...raw};return item;},
  create:async(db,raw)=>{item={...raw,id:'new',status:0};return {item,alreadyExists:false};},
  readingRequest:async()=>{stores++;},
  summarizeSubmittedArticle:async()=>{summaryCalls++;return '摘要';},
  suggestBookmarkTags:async()=>{classificationCalls++;return ['AI'];}
 });
 const env={DB:{},AI:{run:async()=>({response:'中文標題'})}};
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
 assert.equal(saved.item.status,0);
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
