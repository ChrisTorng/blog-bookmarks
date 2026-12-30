import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import assert from 'node:assert/strict';
import test from 'node:test';

const source=readFileSync(new URL('../tampermonkey/BlogBookmarks.user.js',import.meta.url),'utf8');
const unwallSource=runInNewContext(source.slice(source.indexOf('function unwallSource('),source.indexOf('function unwallText('))+'\nunwallSource');
const script=source.split('// BEGIN READING_INSIGHTS')[1].split('// END READING_INSIGHTS')[0];
const id='d8d93c1b-bfc7-4aa9-926e-9f638e8132fc';
const origin='https://christorng.idv.tw/bookmarks/admin/';

class Element {
 constructor(tag){
  this.tagName=tag;this.children=[];this.attributes=new Map();this.listeners=new Map();this.dataset={};
  this.style={values:new Map(),setProperty:(k,v)=>this.style.values.set(k,v),removeProperty:k=>this.style.values.delete(k)};
 }
 addEventListener(type,fn){this.listeners.set(type,fn);}
 click(){return this.listeners.get('click')?.();}
 get isConnected(){return this.tagName==='html'||!!this.parentElement?.isConnected;}
 remove(){if(this.parentElement){this.parentElement.children=this.parentElement.children.filter(node=>node!==this);this.parentElement=null;}}
 append(...nodes){for(const node of nodes){node.remove?.();this.children.push(node);node.parentElement=this;}}
 replaceChildren(...nodes){this.children=[];this.append(...nodes);}
 attachShadow(){return this.root=new Element('shadow');}
 setAttribute(k,v){this.attributes.set(k,v);}
 getAttribute(k){return this.attributes.get(k);}
 removeAttribute(k){this.attributes.delete(k);}
 hasAttribute(k){return this.attributes.has(k);}
 contains(n){return n===this||this.children.some(e=>e.contains?.(n));}
 matches(arg){return arg===':popover-open'&&this.popped;}
 showPopover(){this.popped=true;}
 hidePopover(){this.popped=false;}
 querySelector(){return null;}
}

function install({answer=()=>({status:403,value:{error:'測試失敗'}}),readingAnswer=()=>({value:{tracked:true,summary:null}}),manualText='',header=false,cover=false}={}){
 const commands=new Map(),requests=[],readingRequests=[],intervals=[];
 const html=new Element('html'),body=new Element('body'),siteHeader=new Element('header');
 html.append(body);body.append(siteHeader);
 siteHeader.getBoundingClientRect=()=>({top:0,bottom:cover?750:80,height:cover?750:80});
 const window={confirm:()=>true,addEventListener(){},requestAnimationFrame(fn){fn();},getComputedStyle(e){return e===siteHeader?{position:'fixed'}:{visibility:'visible'};}};
 window.top=window;
 const doc={documentElement:html,body,title:'Test article',readyState:'complete',referrer:'',
  createElement:tag=>new Element(tag),createDocumentFragment:()=>new Element('fragment'),createTextNode:text=>Object.assign(new Element('text'),{textContent:text}),addEventListener(){},querySelector:()=>null,querySelectorAll:()=>[],
  elementFromPoint(){const host=html.children[1];return (header||cover&&!host?.popped)?siteHeader:host;}};
 const articleHelpers=source.slice(source.indexOf('const BOOKMARK_BODY_ROOTS'),source.indexOf('function structuredBookmarkText'));
 runInNewContext(articleHelpers+'\n'+script,{
  window,document:doc,location:new URL('https://example.test/news'),innerWidth:390,innerHeight:750,URL,
  GM_getValue:(_key,fallback)=>typeof fallback==='string'?'synthetic-secret':fallback,
  GM_registerMenuCommand(label,fn){commands.set(label,fn);},
  GM_xmlhttpRequest(options){
   const payload=JSON.parse(options.data);
   const reading=options.url.endsWith("/reading");
   if(reading)readingRequests.push(payload);else requests.push(payload.mode);
   const reply=reading?readingAnswer(payload,options):answer(payload);if(!reply)return;
   const {status=200,value}=reply;
   options.onload({status,responseText:JSON.stringify(value)});
  },
  unwallSource,verifiedBookmarkMoves:()=>null, astronomyArticleRoot:()=>null,lessWrongArticleRoot:()=>null,
  isLessWrongPost:()=>false,msnBookmarkArticleText:()=>null, structuredBookmarkText:()=>'',manualBookmarkPageText:()=>manualText,browserBookmarkImage:()=>null,blogBookmarksAfterPaint:fn=>setTimeout(fn,0),
  setInterval:(fn,ms)=>{intervals.push({fn,ms});return 0;},clearInterval(){},setTimeout,clearTimeout
 });
 const host=html.children[1], [,toggle,panel]=host.root.children;
 host.getBoundingClientRect=()=>({left:parseFloat(host.style.values.get('left')),top:parseFloat(host.style.values.get('top')),width:32,height:32});
 const [head,status,links,actions,,,,notice,retry,deleteReading]=panel.children;
 const [,collapse,close]=head.children;
 return {commands,host,toggle,panel,status,links,actions,collapse,close,requests,readingRequests,notice,retry,deleteReading,intervals};
}
const tick=()=>new Promise(resolve=>setTimeout(resolve,20));
const hrefs=controls=>controls.links.children.map(l=>l.href);

