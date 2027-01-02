import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../tampermonkey/BlogBookmarks.user.js', import.meta.url), 'utf8');

test('userscript installs from blog-bookmarks and parses', () => {
  assert.doesNotThrow(() => new Function(source));
  assert.match(source, /\/\/ @name\s+Blog Bookmarks\n/);
  assert.match(source, /\/\/ @version\s+\d+\.\d+\.\d+\n/);
  assert.match(source, /raw\.githubusercontent\.com\/ChrisTorng\/blog-bookmarks\/main\/tampermonkey\/BlogBookmarks\.user\.js/);
  assert.match(source, /\/\/ @match\s+https:\/\/hackernews\.betacat\.io\/\*/);
  assert.doesNotMatch(source, /cloudmark-christorng|cloudmark\.site/);
  assert.match(source, /\/\/ @run-at\s+document-start/);
  assert.match(source, /originalTitleObserver\.observe\(document/);
});

test('single click toggles empty/full star without category modal', () => {
  assert.match(source, /const label = exists \? '★' : '☆'/);
  assert.match(source, /button\.addEventListener\('click', event => \{/);
  assert.match(source, /void toggleArticle\(link\)/);
  assert.match(source, /request\('\/remove','POST',\{url:job.url,expected_id:/);
  assert.match(source, /defer_classification:true/);
  assert.match(source, /aria-busy="true"/);
  assert.doesNotMatch(source, /panel\.showPopover/);
  assert.doesNotMatch(source, /openMenu/);
});

test('bookmark star uses native sticky motion inside an article-owned absolute rail', () => {
  assert.match(source, /article\.post-item \{ position: relative !important; \}/);
  assert.match(source, /rail\.appendChild\(button\)/);
  assert.match(source, /article\.appendChild\(rail\)/);
  assert.match(source, /position: sticky !important;/);
  assert.match(source, /--tm-bookmarks-screen-anchor-base/);
  assert.match(source, /32dvh - 28px/);
  assert.match(source, /bottom: 4px !important/);
  assert.match(source, /const titleTop=Math\.max/);
  assert.match(source, /control\.rail\.style\.setProperty\('left'/);
  assert.match(source, /data-bookmarks-docked/);
  assert.doesNotMatch(source, /document\.body\.appendChild\(control\.button\)/);
  assert.doesNotMatch(source, /window\.addEventListener\('scroll', schedulePositions/);
  assert.match(source, /new ResizeObserver\(positionChanges\)/);
  assert.match(source, /window\.visualViewport\?\.addEventListener\('resize'/);
  assert.match(source, /collapseObserver\?\.observe\(article/);
  assert.match(source, /pointer-events: auto !important/);
  assert.match(source, /touch-action: manipulation !important/);
  assert.match(source, /background: var\(--tm-bookmarks-score-bg, rgba\(63,63,48,\.82\)\) !important/);
  assert.doesNotMatch(source, /tm-betacat-article-tools|oldCollapseButton/);
  assert.match(source, /GM_registerMenuCommand\('Blog Bookmarks 設定'/);
  assert.match(source, /attachShadow\(\{ mode: 'closed' \}\)/);
});

test('original title is recovered from source HTML, not only translated DOM', () => {
  assert.match(source, /fetch\(location\.href, \{ credentials: 'same-origin', cache: 'no-store' \}\)/);
  assert.match(source, /new DOMParser\(\)\.parseFromString/);
  assert.match(source, /originalTitles\.set\(key, title\)/);
  assert.match(source, /function captureOriginalTitles\(\)/);
  assert.match(source, /if \(originalTitles\.has\(key\)\) continue/);
  assert.doesNotMatch(source, /await Promise\.race\(\[loadOriginalTitles\(\)/);
  assert.match(source, /title_original: sourceTitle \|\| null/);
  assert.match(source, /title_zh: .*visibleTitle/);
});

test('redirect mappings and pending feedback preserve source URL', () => {
  assert.match(source, /lightbrd\.com/);
  assert.match(source, /Automatic destinations are resolved by the Worker/);
  assert.match(source, /return \{ url, redirect_url: null \}/);
  assert.match(source, /sourceAndTarget\(key\)/);
  assert.match(source, /Do not re-evaluate the star/);
  assert.match(source, /revisions\.set\(key,\(revisions\.get\(key\)\|\|0\)\+1\)/);
});

test('automatic routing lives on the server; archived source identity remains available',()=>{
  assert.doesNotMatch(source,/const ARCHIVE_TODAY_HOSTS|const INTERNET_ARCHIVE_HOSTS|https:\/\/nitter\.tiekoetter\.com\//);
  assert.match(source,/parsed\.hostname === 'web\.archive\.org'/);
  assert.match(source,/parsed\.pathname === '\/submit\/'/);
  assert.match(source,/sourceAndTarget/);
});

test('BetaCat titles use the source listing and the bookmark API is the only cross-origin grant',()=>{
 assert.doesNotMatch(source,/originalSiteTitle|publisherTitle/);
 assert.doesNotMatch(source,/\/\/ @connect\s+\*/);
 assert.match(source,/\/\/ @connect\s+christorng\.idv\.tw/);
 assert.match(source,/const article\s*=\s*articleData\(link\)/);
 assert.match(source,/void loadOriginalTitles\(\)/);
});

test('pending URL moves require a matching same-origin immediate HTML redirect',async()=>{
 const code=source.slice(source.indexOf('const bookmarkMoveChecks'),source.indexOf('const BOOKMARK_PAGE_CHROME'));
 const old='https://example.org/old/';
 const other='https://example.org/other/';
 const target='https://example.org/new/';
 const requests=[];
 const document={createElement(){return {
  set innerHTML(value){this.html=value;},
  get content(){return {querySelector:selector=>{
   if(selector.startsWith('meta'))return {content:this.html.match(/<meta content="([^"]+)"/)?.[1]};
   return {getAttribute:()=>this.html.match(/<link href="([^"]+)"/)?.[1]};
  }};}
 };}};
 const fetch=async (url,options)=>{
  requests.push({url,options});
  const refresh=url===old?'<meta content="0; URL=\'/new/\'">':'';
  return new Response(`<head>${refresh}<link href="${target}"></head>`,{headers:{'Content-Type':'text/html; charset=utf-8'}});
 };
 const moves=new Function('fetch','document',code+'return verifiedBookmarkMoves;')(fetch,document);
 assert.equal(moves([target,'https://other.test/old/','https://user@example.org/old/'],target),null);
 assert.deepEqual([...(await moves([old,other],target))],[old]);
 assert.deepEqual([...(await moves([old,other],target))],[old]);
 assert.equal(requests.length,2);
 for(const {options} of requests){
  assert.equal(options.mode,'same-origin');
  assert.equal(options.credentials,'omit');
  assert.equal(options.redirect,'error');
 }
});

test('the bookmark star preserves the NYMag source and leaves automatic selection to the Worker', () => {
 const rules = source.slice(source.indexOf('    function normalize(value)'), source.indexOf('    function request(path'));
 const sourceAndTarget = new Function('location', rules + '\nreturn sourceAndTarget;')({ href: 'https://hackernews.betacat.io/' });
 const original = 'https://nymag.com/intelligencer/article/substack-hamish-mckenzie-emily-sundberg-max-stein.html?ref=home&source=feed';
 assert.deepEqual(sourceAndTarget(original + '#article'), {
  url: original,
  redirect_url: null
 });
});

test('Archive Today uses generic submit URLs and contains no hardcoded snapshots',()=>{
 assert.doesNotMatch(source,/const KNOWN_ARCHIVE_SNAPSHOTS|const ORIGINAL_BY_SNAPSHOT/);
 assert.ok(source.includes("parsed.pathname === '/submit/'"));
});

test('retry preserves operation intent and uses one fixed bulk control', () => {
  assert.match(source, /expected_id:job.previous/);
  assert.match(source, /defer_classification:true/);
  assert.match(source, /job.tries<MAX_ATTEMPTS/);
  assert.match(source, /errors.delete\(url\)/);
  assert.match(source, /tm-bookmarks-retry-all/);
  assert.doesNotMatch(source, /tm-bookmarks-errors-top/);
});

test('mobile CSS sticky anchor retains the previous Edge toolbar compensation', () => {
  // The original screen-centre formula is now CSS-only, with the half-star
  // subtracted from its top (the centre remains at the same screen Y).
  const center = (height, screenHeight) => .12*screenHeight+.32*height;
  const visible = 145+center(1080,1536);
  const hidden = 50+center(1390,1536);
  assert(Math.abs(visible-hidden)<10);
  assert.match(source, /top: calc\(var\(--tm-bookmarks-screen-anchor-base, 84px\) \+ 32dvh - 28px\)/);
  assert.match(source, /screenHeight \* 0\.12/);
});

test('single vertical score and star share the same 30px translucent button', () => {
  assert.match(source, /const STAR_WIDTH = 30/);
  assert.match(source, /const STAR_HEIGHT = 56/);
  assert.match(source, /flex-direction: column !important/);
  assert.match(source, /width: 30px !important; height: 56px !important/);
  assert.match(source, /button\.append\(scoreBadge, glyph\)/);
  assert.doesNotMatch(source, /right:calc\(100% \+ 1px\)/);
  assert.match(source, /const red = Math\.round\(70 \+ 185 \* ratio\)/);
  assert.match(source, /const green = Math\.round\(52 \+ 168 \* ratio\)/);
  assert.match(source, /background: var\(--tm-bookmarks-score-bg/);
  assert.match(source, /rgba\(20,166,79,\.84\)/);
  assert.match(source, /\.tm-bookmarks-glyph \{[\s\S]*?rgba\(37,68,50,\.80\)/);
  assert.match(source, /overflow: hidden !important/);
  assert.match(source, /translate', 'no'/);
});

test('capture bridge registers only source links opened from quick review and waits through verification',()=>{
 assert.match(source,/\/\/ @match\s+\*:\/\/\*\/\*/);
 assert.match(source,/GM_addValueChangeListener/);
 assert.match(source,/blog-bookmarks:capture-request/);
 assert.match(source,/blog-bookmarks:capture-result/);
 assert.match(source,/blog-bookmarks:capture-deliver/);
 assert.match(source,/function send\(text\)/);
 assert.match(source,/isChallenge\(\)/);
 assert.match(source,/MutationObserver/);
 assert.match(source,/tm-blog-bookmarks-capture-article/);
 assert.match(source,/if\(!inFrame&&location\.hostname==='christorng\.idv\.tw'/);
 assert.match(source,/GM_setValue\(resultsKey,results\)/);
 assert.doesNotMatch(source,/GM_xmlhttpRequest\(\{[^}]*capture-results/);
});

test('already-open source tab receives a manual capture request without navigation',()=>{
 const bridge=source.slice(source.indexOf('function preserveBookmarkMath(root)'),source.indexOf('\n\n(() => {'));
 const jobsKey='blog-bookmarks:capture-jobs:v1',resultsKey='blog-bookmarks:capture-results:v1';
 const listeners=new Map(),store=new Map();
 const paragraph={textContent:'A meaningful research paragraph. '.repeat(25)};
 const article={cloneNode:()=>({querySelectorAll:q=>q.startsWith('script')||q.startsWith('.katex-display')?[]:[paragraph,paragraph],textContent:paragraph.textContent})};
 const button={style:{},addEventListener(){},remove(){}};
 const doc={readyState:'complete',title:'Research publication',body:{textContent:paragraph.textContent,appendChild(){}},querySelectorAll:()=>[article],createElement:()=>button,addEventListener(){},removeEventListener(){}};
 const win={addEventListener(){}};
 const loc=new URL('https://www.researchgate.net/publication/12345_Updated_title?utm_source=test');
 const run=new Function('document','window','location','GM_getValue','GM_setValue','GM_addValueChangeListener','setTimeout','clearTimeout','setInterval','clearInterval','MutationObserver',bridge);
 run(doc,win,loc,(key,fallback)=>store.get(key)??fallback,(key,value)=>store.set(key,value),(key,fn)=>listeners.set(key,fn),()=>1,()=>{},()=>1,()=>{},class{observe(){} disconnect(){}});
 assert.equal(store.has(resultsKey),false);
 const id='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
 store.set(jobsKey,{[id]:{id,url:'https://researchgate.net/publication/12345_Old_title',nonce:'retry',manual:true,createdAt:Date.now()}});
 listeners.get(jobsKey)();
 assert.equal(store.get(resultsKey)[id].nonce,'retry');
 assert.ok(store.get(resultsKey)[id].content.includes('meaningful research paragraph'));
});


test('embedded capture is authorized by matching pending job and never posts text to the parent',()=>{
 assert.doesNotMatch(source,/\/\/ @noframes/);
 assert.match(source,/event\.source!==window\.parent/);
 assert.match(source,/new URL\(job\.url\)\.origin!==event\.origin/);
 assert.match(source,/job\.nonce!==data\.nonce/);
 assert.match(source,/iframe-viewer-content/);
 assert.match(source,/frame\.contentWindow\.postMessage/);
});


test('matching direct iframe returns stable text through GM storage without opening a new tab',()=>{
 const bridge=source.slice(source.indexOf('function preserveBookmarkMath(root)'),source.indexOf('\n\n(() => {'));
 const jobsKey='blog-bookmarks:capture-jobs:v1',resultsKey='blog-bookmarks:capture-results:v1';
 const id='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', url='https://example.org/article';
 const job={id,url,nonce:'frame-job',createdAt:Date.now()};
 const store=new Map([[jobsKey,{[id]:job}]]), listeners=new Map();
 const parent={},win={parent,top:parent,addEventListener:(key,fn)=>listeners.set(key,fn)};
 const content='A rendered artifact paragraph. '.repeat(30);
 const doc={title:'Article',body:{querySelector:()=>null,cloneNode:()=>({querySelectorAll:()=>[],textContent:content})}};
 const run=new Function('document','window','location','GM_getValue','GM_setValue',bridge);
 run(doc,win,new URL('https://embed.example.net/frame'),(key,fallback)=>store.get(key)??fallback,(key,value)=>store.set(key,value));
 const receive=event=>listeners.get('message')(event);
 const data={channel:'blog-bookmarks:embedded-capture:v1',id,url,nonce:'frame-job',manual:true};
 receive({source:parent,origin:'https://wrong.example',data});
 assert.equal(store.has(resultsKey),false);
 receive({source:parent,origin:'https://example.org',data:{...data,nonce:'wrong'}});
 assert.equal(store.has(resultsKey),false);
 receive({source:parent,origin:'https://example.org',data});
 assert.equal(store.get(resultsKey)[id].content,content.trim());
 assert.equal(store.get(resultsKey)[id].url,url);
});

 test('reading insights remains a compact fixed top-left control',()=>{
 assert.match(source,/BEGIN READING_INSIGHTS/);
 assert.match(source,/position:fixed!important;z-index:2147483639/);
 assert.doesNotMatch(source,/blog-bookmarks:reading-position/);
 assert.match(source,/width:32px!important;height:32px!important/);
 assert.doesNotMatch(source,/value\.summary&&value\.auto_expand&&!touched/);
 assert.match(source,/書籤管理：顯示／恢復/);
});

 test('directly reopened known articles and explicit test links can trigger reading insights',()=>{
 assert.match(source,/blog-bookmarks:reading-known:v1/);
 assert.match(source,/#blog-bookmarks-reading/);
 assert.match(source,/document\.referrer/);
});

 test('reading controls consume SSE increments without requiring progress support',()=>{
 assert.match(source,/onprogress:r=>/);
 assert.match(source,/partialSummary\+=delta/);
 assert.match(source,/摘要串流未正常完成/);
});

test('cross-archive capture requires matching original URL and renders Markdown without HTML injection',()=>{
 assert.match(source,/articleIds\(j\.source\)/);
 assert.match(source,/activate\(matches\.length===1\?matches\[0\]:null\)/);
 assert.match(source,/renderReadingMarkdown\(body,markdown\)/);
 assert.match(source,/target\.replaceChildren\(frag\)/);
 assert.match(source,/1\/\(v\?\.scale\|\|1\)/);
});

test('reading controls only freeze document coordinates for actual pinch gestures',()=>{
 const code=source.slice(source.indexOf(' let normalScale='),source.indexOf(' const svg=',source.indexOf(' let normalScale=')));
 const vv={scale:0.5,width:780,height:1200,offsetLeft:0,offsetTop:0};
 const styles={},host={isConnected:true,style:{setProperty:(k,v)=>styles[k]=v},hasAttribute:()=>false},panel={style:{}};
 const window={visualViewport:vv,scrollX:0,scrollY:240};
 const api=new Function('window','host','panel','document','innerWidth','innerHeight', 'let hidden=false;'+code+';return {place,startPinch,endPinch,hide(){hidden=true;syncVisibility();}};')(window,host,panel,{documentElement:{}},780,1200);
 api.place();assert.equal(styles.display,'block');assert.equal(styles.position,'fixed');assert.equal(styles.left,'16px');assert.equal(styles.top,'16px');
 // Mobile layout/toolbar changes scale without a two-finger gesture.
 vv.scale=0.8;window.scrollY=600;api.place();assert.equal(styles.position,'fixed');assert.equal(styles.top,'10px');
 window.scrollY=200;api.place();assert.equal(styles.position,'fixed');assert.equal(styles.top,'10px');
 vv.scale=0.5;window.scrollY=240;api.place();
 api.startPinch({touches:[{},{}]});vv.scale=0.8;api.place();assert.equal(styles.display,'block');assert.equal(styles.position,'absolute');assert.equal(styles.top,'256px');assert.equal(styles.transform,'scale(2)');
 api.endPinch({touches:[]});vv.offsetLeft=100;window.scrollY=600;api.place();assert.equal(styles.left,'16px');assert.equal(styles.top,'256px');assert.equal(styles.transform,'scale(2)');
 api.startPinch({touches:[{},{}]});vv.scale=0.5;vv.offsetLeft=0;api.place();api.endPinch({touches:[]});assert.equal(styles.position,'fixed');assert.equal(styles.top,'16px');assert.equal(styles.display,'block');
 api.hide();vv.scale=2;api.place();vv.scale=0.5;api.place();assert.equal(styles.display,'none');
});

 test('arbitrary pages share the reading panel but only capture after explicit click',()=>{
 assert.match(source,/source=currentUrl\(\);if\(!source\)return;\s*make\(\);started=Boolean\(host\);/);
 assert.match(source,/加入書籤 · 產生摘要與分類/);
 assert.match(source,/pageOperation\('capture'\)/);
 assert.match(source,/pageRequest\('status',\{status:3\}\)/);
 assert.match(source,/pageOperation\('status',4\)/);
 assert.match(source,/notes\/editor\/\?bookmark=/);
 assert.match(source,/complete:true,\.\.\.pageMetadata\(\)/);
 });

test('compact BetaCat title and translation-preserving collapsed layout', () => {
  assert.match(source, /display: inline-block !important/);
  assert.match(source, /height: 0 !important; min-height: 0 !important; max-height: 0 !important/);
  assert.match(source, /if \(meta\) meta\.appendChild\(readingBadge\)/);
  assert.match(source, /-webkit-text-fill-color: var\(--tm-reading-foreground/);
  const fn = source.match(/    function readingAppearance\(reading\) \{[\s\S]*?\n    \}/)[0];
  const appearance = new Function(fn + ';return readingAppearance')();
  assert.equal(appearance({english:539,minutes:3}).label,'539 words');
  assert.equal(appearance({cjk:1500,english:50}).label,'1,500 字 / 50 words');
  assert.equal(appearance(null).label,'長度未知');
  assert.notEqual(appearance({english:539}).color,appearance({english:2000}).color);
  assert.equal(appearance({english:539}).foreground,'#ffffff');
  assert.equal(appearance({english:2971}).foreground,'#000000');
  assert.match(source, /--tm-betacat-content-padding/);
});

test('manual bookmark image uses article social metadata and publisher CMS image URLs',()=>{
 const helpers=source.slice(source.indexOf('function astronomyArticleRoot()'),source.indexOf('function manualBookmarkPageText()'));
 const image=(src)=>({getAttribute:key=>key==='src'?src:null,currentSrc:'',naturalWidth:750,naturalHeight:392});
 const inside='https://bucket-image.inkmaginecms.com/version/social/9dde7c0f-a597-445c-80dd-9a93db8a4006/image/2025/12/7f24163c-cde2-4d3c-a0df-dd3a08685afb.png';
 const evaluate=(href,metas,root)=>{
  const location=new URL(href);
  const document={querySelector(selector){
   if(selector.startsWith('#CCMS_Content'))return root;
   const name=selector.match(/meta\[property="([^"]+)"\]/)?.[1];
   return name&&metas[name]?{content:metas[name]}:null;
  },querySelectorAll(){return [];}};
  return new Function('document','location','BOOKMARK_PAGE_CHROME',helpers+';return browserBookmarkImage();')(document,location,'nav,footer');
 };
 assert.equal(evaluate('https://www.inside.com.tw/article/40278-is-taiwan-the-worlds-best-use-case-for-stablecoins',{'og:image':inside},null),inside);
 const relative='/001/Upload/439/relpic/56694/9715127/f0292ba3-ba40-45cd-aa36-ee75cb8b2467.jpg';
 const root={querySelectorAll(){return [image('/logo.png'),image(relative)];}};
 assert.equal(evaluate('https://tam.gov.taipei/News_Content.aspx?n=EF86D8AF23B9A85B',{'og:image':'https://tam.gov.taipei/logo.png'},root),'https://tam.gov.taipei'+relative);
 assert.equal(evaluate('https://example.org/story',{'og:image':'https://example.org/logo.png'},null),null);
 assert.match(source,/image_url=browserBookmarkImage\(\)/);
 assert.match(source,/\/bookmarks\/admin\/quick\/'\+\(known\?'\?id='/);
 assert.match(source,/\/bookmarks\/api\/admin\/preview\/\?id=/);
});


test('LessWrong waits for stable postContent and ignores changing comments',()=>{
 const bridge=source.slice(source.indexOf('function preserveBookmarkMath(root)'),source.indexOf('\n\n(() => {'));
 const jobsKey='blog-bookmarks:capture-jobs:v1',resultsKey='blog-bookmarks:capture-results:v1';
 const id='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
 const url='https://www.lesswrong.com/posts/f9PajMLmBYzmWzyDv/q3-5-timelines-update-looks-like-the-intelligence-explosion';
 let now=100000,root=null,tick;
 const job={id,url,nonce:'lesswrong',createdAt:now};
 const store=new Map([[jobsKey,{[id]:job}]]);
 const paragraphs=['First actual research paragraph. '.repeat(10),'Second actual research paragraph. '.repeat(10)];
 const post={cloneNode(){const nodes=paragraphs.map(textContent=>({textContent,append(value){this.textContent+=value;}}));return {
  querySelectorAll(selector){return selector.startsWith('p,li,')?nodes:[];},
  get textContent(){return nodes.map(n=>n.textContent).join('');}
 };}};
 const doc={readyState:'complete',title:'Research post',body:{textContent:'Changing comment feed'},
  querySelector(selector){return selector==='#postBody #postContent'?root:null;},
  querySelectorAll(selector){if(selector==='iframe')return [];throw Error('Unexpected generic capture: '+selector);},
  addEventListener(){},removeEventListener(){},createTextNode(value){return value;}};
 const win={addEventListener(){}};
 const run=new Function('document','window','location','GM_getValue','GM_setValue','GM_addValueChangeListener','setTimeout','clearTimeout','setInterval','clearInterval','MutationObserver','Date',bridge);
 run(doc,win,new URL(url),(key,fallback)=>store.get(key)??fallback,(key,value)=>store.set(key,value),()=>{},()=>1,()=>{},fn=>{tick=fn;return 1;},()=>{},class{observe(){} disconnect(){}},{now:()=>now});
 assert.equal(store.has(resultsKey),false);
 root=post;now+=1700;tick();
 assert.equal(store.has(resultsKey),false);
 doc.body.textContent='More changing comments';now+=1700;tick();
 assert.equal(store.get(resultsKey)[id].content,paragraphs.join('\n').trim());
 assert.doesNotMatch(store.get(resultsKey)[id].content,/comment feed|changing comments/);
});

test('one-click publication stays collapsed while pending and opens on success or failure', async()=>{
 const code=source.slice(source.indexOf(' function acceptPage(value)'),source.indexOf(' async function pageOperation(mode,status)'));
 const run=responses=>{
  const calls=[],renders=[];
  const handler=new Function('responses','calls','renders',`
   let pageItem=null,pageChecked=false,pageBusy=false,pageError='',pagePhase='',pageReady=false,retryPageAction=null,expanded=false,source='';
   let secret='test-token';const GM_getValue=()=>secret;
   const render=()=>renders.push({expanded,pageBusy,pagePhase,status:pageItem?.status,pageError});
   const place=()=>{};const lookupReading=async()=>{};
   const trackedSource=async()=>null,currentUrl=()=>'https://example.com/article';
   const capturePayload=()=>({content:'article',repair:true});const pageMetadata=()=>({title_original:'Article'});
   const pageRequest=async(mode,payload)=>{calls.push({mode,payload});const response=responses.shift();if(response instanceof Error)throw response;return response;};
   ${code}
   return {publishPage};`)(responses,calls,renders);
  return {calls,renders,...handler};
 };
 const pending={id:'saved-id',url:'https://example.com/article',status:1,summary:'summary',tags:['AI']};
 const published={...pending,status:3};
 const flow=run([{item:null,ready:false},{item:{...pending,summary:null,tags:[]},ready:false},{item:pending,ready:true},{item:published}]);
 await Promise.all([flow.publishPage(),flow.publishPage()]);
 assert.deepEqual(flow.calls.map(x=>x.mode),['lookup','save','capture','status']);
 assert.equal(flow.calls[3].payload.status,3);
 assert.ok(flow.renders.slice(0,-1).every(x=>!x.expanded));
 assert.equal(flow.renders.at(-1).expanded,true);
 assert.equal(flow.renders.at(-1).status,3);
 const existing=run([{item:{...published,status:4},ready:true}]);
 await existing.publishPage();
 assert.deepEqual(existing.calls.map(x=>x.mode),['lookup']);
 assert.equal(existing.renders.at(-1).status,4);
 const ready=run([{item:pending,ready:true},{item:published}]);
 await ready.publishPage();
 assert.deepEqual(ready.calls.map(x=>x.mode),['lookup','status']);
 const failure=run([{item:pending,ready:false},new Error('capture failed')]);
 await failure.publishPage();
 assert.deepEqual(failure.calls.map(x=>x.mode),['lookup','capture']);
 assert.equal(failure.renders.at(-1).expanded,true);
 assert.match(failure.renders.at(-1).pageError,/capture failed.*書籤已保留/);
});

test('direct raster source sends only matching original OCR text on an explicit click',()=>{
 const bridge=source.slice(source.indexOf('function preserveBookmarkMath(root)'),source.indexOf('\n\n(() => {'));
 const jobsKey='blog-bookmarks:capture-jobs:v1',resultsKey='blog-bookmarks:capture-results:v1';
 const id='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',url='https://example.org/source.jpeg';
 const job={id,url,nonce:'image-job',createdAt:Date.now(),manual:true};
 const store=new Map([[jobsKey,{[id]:job}]]);
 let click;
 const button={style:{},addEventListener:(event,fn)=>{assert.equal(event,'click');click=fn;}};
 let result=null;
 const panel={matches:()=>true,querySelector:()=>result};
 const doc={contentType:'image/jpeg',readyState:'complete',
  body:{appendChild:el=>assert.equal(el,button)},createElement:()=>button,querySelectorAll:()=>[],
  querySelector:()=>({nextElementSibling:panel}),addEventListener(){},removeEventListener(){}};
 const run=new Function('document','window','location','GM_getValue','GM_setValue','GM_addValueChangeListener','setTimeout','clearTimeout','clearInterval',bridge);
 run(doc,{addEventListener(){}},new URL(url),(key,fallback)=>store.get(key)??fallback,(key,value)=>store.set(key,value),()=>{},()=>1,()=>{},()=>{});
 assert.equal(button.textContent,'回傳圖片辨識文字');
 click();
 assert.equal(button.textContent,'請先按「譯」完成圖片辨識');
 result={content:{textContent:'too short'}};
 click();
 assert.equal(button.textContent,'辨識文字太短，無法產生摘要');
 const text='Original English OCR text without any translated wrapper. '.repeat(8).trim();
 result.content.textContent=text;
 assert.equal(store.has(resultsKey),false);
 click();
 assert.equal(button.disabled,true);
 assert.deepEqual({...store.get(resultsKey)[id],capturedAt:0},{id,nonce:job.nonce,url,content:text,capturedAt:0});
 store.delete(resultsKey);
 store.delete(jobsKey);
 click();
 assert.equal(store.has(resultsKey),false);
});


test('top-level userscript window proxy initializes reading management but real frames do not',()=>{
 const reading=source.split('// BEGIN READING_INSIGHTS')[1].split('// END READING_INSIGHTS')[0];
 const run=new Function('window','document','location','GM_getValue','GM_xmlhttpRequest','GM_registerMenuCommand','setInterval',reading);
 const main={};
 const location=new URL('https://example.org/article');
 const document={readyState:'loading',addEventListener(){}};
 const commands=[];
 const sandbox={top:main,self:main,addEventListener(){}};
 const start=(win,token='test-token')=>run(win,document,location,()=> token,()=>{throw Error('no request on startup');},name=>commands.push(name),()=>1);
 start(sandbox);
 assert.deepEqual(commands,['書籤管理：顯示／恢復']);
 commands.length=0;
 start(sandbox,'');
 assert.deepEqual(commands,['書籤管理：顯示／恢復']);
 commands.length=0;
 start({top:main,self:{},addEventListener(){}});
 assert.deepEqual(commands,[]);
});

test('missing bookmark Token leaves setup available without publishing or requesting an API',async()=>{
 const reading=source.split('// BEGIN READING_INSIGHTS')[1].split('// END READING_INSIGHTS')[0];
 const instrumented=reading.replace(/\}\)\(\);\s*$/, 'out.renderSetup=(actions,state)=>{pageActions=actions;pageState=state;renderPageActions();};out.publish=publishPage;})();');
 const run=new Function('window','document','location','GM_getValue','GM_xmlhttpRequest','GM_registerMenuCommand','GM_openInTab','setInterval','out',instrumented);
 const out={},opened=[],buttons=[];
 const document={readyState:'loading',addEventListener(){},createElement(){return {addEventListener(_,fn){this.click=fn;}};}};
 run({addEventListener(){}},document,new URL('https://example.org/article'),()=>'',()=>{throw Error('unexpected API request');},()=>{},url=>opened.push(url),()=>1,out);
 const state={};
 out.renderSetup({replaceChildren(){buttons.length=0;},append(button){buttons.push(button);}},state);
 assert.match(state.textContent,/尚未設定書籤 Token/);
 assert.deepEqual(buttons.map(b=>b.textContent),['設定書籤 Token ↗']);
 buttons[0].click();
 assert.deepEqual(opened,['https://hackernews.betacat.io/#blog-bookmarks-settings']);
 await out.publish();
});

test('reading panel watchdog reattaches a host removed by page hydration without resetting it',()=>{
 const helpers=source.slice(source.indexOf(' function releaseRaisedPanel(){'),source.indexOf(' function recoverCoveredPanel(){'));
 const appended=[],calls=[];
 const host={isConnected:false,parentElement:null,attributes:new Set(['popover']),shadowRoot:{preserved:true},
  hasAttribute(name){return this.attributes.has(name);},matches(){return false;},removeAttribute(name){this.attributes.delete(name);}};
 const document={hidden:false,documentElement:{append(node){appended.push(node);node.isConnected=true;}}};
 const api=new Function('host','document','calls',`
  let raisedModal=null,autoRaised=true,lastHeaderCheck=99,cachedHeaderOffset=42,hidden=false,expanded=false;
  ${helpers}
  function place(){calls.push('place');ensureHostConnected();}
  function recoverCoveredPanel(){calls.push('cover');}
  return {maintainPanel,setState(h,e){hidden=h;expanded=e;},state:()=>({lastHeaderCheck,cachedHeaderOffset,autoRaised})};
 `)(host,document,calls);
 api.maintainPanel();
 assert.deepEqual(appended,[host]);
 assert.equal(host.shadowRoot.preserved,true);
 assert.equal(host.hasAttribute('popover'),false);
 assert.deepEqual(api.state(),{lastHeaderCheck:0,cachedHeaderOffset:0,autoRaised:false});
 api.maintainPanel();
 assert.equal(appended.length,1);
 host.isConnected=false;api.setState(false,true);calls.length=0;api.maintainPanel();
 assert.equal(appended.length,2);assert.deepEqual(calls,['place']);
 host.isConnected=false;api.setState(true,false);calls.length=0;api.maintainPanel();
 assert.equal(appended.length,3);assert.deepEqual(calls,['place']);
 host.isConnected=false;document.hidden=true;calls.length=0;api.maintainPanel();
 assert.equal(appended.length,3);assert.deepEqual(calls,[]);
 assert.match(source,/setInterval\(maintainPanel,4000\)/);
});


test('SAGE EPUB capture reads a browser-accessible local reader document, never outer navigation',()=>{
 const bridge=source.slice(source.indexOf('function preserveBookmarkMath(root)'),source.indexOf('\n\n(() => {'));
 const jobsKey='blog-bookmarks:capture-jobs:v1',resultsKey='blog-bookmarks:capture-results:v1';
 const id='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',url='https://journals.sagepub.com/doi/epub/10.1177/example';
 const paragraphs=Array.from({length:5},(_,i)=>('Article paragraph '+i+' with substantive research prose. ').repeat(5));
 function root(texts){return {
  closest:()=>null,matches:()=>false,
  querySelectorAll:selector=>selector==='p,blockquote,pre'?texts.map(textContent=>({textContent,closest:()=>null})):[],
  cloneNode(){
   const nodes=texts.map(textContent=>({textContent,localName:'p',append(value){this.textContent+=value;}}));
   return {querySelectorAll:selector=>/^(?:h1,h2|p,li)/.test(selector)?nodes:[],get textContent(){return nodes.map(n=>n.textContent).join('\n');}};
  }
 };}
 const body=root(paragraphs);let docUrl='blob:https://journals.sagepub.com/reader',inaccessible=false,locked=false;
 const frame={getAttribute:()=>null,get contentDocument(){return inaccessible?null:{URL:docUrl,readyState:'complete',body,querySelector:()=>locked?{}:null};}};
 const outer={...root(['reader menu only']),textContent:'Reader menu only',querySelector:()=>null,appendChild(){}};
 const doc={readyState:'complete',title:'EPUB article',body:outer,querySelector:()=>null,
  querySelectorAll:selector=>selector.includes('#epub-reader-container')||selector==='iframe'?[frame]:[],
  createElement:()=>({style:{},addEventListener(){},remove(){}}),addEventListener(){},removeEventListener(){},createTextNode:value=>value};
 const win={addEventListener(){}};
 function queued(){
  const job={id,url,nonce:'reader-job',manual:true,createdAt:Date.now()};
  const store=new Map([[jobsKey,{[id]:job}]]);
  const run=new Function('document','window','location','GM_getValue','GM_setValue','GM_addValueChangeListener','setTimeout','clearTimeout','setInterval','clearInterval','MutationObserver',bridge);
  run(doc,win,new URL(url),(key,fallback)=>store.get(key)??fallback,(key,value)=>store.set(key,value),()=>{},()=>1,()=>{},()=>1,()=>{},class{observe(){} disconnect(){}});
  return store.get(resultsKey)?.[id]?.content;
 }
 assert.equal(queued(),paragraphs.map(p=>p.trim()).join('\n'));
 docUrl='about:blank';assert.equal(queued(),paragraphs.map(p=>p.trim()).join('\n'));
 inaccessible=true;assert.equal(queued(),undefined);inaccessible=false;
 locked=true;assert.equal(queued(),undefined);locked=false;
 docUrl='blob:https://other.example/reader';assert.equal(queued(),undefined);
 const helpers=source.slice(source.indexOf('const BOOKMARK_BODY_ROOTS'),source.indexOf('function structuredBookmarkText'))+
  source.slice(source.indexOf('function sageEpubArticleRoot'),source.indexOf('function unwallSource'));
 const reading=source.slice(source.indexOf(' function extract(manual=false,maxBody=160000)'),source.indexOf(' let pageItem=null'));
 const runReading=new Function('document','location',helpers+reading+
  '\nfunction preserveBookmarkMath(){} function msnBookmarkArticleText(){return null;} function astronomyArticleRoot(){return null;} function lessWrongArticleRoot(){return null;} function isLessWrongPost(){return false;} function structuredBookmarkText(){throw Error("must not read outer chrome");} function manualBookmarkPageText(){throw Error("must not read outer chrome");} return extract(true);'.replace(/^\n/,';'));
 docUrl='about:blank';
 const captured=runReading(doc,new URL(url));
 for(const p of paragraphs)assert(captured.includes(p.trim()));
 assert.doesNotMatch(captured,/reader menu only/);
 inaccessible=true;assert.equal(runReading(doc,new URL(url)),'');
});