test('failed lookup opens errors and both management links; ! and menu do not retry by themselves',async()=>{
 const controls=install(),{toggle,panel,status,requests,close,collapse,actions,commands,host}=controls;
 toggle.click();
 await tick();
 assert.equal(panel.hidden,false);
 assert.equal(toggle.textContent,'!');
 assert.equal(status.textContent,'測試失敗');
 assert.deepEqual(hrefs(controls),[origin,origin+'quick/']);
 assert.deepEqual(requests,['lookup']);
 collapse.click();assert.equal(toggle.hidden,false);
 toggle.click();assert.equal(panel.hidden,false);
 assert.equal(host.popped,true);
 assert.deepEqual(requests,['lookup']);
 close.click();assert.equal(host.style.values.get('display'),'none');
 assert.equal(host.hasAttribute('popover'),false);
 commands.get('書籤管理：顯示／恢復')();
 assert.equal(host.popped,true);
 assert.equal(panel.hidden,false);
 assert.deepEqual(requests,['lookup']);
 actions.children[0].click();await tick();
 assert.deepEqual(requests,['lookup','lookup']);
});

test('failed extraction links straight to the known bookmark without publishing',async()=>{
 const controls=install({answer:({mode})=>({value:{item:{id,status:mode==='save'?1:0,url:'https://example.test/news',tags:[]},ready:false}})});
 controls.toggle.click();
 await tick();
 assert.equal(controls.panel.hidden,false);
 assert.match(controls.status.textContent,/尚無可辨識的正文/);
 assert.deepEqual(hrefs(controls),[origin+'?edit='+id,origin+'quick/?id='+id]);
 assert.deepEqual(controls.requests,['lookup','save']);
});

test('moving below an overlapping header preserves the one-click publish path',async()=>{
 const controls=install({header:true,answer:({mode})=>({value:{item:{id,status:mode==='status'?3:0,tags:['ai']},ready:true}})});
 assert.equal(controls.host.style.values.get('top'),'88px');
 controls.toggle.click();
 await tick();
 assert.equal(controls.panel.hidden,false);
 assert.equal(controls.toggle.textContent,'●');
 assert.equal(controls.host.style.values.get('top'),'88px');
 assert.deepEqual(controls.requests,['lookup','status']);
});

test('the explicit retry repeats a failed recommendation, not the initial publication',async()=>{
 const given=[];
 const c=install({answer:({mode,status})=>{
  given.push({mode,status});
  if(mode==='status'&&given.length===2)return {status:503,value:{error:'暫時失敗'}};
  return {value:{item:{id,status:mode==='lookup'?3:4,tags:['ai']},ready:true}};
 }});
 c.toggle.click();await tick();
 c.actions.children.find(x=>x.textContent==='推薦').click();await tick();
 assert.equal(c.panel.hidden,false);
 assert.equal(c.actions.children[0].textContent,'重試剛才的操作');
 c.collapse.click();c.toggle.click();
 assert.equal(given.length,2);
 c.actions.children[0].click();await tick();
 assert.deepEqual(given,[{mode:'lookup',status:undefined},{mode:'status',status:4},{mode:'status',status:4}]);
 assert.equal(c.status.textContent,'已推薦 · ai');
});

test('manual deep summary collapses, blinks, then reveals the real error even when a short summary exists',async()=>{
 let finish;
 const c=install({manualText:'正文內容'.repeat(50000),
  answer:()=>({value:{item:{id,url:'https://example.test/news',status:3,tags:['AI'],summary:'原有短摘要'},ready:true}}),
  readingAnswer:(payload,options)=>{if(payload.mode==='manual'){finish=options;return null;}return {value:{tracked:true,summary:null,has_body:false}};}
 });
 c.toggle.click();await tick();
 c.retry.click();assert.equal(c.panel.hidden,true);assert.equal(c.toggle.dataset.busy,'true');
 await tick();assert.equal(c.readingRequests.at(-1).mode,'manual');assert.ok(c.readingRequests.at(-1).content.length>160000);
 finish.onload({status:200,responseText:JSON.stringify({tracked:true,summary:null,error:'今日額度不足'})});
 await tick();assert.equal(c.panel.hidden,false);assert.equal(c.toggle.dataset.busy,'false');assert.equal(c.notice.textContent,'今日額度不足');assert.equal(c.retry.hidden,false);
});

test('a covered bookmark control recovers on the sparse tick and dragging never publishes',()=>{
 const c=install({cover:true});
 assert.equal(c.host.popped,undefined);
 const maintenance=c.intervals.find(x=>x.ms===4000);assert(maintenance);
 maintenance.fn();assert.equal(c.host.popped,true);
 const pointer=(type,x,y)=>c.toggle.listeners.get(type)({isPrimary:true,button:0,pointerId:1,clientX:x,clientY:y});
 pointer('pointerdown',10,10);pointer('pointermove',80,105);pointer('pointerup',80,105);
 assert.equal(c.host.style.values.get('left'),'78px');
 assert.equal(c.host.style.values.get('top'),'103px');
 c.toggle.click();assert.deepEqual(c.requests,[]);
 maintenance.fn();assert.equal(c.host.style.values.get('left'),'78px');
 const nextPage=install();assert.equal(nextPage.host.style.values.get('left'),'8px');
});

test('oversized new page saves metadata and links directly to the private bookmark',async()=>{
 const payloads=[];
 const c=install({manualText:'正文內容'.repeat(130000),answer:payload=>{
  payloads.push(payload);
  if(payload.mode==='lookup')return {value:{item:null,ready:false}};
  assert.equal(payload.mode,'save');
  return {value:{item:{id,url:'https://example.test/news',status:1,tags:['default'],summary:null},ready:false}};
 }});
 c.toggle.click();await tick();
 assert.deepEqual(c.requests,['lookup','save']);
 assert.equal(payloads[1].title_original,'Test article');
 assert.equal('content' in payloads[1],false);
 assert.match(c.status.textContent,/正文超過 50 萬字元.*書籤已保留/);
 assert.equal(c.panel.hidden,false);
 assert.deepEqual(hrefs(c),[origin+'?edit='+id,origin+'quick/?id='+id]);
});

test('AI failure on new page still saves metadata, never publishes',async()=>{
 const c=install({manualText:'文章正文。'.repeat(100),answer:({mode})=>{
  if(mode==='lookup')return {value:{item:null,ready:false}};
  if(mode==='capture')return {status:500,value:{error:'摘要服務失敗'}};
  assert.equal(mode,'save');
  return {value:{item:{id,url:'https://example.test/news',status:1,tags:['default']},ready:false}};
 }});
 c.toggle.click();await tick();
 assert.deepEqual(c.requests,['lookup','save','capture']);
 assert.match(c.status.textContent,/摘要服務失敗.*書籤已保留/);
 assert.deepEqual(hrefs(c),[origin+'?edit='+id,origin+'quick/?id='+id]);
});

test('a 225k character page saves first, submits full text, then publishes',async()=>{
 const text='開頭 '+ '長文正文。'.repeat(45000)+' END';
 const c=install({manualText:text,answer:({mode,content})=>{
  if(mode==='lookup')return {value:{item:null,ready:false}};
  if(mode==='capture')assert.equal(content,text);
  return {value:{item:{id,url:'https://example.test/news',status:mode==='status'?3:1,tags:mode==='save'?['default']:['AI'],summary:mode==='save'?null:'短摘要'},ready:mode!=='save'}};
 }});
 c.toggle.click();await tick();
 assert.deepEqual(c.requests,['lookup','save','capture','status']);
 assert.equal(c.toggle.textContent,'●');
 assert.deepEqual(hrefs(c),[origin+'?edit='+id,origin+'quick/?id='+id]);
});
test('delete removes only the deep summary and makes manual generation available',async()=>{
 const c=install({answer:()=>({value:{item:{id,url:'https://example.test/news',status:3,tags:['AI'],summary:'普通摘要'},ready:true}}),
 readingAnswer:({mode})=>({value:{tracked:true,summary:mode==='delete'?null:'精讀內容',has_body:true}})});
 c.toggle.click();await tick();
 assert.equal(c.deleteReading.hidden,false);
 c.deleteReading.click();await tick();
 assert.equal(c.readingRequests.at(-1).mode,'delete');
 assert.equal(c.retry.hidden,false);
 assert.equal(c.deleteReading.hidden,true);
});

test('a page hydration replacement restores the existing host and preserves click behavior',async()=>{
 const c=install({answer:({mode})=>({value:{item:{id,status:mode==='status'?3:0,tags:['ai']},ready:true}})});
 const parent=c.host.parentElement,shadow=c.host.root,maintenance=c.intervals.find(x=>x.ms===4000);
 c.host.remove();assert.equal(c.host.isConnected,false);
 maintenance.fn();assert.equal(c.host.isConnected,true);
 assert.equal(c.host.root,shadow);assert.equal(parent.children.filter(node=>node===c.host).length,1);
 maintenance.fn();assert.equal(parent.children.filter(node=>node===c.host).length,1);
 c.toggle.click();await tick();assert.deepEqual(c.requests,['lookup','status']);
 assert.equal(c.panel.hidden,false);
 c.host.remove();maintenance.fn();assert.equal(c.host.isConnected,true);
 assert.equal(c.panel.hidden,false);
 c.close.click();c.host.remove();maintenance.fn();
 assert.equal(c.host.style.values.get('display'),'none');
});
