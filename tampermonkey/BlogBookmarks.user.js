// ==UserScript==
// @name         Blog Bookmarks
// @namespace    https://christorng.idv.tw/
// @version      0.5.81
// @description  BetaCat reading/navigation, popularity, mobile layout, background article tabs and bookmarks
// @homepageURL  https://github.com/ChrisTorng/blog-bookmarks
// @updateURL    https://raw.githubusercontent.com/ChrisTorng/blog-bookmarks/main/tampermonkey/BlogBookmarks.user.js
// @downloadURL  https://raw.githubusercontent.com/ChrisTorng/blog-bookmarks/main/tampermonkey/BlogBookmarks.user.js
// @match        https://hackernews.betacat.io/*
// @match        *://*/*
// @connect      christorng.idv.tw
// @require      https://cdn.jsdelivr.net/npm/katex@0.16.45/dist/katex.min.js
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM.setValue
// @grant        GM_deleteValue
// @grant        GM.deleteValue
// @grant        GM_addValueChangeListener
// @grant        GM_registerMenuCommand
// @grant        GM_xmlhttpRequest
// @grant        GM_openInTab
// @run-at       document-start
// ==/UserScript==

// BEGIN TM SCRIPT VERSION REGISTRY
;(function () {
const tmWebdiagControl = (function register(record) {
    const key = 'tm-webdiag:execution:v1';
    const identity = item => JSON.stringify([item.namespace, item.name, item.bundledIn !== null]);
    const protectedId = JSON.stringify(['https://github.com/ChrisTorng/TampermonkeyScripts', 'Web Diagnostics', false]);
    const validId = id => {
        try {
            if (typeof id !== 'string' || id.length > 1100) return false;
            const a = JSON.parse(id);
            return Array.isArray(a) && a.length === 3 && typeof a[0] === 'string' && a[0].length <= 300
                && typeof a[1] === 'string' && a[1].length > 0 && a[1].length <= 200 && typeof a[2] === 'boolean'
                && JSON.stringify(a) === id;
        } catch (_) { return false; }
    };
    const fresh = () => ({ all: false, overrides: [], known: [] });
    let scope = 'unavailable', storage, page, navigationType;
    try {
        const root = window.top || window;
        const topLevel = root === window;
        // Accessing a cross-origin top URL throws; never guess its policy.
        page = topLevel ? location.href : root.location.href;
        storage = topLevel ? sessionStorage : root.sessionStorage;
        navigationType = (topLevel ? window.performance : root.performance)?.getEntriesByType?.('navigation')?.[0]?.type;
        if (storage && typeof page === 'string') scope = topLevel ? 'top' : 'same-origin-frame';
    } catch (_) { scope = 'unavailable'; }
    function read() {
        if (!storage || scope === 'unavailable') return { ...fresh(), available: false };
        try {
            const raw = storage.getItem(key);
            if (!raw) return { ...fresh(), available: true };
            if (raw.length > 300000) return { ...fresh(), available: true };
            const value = JSON.parse(raw);
            // Re-read the current top URL, including query and fragment, for SPA changes.
            const url = scope === 'top' ? location.href : window.top.location.href;
            if (value?.url !== url || typeof value.all !== 'boolean' || !Array.isArray(value.overrides) ||
                !Array.isArray(value.known)) return { ...fresh(), available: true };
            return { available: true, all: value.all,
                overrides: value.overrides.slice(0, 200).filter(a => Array.isArray(a) && a.length === 2 &&
                    validId(a[0]) && a[0] !== protectedId && typeof a[1] === 'boolean'),
                known: [...new Set(value.known.slice(0, 200).filter(validId))] };
        } catch (_) { return { ...fresh(), available: false }; }
    }
    function choice(state, id) {
        return id === protectedId || (state.overrides.find(a => a[0] === id)?.[1] ?? !state.all);
    }
    function save(state) {
        // Only the diagnostic panel/menu invokes this, after a trusted user action.
        if (scope !== 'top' || !storage) return false;
        try {
            const overrides = state.overrides.filter(a => validId(a[0]) && a[0] !== protectedId &&
                typeof a[1] === 'boolean' && a[1] === state.all).slice(0, 200);
            if (!state.all && !overrides.length) storage.removeItem(key);
            else storage.setItem(key, JSON.stringify({ url: location.href, all: state.all, overrides,
                known: [...new Set(state.known.filter(validId))].slice(0, 200) }));
            return true;
        } catch (_) { return false; }
    }
    const id = identity(record);
    // Fresh navigation (including opener-created tabs) starts normally. Only
    // a reload may apply a saved setting. The diagnostic clears inherited state.
    const reload = !navigationType || navigationType === 'reload';
    if (!reload && scope === 'top' && id === protectedId) {
        try { if (storage.getItem(key)) storage.removeItem(key); } catch (_) {}
    }
    const state = reload ? read() : { ...fresh(), available: scope !== 'unavailable' };
    const enabled = choice(state, id);
    const control = { protocol: 1, enabled, scope: state.available ? scope : 'unavailable' };
    try {
        document.addEventListener('tm-webdiag:versions:request:v1', event => {
            if (typeof event.detail !== 'string' || !/^[a-zA-Z0-9-]{8,100}$/.test(event.detail)) return;
            document.dispatchEvent(new CustomEvent('tm-webdiag:versions:response:v1', {
                detail: JSON.stringify({ request: event.detail, ...record, control })
            }));
        });
    } catch (_) { /* Diagnostics must never prevent the script from running. */ }
    return { enabled, read, save, choice, identity, validId, protectedId, fresh };
})({"name":"Blog Bookmarks","version":"0.5.81","namespace":"https://christorng.idv.tw/","bundledIn":null});
if (!tmWebdiagControl.enabled) return;
// END TM SCRIPT VERSION REGISTRY

// Share the existing no-store original-title response with the reading controls.
let blogBookmarksBetaCatPageTask;

// BEGIN BETACAT_BOOKMARK_BATCH
// One browsing session per tab; survives reload, dated navigation and back/forward.
const blogBookmarksBatch = (() => {
    const key = 'blog-bookmarks:betacat-star-batch:v1';
    let fallback = { epoch: 0, pending: 0, last: null };
    function read() {
        try {
            const raw = sessionStorage.getItem(key);
            if (raw) {
                const state = JSON.parse(raw);
                if (Number.isSafeInteger(state.epoch) && Number.isSafeInteger(state.pending) &&
                    (state.last === null || Number.isSafeInteger(state.last))) return state;
            }
        } catch (_) {}
        return { ...fallback };
    }
    function write(state, notify = true) {
        fallback = state;
        try { sessionStorage.setItem(key, JSON.stringify(state)); } catch (_) {}
        if (notify) batch.onChange?.();
    }
    const batch = {
        onChange: null,
        begin: () => read().epoch,
        last: () => read().last,
        record(epoch, delta) {
            const state = read();
            if (epoch === state.epoch) state.pending += delta;
            else if (epoch === state.epoch - 1) state.last += delta;
            else return; // A late response must not affect a later reading batch.
            write(state);
        },
        finish(notify = true) {
            const state = read();
            write({ epoch: state.epoch + 1, pending: 0, last: state.pending }, notify);
        }
    };
    return batch;
})();
// Let the browser paint feedback before doing work, including synchronous
// DOM extraction, GM storage/transport calls and bulk article updates.
// A timer fallback prevents a suspended animation frame from losing the action.
function blogBookmarksAfterPaint(callback) {
    let completed = false;
    let timer;
    const run = () => {
        if (completed) return;
        completed = true;
        clearTimeout(timer);
        callback();
    };
    timer = setTimeout(run, 120);
    if (typeof requestAnimationFrame === 'function')
        requestAnimationFrame(() => requestAnimationFrame(run));
}
// END BETACAT_BOOKMARK_BATCH


// Extract explicit TeX before removing hidden accessibility trees or MathJax SVGs.
function preserveBookmarkMath(root) {
 const selectors='.katex-display,.katex,mjx-container,.MathJax,.ltx_Math,math,script[type^="math/tex"]';
 const candidates=[...root.querySelectorAll(selectors)].filter(el=>!el.parentElement?.closest(selectors));
 for(const el of candidates){
  const annotation=el.querySelector('annotation[encoding="application/x-tex"],annotation[encoding="application/x-latex"]');
  const tex=(annotation?.textContent||el.getAttribute('data-tex')||el.getAttribute('data-latex')||(el.matches('script[type^="math/tex"]')?el.textContent:'')||el.getAttribute('alttext')||el.querySelector('math[alttext]')?.getAttribute('alttext')||'').trim();
  if(!tex||tex.length>4000)continue;
  const display=el.matches('.katex-display,[display="block"],[display="true"],[type*="mode=display"]')||!!el.querySelector('math[display="block"]');
  const value=tex.replace(/^\$\$([\s\S]*)\$\$$|^\$([\s\S]*)\$$|^\\\[([\s\S]*)\\\]$|^\\\(([\s\S]*)\\\)$/,(m,...groups)=>groups.slice(0,4).find(x=>x!==undefined)??m);
  const node=root.ownerDocument.createElement('span');
  node.textContent=display?'\n$$\n'+value+'\n$$\n':'$'+value+'$';
  el.replaceWith(node);
 }
}

const bookmarkMoveChecks = new Map();
function parseBookmarkUrl(value){try{return new URL(value);}catch{return null;}}

function verifiedBookmarkMoves(urls, destination) {
 const target = parseBookmarkUrl(destination);
 if (!target || target.protocol !== 'https:') return null;
 const candidates = [...new Set(urls)].filter(value => {
  const from = parseBookmarkUrl(value);
  return from?.origin === target.origin && !from.username && !from.password && from.pathname.replace(/\/$/,'') !== target.pathname.replace(/\/$/,'');
 });
 if (!candidates.length || candidates.length>4) return null;
 return Promise.all(candidates.map(async url=>await verifiesBookmarkMove(url,destination)?url:null))
  .then(verified=>new Set(verified.filter(Boolean)));
}

// Only inspect an already queued same-origin URL. A canonical alone can point
// to a listing or home page, so require a matching immediate redirect too.
function verifiesBookmarkMove(from, destination) {
 const key = JSON.stringify([from,destination]);
 if (!bookmarkMoveChecks.has(key)) bookmarkMoveChecks.set(key, (async () => {
  try {
   const response = await fetch(from,{mode:'same-origin',credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(4000)});
   if (!response.ok || !/^text\/html\b/i.test(response.headers.get('content-type')||'')) return false;
   const reader = response.body.getReader();
   const decoder = new TextDecoder();
   let html = '';
   try {
    while (html.length < 32768 && !/<\/head\s*>/i.test(html)) {
     const {value,done} = await reader.read();
     if (done) break;
     html += decoder.decode(value.subarray(0,32768-html.length),{stream:true});
    }
   } finally { void reader.cancel().catch(()=>{}); }
   const head = document.createElement('template');
   head.innerHTML = html.split(/<\/head\s*>|<body\b/i,1)[0];
   const matches = value => {
    if (!value) return false;
    const url = new URL(value,from), target = new URL(destination);
    url.hash = target.hash = '';
    return url.href === target.href;
   };
   const refresh = head.content.querySelector('meta[http-equiv="refresh" i]')?.content;
   const redirect = refresh?.match(/^\s*0(?:\.0+)?\s*;\s*url\s*=\s*(.*?)\s*$/i)?.[1]?.replace(/^(['"])(.*)\1$/,'$2');
   const canonical = head.content.querySelector('link[rel~="canonical" i]')?.getAttribute('href');
   return matches(redirect) && (!canonical || matches(canonical));
  } catch { return false; }
 })());
 return bookmarkMoveChecks.get(key);
}

const BOOKMARK_BODY_ROOTS = "[itemprop=\"articleBody\"],[data-testid=\"article-body\"],.article-body,.article-content,.entry-content,.post-content,.publication-content,.publication-body,.publication-abstract,.nova-legacy-e-text,.markdown-body,.post-body,.story-body,.article-text,.article__body,.article__content,#article-body,#article";
const BOOKMARK_EXTRA_CHROME = ".comment,#comments,#comment-section,.comment-list,.comment-thread,.comment-section,.comment-replies,.comment-respond,.wp-block-comments,.article-comments,.post-comments,#disqus_thread,.comment-body,.comment-content,.comments-area,.comments-section,.comments-list,.comments-container,.discussion-thread,[id^=\"comments-\"],[class*=\"CommentsList\"],[class*=\"CommentItem\"],.related,.related-articles,.recommended-articles,.recommendations,.table-of-contents,.toc,[role=\"navigation\"],[role=\"complementary\"]";
const BOOKMARK_PAGE_CHROME = 'script,style,noscript,nav,footer,aside,form,button,input,select,textarea,iframe,[aria-hidden="true"],[hidden],.ads,.comments,.related-posts,.sidebar,#tm-reading-insights,#tm-webdiag-host'+','+BOOKMARK_EXTRA_CHROME;

 // A handful of short <article> recommendation cards must not outrank
 // substantial prose in the main content region.
 function chooseBookmarkArticle(roots,read,manual=false){
  const ranked=[];
  for(const el of roots){
   if(el.closest?.(BOOKMARK_PAGE_CHROME))continue;
   const item=read(el);
   if(!item||item.text.length<(manual?120:300)||(!manual&&!(item.prose>=2||item.prose===1&&item.text.length>=450)))continue;
   const priority=el.matches?.(BOOKMARK_BODY_ROOTS)?3:el.matches?.('article')?2:1;
   ranked.push({...item,priority});
  }
  const longest=items=>items.sort((a,b)=>b.text.length-a.text.length)[0];
  const best=longest(ranked.slice());
  const preferred=longest(ranked.filter(x=>x.priority===3))||longest(ranked.filter(x=>x.priority===2));
  if(!preferred)return best;
  return best.text.length>Math.max(preferred.text.length*3,preferred.text.length+1000)&&best.prose>=4?best:preferred;
 }
 function bookmarkCaptureIsBetter(content,storedChars){
  const chars=String(content||'').replace(/\s/g,'').length;
  return chars>Math.max(Number(storedChars||0)*1.5,Number(storedChars||0)+500);
 }


function structuredBookmarkText() {
 const tables = [...document.querySelectorAll('table')].filter(table =>
  table.tHead?.rows[0]?.cells.length>=2 && !table.closest(BOOKMARK_PAGE_CHROME));
 const rows = table => [...table.tBodies].flatMap(body => [...body.rows]).filter(row => row.cells.length>=2);
 const roots = new Set();
 for (const table of tables) {
  for (let root=table.parentElement;root&&root!==document.body;root=root.parentElement) {
   if (!root.querySelector('h1') || !root.querySelector('h2,h3,h4,h5,h6,summary,figcaption')) continue;
   const explanations = [...root.querySelectorAll('p,li,blockquote')].filter(el =>
    !el.closest(BOOKMARK_PAGE_CHROME+',table') && el.textContent.trim().length>=45);
   if (explanations.length<2) continue;
   roots.add(root);
   break;
  }
 }
 if (!roots.size) return null;
 if (roots.size!==1 || document.body.querySelector('input[type="password"]') || document.querySelector('meta[property="article:isAccessibleForFree"][content="false"]')) return '';
 const [root] = roots;
 const counts = tables.filter(table=>root.contains(table)).map(table=>rows(table).length);
 if (counts.includes(0) || !counts.some(count=>count>=3)) return '';
 const copy = root.cloneNode(true);
 const text = value => String(value||'').replace(/\s+/g,' ').trim();
 preserveBookmarkMath(copy);
 for (const group of copy.querySelectorAll('[role="group"][aria-label],[role="tablist"][aria-label]')) {
  const selected = [...group.querySelectorAll('button[aria-pressed="true"],button[aria-selected="true"],button.active')]
   .map(button=>text(button.textContent)).filter(Boolean);
  if (selected.length) group.before(document.createTextNode('\n'+group.getAttribute('aria-label')+': '+selected.join(', ')+'\n'));
 }
 copy.querySelectorAll(BOOKMARK_PAGE_CHROME).forEach(el => el.remove());
 for (const link of copy.querySelectorAll('a[href]')) {
  const href = link.getAttribute('href');
  const url = href.startsWith('#') ? null : URL.parse(href,location.href);
  if (url && /^https?:$/.test(url.protocol) && !url.username && !url.password) link.append(' ('+url.href+')');
 }
 for (const chart of copy.querySelectorAll('svg')) {
  const label = chart.getAttribute('aria-label');
  if (label) chart.replaceWith(document.createTextNode('\n'+text(label)+'\n'));
  else chart.remove();
 }
 for (const el of copy.querySelectorAll('sup,sub')) {
  const index = text(el.textContent);
  const operator = el.localName==='sup' ? '^' : '_';
  el.replaceWith(document.createTextNode(operator+(/^[-+]?\d+$/.test(index)?index:'{'+index+'}')));
 }
 for (const el of copy.querySelectorAll('span,strong,b')) {
  if (el.nextSibling?.nodeType===1 && text(el.textContent) && text(el.nextSibling.textContent)) el.after(' ');
 }
 for (const table of copy.querySelectorAll('table')) {
  const header = table.tHead?.rows[0];
  if (!header || !rows(table).length) continue;
  const line = row => '| '+[...row.cells].map(cell => text(cell.textContent).replace(/\s*[↕↑↓▲▼]$/,'').replace(/\|/g,'\\|')).join(' | ')+' |';
  const separator = '| '+[...header.cells].map(()=>'---').join(' | ')+' |';
  table.replaceWith(document.createTextNode('\n\n'+[line(header),separator,...rows(table).map(line)].join('\n')+'\n\n'));
 }
 for (const el of copy.querySelectorAll('h1,h2,h3,h4,h5,h6,summary,figcaption')) {
  const level = /^h[1-6]$/.test(el.localName) ? Number(el.localName[1]) : 2;
  el.textContent = '\n'+'#'.repeat(level)+' '+text(el.textContent)+'\n';
 }
 copy.querySelectorAll('p,li,blockquote,br,section').forEach(el => el.after(document.createTextNode('\n')));
 const output = copy.textContent.split('\n').map(line=>line.trim()).join('\n').replace(/\n{3,}/g,'\n\n').trim();
 return output.length>=300 && output.length<=90000 ? output : '';
}


// Explicit capture fallback for non-semantic CMS layouts. Only the live DOM
// is consulted; no publisher fetch or server-side content retrieval.


// SAGE's Readium EPUB reader loads the existing article into a local iframe.
// No network requests or cross-origin access: an inaccessible/empty frame
// returns no article instead of treating the outer reader toolbar as prose.
function sageEpubArticleRoot(){
 if(location.hostname!=='journals.sagepub.com'||!/^\/doi\/epub\//.test(location.pathname))return undefined;
 try{
  const frames=[...document.querySelectorAll('#epub-reader-container .content-doc-frame iframe.iframe-fixed.visible')];
  if(frames.length!==1)return null;
  const doc=frames[0].contentDocument;
  if(!doc?.body||doc.readyState==='loading'||doc.querySelector('input[type="password"]'))return null;
  const address=new URL(doc.URL);
  if(address.origin!==location.origin&&!['about:blank','about:srcdoc'].includes(doc.URL))return null;
  const root=doc.body;
  const prose=[...root.querySelectorAll('p,blockquote,pre')].filter(el=>!el.closest(BOOKMARK_PAGE_CHROME)&&(el.textContent||'').trim().length>=65);
  return prose.length>=4&&prose.reduce((n,el)=>n+el.textContent.trim().length,0)>=600?root:null;
 }catch{return null;}
}

function unwallSource(u){
 if(u.hostname!=='unwall.app'||!/^\/[a-z0-9.-]+\.[a-z]+\//i.test(u.pathname))return '';
 return 'https://'+u.pathname.slice(1)+u.search;
}
function unwallText(){
 try{
  const doc=document.querySelector('iframe[title="Article content"]')?.contentDocument;
  if(!doc?.body||/verify you are human|request blocked|checking your browser|subscribe to continue reading/i.test(doc.body.innerText.slice(0,3500)))return '';
  const root=doc.querySelector('article')||doc.querySelector('main')||doc.body;
  const selector=root.querySelector('body-text')?'h1,h2,h3,body-text':'h1,h2,h3,p,blockquote:not(:has(p))';
  const lines=[...root.querySelectorAll(selector)]
   .filter(el=>!el.closest('nav,footer,aside,form,[hidden],[aria-hidden="true"]'))
   .map(el=>el.innerText.trim()).filter(Boolean);
  if(lines.filter(t=>t.length>=75).length<4)return '';
  return lines.join('\n\n').slice(0,90000);
 }catch{return '';}
}
// MSN renders cp-article through web components; cloning the light DOM loses its prose.
function isMsnArticlePage(){
 return /(^|\.)msn\.com$/i.test(location.hostname)&&/\/ar-[^/]+\/?$/i.test(location.pathname);
}
function msnBookmarkArticleText(manual=false){
 if(!isMsnArticlePage())return null;
 const root=document.querySelector('cp-article-reader article cp-article,cp-article-reader cp-article,msn-article-page cp-article');
 if(!root)return '';
 const ignored=BOOKMARK_PAGE_CHROME+',svg,header,[role="navigation"],[role="banner"],.articlePageIntraArticleFullWidth,.ad-slot-placeholder,.article-image-slot,display-ads,views-native-ad,cp-article-image,#tm-hacker-news-comments';
 const children=node=>{
  if(node.nodeType===1){
   if(node.localName==='slot'){
    const assigned=node.assignedNodes({flatten:true});
    if(assigned.length)return assigned;
   }
   if(node.shadowRoot)return node.shadowRoot.childNodes;
  }
  return node.childNodes||[];
 };
 const skip=node=>node.nodeType===1&&(node.matches(ignored)||getComputedStyle(node).display==='none'||getComputedStyle(node).visibility==='hidden');
 const inline=node=>{
  if(node.nodeType===3)return node.nodeValue||'';
  if(skip(node))return '';
  if(node.nodeType===1&&node.localName==='br')return ' ';
  return Array.from(children(node),inline).join('');
 };
 const blocks=[];let prose=0,proseChars=0;
 const visit=node=>{
  if(node.nodeType!==1&&node.nodeType!==11)return;
  if(skip(node))return;
  const tag=node.localName||'';
  if(/^(p|li|blockquote|h[1-6]|pre)$/.test(tag)){
   const value=inline(node).replace(/\s+/g,' ').trim();
   if(value){
    blocks.push(/^h[1-6]$/.test(tag)?'#'.repeat(Number(tag[1]))+' '+value:value);
    if(!/^h[1-6]$/.test(tag)&&value.length>=25){prose++;proseChars+=value.length;}
   }
   return;
  }
  for(const child of children(node))visit(child);
 };
 visit(root);
 const text=blocks.join('\n').slice(0,90000);
 return prose>=(manual?1:2)&&proseChars>=(manual?120:300)?text:'';
}

// LessWrong renders the post separately from its dynamically loaded comments.
function isLessWrongPost(){
 return /^(?:www\.)?lesswrong\.com$/i.test(location.hostname)&&/^\/posts\/[^/]+(?:\/[^/]+)?\/?$/i.test(location.pathname)&&!/\/(?:edit|revisions)\/?$/i.test(location.pathname);
}
function lessWrongArticleRoot(){
 if(!isLessWrongPost())return null;
 return document.querySelector('#postBody #postContent')||document.querySelector('#postContent')||document.querySelector('.instapaper_body');
}
function astronomyArticleRoot(){
 if(location.hostname!=='tam.gov.taipei'||!/^\/News_Content\.aspx$/i.test(location.pathname))return null;
 return document.querySelector('#CCMS_Content .area-essay.page-caption-p')||document.querySelector('#CCMS_Content .area-essay');
}
function browserBookmarkImage(){
 const valid=value=>{
  try{const u=new URL(value,location.href);if(!value||u.protocol!=='https:'||u.username||u.password||u.href.length>4096||/(?:favicon|logo|avatar|placeholder|spacer|pixel|transparent\.gif|loading|default[-_]?image)/i.test(u.pathname))return '';
   u.hash='';return u.href;
  }catch{return '';}
 };
 const astronomy=astronomyArticleRoot();
 const imageFrom=img=>valid(img.getAttribute('data-src')||img.getAttribute('data-original')||img.currentSrc||img.getAttribute('src'));
 // Taipei CMS often exposes its actual illustration as a relative relpic URL.
 if(astronomy){
  for(const img of astronomy.querySelectorAll('img')){
   const url=imageFrom(img);if(url&&new URL(url).hostname==='tam.gov.taipei'&&/\/relpic\//i.test(new URL(url).pathname))return url;
  }
 }
 const meta=name=>document.querySelector('meta[property="'+name+'"],meta[name="'+name+'"]')?.content;
 const w=Number(meta('og:image:width')||0),h=Number(meta('og:image:height')||0);
 if((!w||w>=260)&&(!h||h>=125)){
  for(const name of ['og:image:secure_url','og:image','twitter:image','twitter:image:src']){
   const url=valid(meta(name));if(url)return url;
  }
 }
 const link=valid(document.querySelector('link[rel="image_src"]')?.href);if(link)return link;
 const roots=astronomy?[astronomy]:[...document.querySelectorAll('[itemprop="articleBody"],article,.article-body,.article-content,.entry-content,.post-content,main,[role="main"]')];
 const seen=new Set();
 for(const root of roots){
  for(const img of root.querySelectorAll('img')){
   if(seen.has(img)||img.closest(BOOKMARK_PAGE_CHROME+',header,.share,.social-share,.author,.advertisement'))continue;
   seen.add(img);
   const url=imageFrom(img),width=img.naturalWidth||Number(img.getAttribute('width'))||img.width,height=img.naturalHeight||Number(img.getAttribute('height'))||img.height;
   if(url&&width>=260&&height>=125)return url;
  }
 }
 return null;
}

function manualBookmarkPageText() {
 const body=document.body;
 if(!body)return '';
 const chrome=BOOKMARK_PAGE_CHROME+',header,[role="navigation"],[role="banner"],[role="contentinfo"],.breadcrumb,.breadcrumbs,.menu,.pagination,.share,.social-share,.toolbar,.header,.footer';
 const visibleCache=new WeakMap();
 const visible=el=>{
  if(!el)return true;
  if(visibleCache.has(el))return visibleCache.get(el);
  const style=getComputedStyle(el);
  const value=style.display!=='none'&&style.visibility!=='hidden'&&style.visibility!=='collapse'&&visible(el.parentElement);
  visibleCache.set(el,value);return value;
 };
 const usable=el=>!el.closest(chrome)&&visible(el);
 const normalize=value=>String(value||'').replace(/[ \t]+/g,' ').replace(/\n[ \t]*\n(?:[ \t]*\n)+/g,'\n\n').trim();
 const liveText=el=>normalize(el.innerText||'');
 const blocks=[...body.querySelectorAll('p,blockquote,pre,div,td,li')].filter(el=>{
  if(!usable(el)||el.querySelector('p,blockquote,pre,div,td,li'))return false;
  const t=liveText(el);if(t.length<40)return false;
  const linked=[...el.querySelectorAll('a')].reduce((n,a)=>n+liveText(a).length,0);
  return linked<t.length*.6;
 });
 const roots=new Map();
 for(const block of blocks){
  const size=liveText(block).length;
  for(let el=block;el;el=el.parentElement){
   roots.set(el,(roots.get(el)||0)+size);
   if(el===body)break;
  }
 }
 const preferred='.area-essay,.area-editor,.news-content,.article-detail,.news-detail,.content-article,article,main,[role="main"],'+BOOKMARK_BODY_ROOTS;
 const ranked=[...roots].map(([el,prose])=>{
  const total=liveText(el).length;
  const linkLength=[...el.querySelectorAll('a')].filter(usable).reduce((n,a)=>n+liveText(a).length,0);
  const noise=Math.max(0,total-prose);
  return {el,score:prose-noise*.65-linkLength*.8+(el.matches(preferred)?Math.min(80,prose*.08):0)};
 }).sort((a,b)=>b.score-a.score);
 for(const {el} of ranked){
  const copy=el.cloneNode(true);
  const originals=[...el.querySelectorAll('*')],clones=[...copy.querySelectorAll('*')];
  const math='.katex-display,.katex,mjx-container,.MathJax,.ltx_Math,math,script[type^="math/tex"]';
  originals.forEach((node,i)=>{if(!visible(node)&&!node.closest(math))clones[i].remove();});
  preserveBookmarkMath(copy);
  copy.querySelectorAll(chrome+',svg').forEach(node=>node.remove());
  for(const h of copy.querySelectorAll('h1,h2,h3,h4,h5,h6')){
   const title=normalize(h.textContent);
   if(title)h.textContent='\n'+'#'.repeat(Number(h.localName[1]))+' '+title+'\n';
  }
  copy.querySelectorAll('p,li,blockquote,pre,br,tr,section,div,td,figcaption').forEach(node=>node.append(document.createTextNode('\n')));
  const text=normalize(copy.textContent);
  if(text.length>=120)return text;
 }
 return '';
}

// Cross-tab article capture. Idle on all non-BetaCat sites unless the admin
// explicitly queued a matching URL. No separate installed script is required.
(function articleCaptureBridge() {
 'use strict';
 const jobsKey='blog-bookmarks:capture-jobs:v1', resultsKey='blog-bookmarks:capture-results:v1';
 const reqEvent='blog-bookmarks:capture-request', queuedEvent='blog-bookmarks:capture-queued';
 const resultEvent='blog-bookmarks:capture-result', ackEvent='blog-bookmarks:capture-ack';
 const ttl=30*60*1000, idOK=id=>/^[a-f0-9-]{36}$/i.test(String(id||''));
 const records=key=>{const v=GM_getValue(key,{});return v&&typeof v==='object'&&!Array.isArray(v)?v:{};};
 const live=key=>Object.fromEntries(Object.entries(records(key)).filter(([,v])=>v&&
  Date.now()-Number(v.createdAt??v.capturedAt)<ttl&&Number(v.createdAt??v.capturedAt)<=Date.now()+60000&&idOK(v.id)));
 const canonical=value=>{try{const u=new URL(value);if(!/^https?:$/.test(u.protocol)||u.username||u.password)return '';u.hash='';return u.href;}catch{return '';}};
 const inFrame=!!window.top&&window!==window.top&&window.self!==window.top;
 const viewer=location.hostname==='christorng.idv.tw'&&location.pathname==='/TampermonkeyScripts/IframeViewer.html';
 const sourceUrl=viewer?canonical(new URL(location.href).searchParams.get('url')):canonical(location.href);
 const frameChannel='blog-bookmarks:embedded-capture:v1';
 const archive=host=>/^archive\.(?:is|today|ph|vn|md)$/.test(host);
 if(!inFrame&&location.hostname==='christorng.idv.tw'&&/^\/bookmarks\/admin\/quick\/?$/.test(location.pathname)){
  window.addEventListener(reqEvent,event=>{
   const {id,url,source,manual=false}=event.detail||{},target=canonical(url);
   if(!idOK(id)||!target)return;
   const jobs=live(jobsKey),nonce=globalThis.crypto?.randomUUID?.()||String(Date.now())+Math.random();
   jobs[id]={id,url:target,source:canonical(source),nonce,manual:manual===true,createdAt:Date.now()};
   GM_setValue(jobsKey,jobs);
   window.dispatchEvent(new CustomEvent(queuedEvent,{detail:{id,nonce}}));
  });
  window.addEventListener(ackEvent,event=>{
   const {id,nonce}=event.detail||{};
   if(!idOK(id)||!nonce)return;
   for(const key of [resultsKey,jobsKey]){
    const values=live(key);
    if(values[id]?.nonce===nonce){delete values[id];GM_setValue(key,values);}
   }
  });
  const deliver=()=>{
   const jobs=live(jobsKey);
   for(const result of Object.values(live(resultsKey)))
    if(jobs[result.id]?.nonce===result.nonce)
     window.dispatchEvent(new CustomEvent(resultEvent,{detail:result}));
  };
  if(typeof GM_addValueChangeListener==='function')GM_addValueChangeListener(resultsKey,deliver);
  document.addEventListener('DOMContentLoaded',deliver);
  window.addEventListener('pageshow',deliver);
  window.addEventListener('blog-bookmarks:capture-deliver',deliver);
  document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')deliver();});
  return;
 }
 if(!/^https?:$/.test(location.protocol))return;
 if(['christorng.idv.tw','blog-staging.christorng.idv.tw'].includes(location.hostname)&&!viewer)return;
 let active=null,scanRevision=0;
 const identity=value=>{
  try{
   const u=new URL(canonical(value));
   const host=u.hostname.replace(/^www\./,'');
   u.pathname=u.pathname.replace(/\/+$/,'')||'/';
   const rg=host==='researchgate.net'&&u.pathname.match(/^\/publication\/(\d+)(?:_|\/|$)/);
   if(rg)return 'researchgate:'+rg[1];
   for(const k of [...u.searchParams.keys()])if(/^utm_/i.test(k)||/^(fbclid|gclid|msclkid)$/i.test(k))u.searchParams.delete(k);
   u.searchParams.sort();
   return host+u.pathname+u.search;
  }catch{return '';}
 };
 if(inFrame){
  // Only a matching, explicitly queued top-level bookmark can authorize capture.
  // Text goes directly to userscript storage, never to the embedding page.
  let previous='',stableAt=0,previousNonce='';
  window.addEventListener('message',event=>{
   if(event.source!==window.parent||window.parent!==window.top)return;
   const data=event.data;
   if(!data||data.channel!==frameChannel||!idOK(data.id))return;
   const job=live(jobsKey)[data.id];
   if(!job||job.nonce!==data.nonce||identity(job.url)!==identity(data.url))return;
   try{if(new URL(job.url).origin!==event.origin)return;}catch{return;}
   if(live(resultsKey)[job.id]?.nonce===job.nonce||!document.body||document.body.querySelector('input[type="password"]'))return;
   const article=extractEmbedded(document.body,data.manual===true);
   if(!article){previous='';stableAt=0;return;}
   if(previousNonce!==job.nonce||previous!==article){previous=article;previousNonce=job.nonce;stableAt=Date.now();if(!data.manual)return;}
   if(!data.manual&&Date.now()-stableAt<1100)return;
   const results=live(resultsKey);
   results[job.id]={id:job.id,nonce:job.nonce,url:job.url,content:article,capturedAt:Date.now()};
   GM_setValue(resultsKey,results);
  });
  return;
 }
 function extractEmbedded(root,manual){
  const copy=root.cloneNode(true);
  preserveBookmarkMath(copy);
  copy.querySelectorAll('script,style,noscript,nav,footer,aside,form,button,svg,iframe,[aria-hidden="true"],[hidden],.ads,.comments,.related-posts,.sidebar').forEach(el=>el.remove());
  const text=(copy.innerText||copy.textContent||'').trim().slice(0,90000);
  if(/^(just a moment|attention required|verify you are human|checking your browser|access denied|security verification|安全驗證)/i.test(document.title||''))return '';
  if(text.length<2800&&/(verify (you are |that you are )?(a )?human|complete (the )?(captcha|security check)|機器人驗證|人機驗證|請完成驗證)/i.test(text))return '';
  return text.length>=(manual?120:300)?text:'';
 }
 function articleIds(value,inspect=false){
  const ids=new Set([identity(value)]);
  try{
   const u=new URL(value);
   if(unwallSource(u))ids.add(identity(unwallSource(u)));
   if(u.hostname==='web.archive.org'){
    const match=u.pathname.match(/https?:\/\/.+/);if(match)ids.add(identity(match[0]+u.search));
   }
   if(archive(u.hostname)){
    for(const key of ['url','q']){const v=u.searchParams.get(key);if(v)ids.add(identity(v));}
    if(inspect)for(const el of document.querySelectorAll?.('#HEADER a[href],#HEADER input[value],#header a[href],input[name="url"],link[rel="canonical"]')||[]){
     const v=el.value||el.href;if(v)ids.add(identity(v));
    }
   }
  }catch{}
  ids.delete('');return ids;
 }
 function activate(job){
  if(!job||live(jobsKey)[job.id]?.nonce!==job.nonce||live(resultsKey)[job.id]?.nonce===job.nonce){if(active){active.stop();active=null;}return;}
  if(active?.nonce===job.nonce)return;
  active?.stop();
  active={id:job.id,nonce:job.nonce,stop:start(job)};
 }
 function scan(){
  const revision=++scanRevision;
  const jobs=Object.values(live(jobsKey));
  if(!jobs.length){activate(null);return;}
  const here=articleIds(sourceUrl,true);
  const matches=jobs.filter(j=>[...articleIds(j.url),...articleIds(j.source)].some(id=>here.has(id)));
  if(matches.length||viewer){activate(matches.length===1?matches[0]:null);return;}
  const moves=verifiedBookmarkMoves(jobs.flatMap(j=>[j.url,j.source]),sourceUrl);
  if(!moves){activate(null);return;}
  void moves.then(verified=>{
   if(revision!==scanRevision)return;
   const moved=jobs.filter(job=>verified.has(job.url)||verified.has(job.source));
   activate(moved.length===1?moved[0]:null);
  });
 }
 if(typeof GM_addValueChangeListener==='function')GM_addValueChangeListener(jobsKey,()=>scan());
 window.addEventListener('pageshow',()=>scan());
 window.addEventListener('focus',()=>scan());
 document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')scan();});
 document.addEventListener('DOMContentLoaded',()=>scan());
 if(archive(location.hostname)){let scans=0;const timer=setInterval(()=>{scan();if(++scans>=120)clearInterval(timer);},1500);}
 scan();
 function start(job){
 let done=false,button,timer,observer,last='',stableAt=0,checkTimeout,showTimeout;
 const stop=()=>{done=true;clearInterval(timer);clearTimeout(checkTimeout);clearTimeout(showTimeout);observer?.disconnect();button?.remove();document.removeEventListener('DOMContentLoaded',begin);};
 const directImage=/^image\/(?:jpeg|png|webp|gif|avif|bmp|tiff|x-icon|vnd\.microsoft\.icon)$/i.test(document.contentType);
 const isChallenge=()=>{
  const title=document.title||'';
  if(/^(just a moment|attention required|verify you are human|checking your browser|access denied|security verification|安全驗證)/i.test(title.trim()))return true;
  const text=(document.body?.textContent||'').slice(0,3000);
  return text.length<2800&&/(verify (you are |that you are )?(a )?human|checking if (the )?site connection is secure|cf-challenge|cloudflare ray id|complete (the )?(captcha|security check)|please (enter|solve).{0,35}captcha|i am not a robot|機器人驗證|人機驗證|請完成驗證)/i.test(text);
 };
 const read=node=>{
   const copy=node.cloneNode(true);
   preserveBookmarkMath(copy);
   copy.querySelectorAll('script,style,noscript,nav,footer,aside,form,button,svg,iframe,[aria-hidden="true"],[hidden],.ads,.comments,.related-posts,.sidebar,'+BOOKMARK_EXTRA_CHROME).forEach(el=>el.remove());
   const blocks=[...copy.querySelectorAll('h1,h2,h3,h4,h5,h6,p,li,blockquote,pre,tr,figcaption')].map(el=>{
    if(el.localName==='tr')return [...el.querySelectorAll('th,td')].map(c=>c.textContent.trim()).join(' | ');
    const value=(el.textContent||'').replace(/\s+/g,' ').trim();
    return /^h[1-6]$/.test(el.localName)?'#'.repeat(Number(el.localName[1]))+' '+value:value;
   }).filter(Boolean);
   const text=(blocks.length>=3?blocks.join('\n'):copy.textContent||'').trim();
   if(text.length>500000)return {text:'',prose:0};
   return {text,prose:blocks.filter(t=>t.length>=65).length};
  };
  const extract=(manual=false)=>{
  if(directImage||!document.body||isChallenge())return null;
  if(location.hostname==='unwall.app'){const text=unwallText();return text?{text}:null;}
  const epub=sageEpubArticleRoot();
  if(epub!==undefined)return epub?read(epub):null;
  if(viewer){const root=document.getElementById('iframe-viewer-content');if(!root||document.getElementById('iframe-viewer-status'))return null;const text=extractEmbedded(root,manual);return text?{text}:null;}
  const msn=msnBookmarkArticleText(manual);
  if(msn!==null)return msn?{text:msn}:null;
  if(isLessWrongPost()){
   const root=lessWrongArticleRoot();
   if(!root)return null;
   const copy=root.cloneNode(true);
   preserveBookmarkMath(copy);
   copy.querySelectorAll(BOOKMARK_PAGE_CHROME+',svg,[class*="CommentsList"],[class*="CommentItem"],[class*="SideCommentIcon"],[class*="GlossarySidebar"]').forEach(el=>el.remove());
   const paragraphs=[...copy.querySelectorAll('p,li,blockquote,pre')].filter(el=>(el.textContent||'').trim().length>=65).length;
   copy.querySelectorAll('p,li,h1,h2,h3,h4,h5,h6,blockquote,pre,br,tr,figcaption').forEach(el=>el.append(document.createTextNode('\n')));
   const text=(copy.textContent||'').replace(/[ \t]+/g,' ').replace(/\n\s*\n\s*\n/g,'\n\n').trim().slice(0,90000);
   return text.length>=(manual?120:300)&&(manual||paragraphs>=2||paragraphs===1&&text.length>=450)?{text}:null;
  }
  const elements=[...document.querySelectorAll('article,main,[role="main"],'+BOOKMARK_BODY_ROOTS)];
   const best=chooseBookmarkArticle(elements,read,manual);
   if(best)return best;
  const structured=structuredBookmarkText();
  if(structured!==null)return structured?{text:structured}:null;
  if(manual){const fallback=read(document.body);if(fallback.text.length>=120)return fallback;}
  return best;
 };
 const requestFrame=manual=>{
  if(viewer||location.hostname==='unwall.app'||isMsnArticlePage())return false;
  const frames=[...document.querySelectorAll('iframe')].map(frame=>{
   if(!frame.contentWindow||!frame.getAttribute?.('src'))return {frame,area:0};
   try{const u=new URL(frame.getAttribute('src'),location.href);if(!/^https?:$/.test(u.protocol)||/(^|\.)(youtube\.com|youtube-nocookie\.com|vimeo\.com|google\.com|recaptcha\.net|doubleclick\.net)$/.test(u.hostname))return {frame,area:0};}catch{return {frame,area:0};}
   const rect=frame.getBoundingClientRect?.();
   return {frame,area:rect&&rect.width>=180&&rect.height>=85?rect.width*rect.height:0};
  }).filter(item=>item.area&&item.frame.contentWindow).sort((a,b)=>b.area-a.area);
  const frame=frames[0]?.frame;
  if(!frame)return false;
  try{frame.contentWindow.postMessage({channel:frameChannel,id:job.id,nonce:job.nonce,url:job.url,manual},'*');return true;}catch{return false;}
 };
 const showButton=()=>{
  if(button||!document.body)return;
  button=document.createElement('button');
  button.type='button';button.textContent=directImage?'回傳圖片辨識文字':'立即擷取本文送回書籤';
  button.id='tm-blog-bookmarks-capture-article';
  button.style.cssText='position:fixed!important;right:12px!important;bottom:max(16px,env(safe-area-inset-bottom))!important;z-index:2147483647!important;padding:11px 15px!important;border-radius:999px!important;border:2px solid #fff!important;background:#126a4f!important;color:#fff!important;font:600 14px/1.3 system-ui,sans-serif!important;box-shadow:0 2px 12px #0006!important;max-width:calc(100vw - 24px)!important;cursor:pointer!important';
  button.addEventListener('click',()=>{
   if(directImage){
    if(live(jobsKey)[job.id]?.nonce!==job.nonce){button.textContent='擷取要求已過期，請回書籤頁重試';return;}
    const controls=document.querySelector('body > img + [data-tm-image-ocr="controls"][data-direct-image]');
    const panel=controls?.nextElementSibling;
    const text=panel?.matches('[data-tm-image-ocr="panel"]')?
     panel.querySelector('template[data-tm-direct-image-ocr-source]')?.content.textContent.trim():null;
    if(!text){button.textContent='請先按「譯」完成圖片辨識';return;}
    if(text.length<60){button.textContent='辨識文字太短，無法產生摘要';return;}
    send(text.slice(0,90000));return;
   }
   if(isChallenge()){button.textContent='先完成機器人驗證，再按此鈕';return;}
   const normal=extract(false);
   if(normal){send(normal.text);return;}
   if(requestFrame(true)){button.textContent='正在擷取內嵌正文…';return;}
   const article=extract(true);
   if(!article){button.textContent='尚未取得正文，請稍後再按';return;}
   send(article.text);
  });
  document.body.appendChild(button);
 };
 function send(text){
  if(done||!text||live(jobsKey)[job.id]?.nonce!==job.nonce)return;
  done=true;clearInterval(timer);clearTimeout(checkTimeout);observer?.disconnect();
  const results=live(resultsKey);
  results[job.id]={id:job.id,nonce:job.nonce,url:viewer?job.url:location.href,content:text,capturedAt:Date.now()};
  GM_setValue(resultsKey,results);
  if(button){button.disabled=true;button.textContent=directImage?'辨識文字已送回，請回書籤頁':'全文已送回書籤頁';setTimeout(()=>button.remove(),3600);}
 }
 const check=()=>{
  if(done)return;
  if(live(jobsKey)[job.id]?.nonce!==job.nonce||live(resultsKey)[job.id]?.nonce===job.nonce){stop();return;}
  let found=extract(false);
  if(!found&&!isChallenge()&&requestFrame(job.manual))return;
  if(!found&&job.manual)found=extract(true);
  if(!found){last='';stableAt=0;return;}
  if(last!==found.text){last=found.text;stableAt=Date.now();return;}
  if(Date.now()-stableAt>=1100)send(found.text);
 };
 function begin(){
  if(done)return;
  if(directImage){showButton();return;}
  if(job.manual){showButton();const normal=extract(false);if(normal){send(normal.text);return;}if(!isChallenge()&&!requestFrame(true)){const found=extract(true);if(found){send(found.text);return;}}}
  check();
  timer=setInterval(check,1700);
  observer=new MutationObserver(()=>{if(!done){clearTimeout(checkTimeout);checkTimeout=setTimeout(check,850);}});
  observer.observe(document.body||document.documentElement,{childList:true,subtree:true});
  showTimeout=setTimeout(()=>{if(!done)showButton();},1500);
 }
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',begin,{once:true});
 else begin();
 return stop;
 }
})();


(() => {
    'use strict';
    if ((window.top && window !== window.top && window.self !== window.top) || new URL(location.href).hostname !== 'hackernews.betacat.io') return;
    const ENDPOINT = 'https://christorng.idv.tw/bookmarks/api/ingest';
    const TOKEN_KEY = 'blog-bookmarks-ingest-token';
    const BUTTON_CLASS = 'tm-blog-bookmarks-save';
    const RAIL_CLASS = 'tm-bookmarks-star-rail';
    const STAR_WIDTH = 30;
    const STAR_HEIGHT = 56;
    const COLLAPSED_STAR_HEIGHT = 36;
    const RETRY_CLASS = 'tm-bookmarks-retry-all';
    const controls = new Map();
    const saved = new Map();
    const checked = new Set();
    const pending = new Set();
    const revisions = new Map();
    const errors = new Map();
    const intents = new Map();
    const workQueue = [];
    const MAX_WORKERS = 2, MAX_ATTEMPTS = 3;
    let activeWorkers = 0, bulkRetrying = false, retryButton;
    const articleControls = new Map();
    let lastLayoutWidth = 0;
    const dirtyPositions = new Set();
    let allPositionsDirty = false;
    let intentPersistenceScheduled = false, intentsDirty = false;
    let intentWriteChain=Promise.resolve(), intentWriteGeneration=0, intentWriteSettled=0;
    let preloadFailures=0;
    const intentStorageKey=(()=>{try{const key='blog-bookmarks:betacat-intent-tab:v1';let id=sessionStorage.getItem(key);if(!id){id=globalThis.crypto?.randomUUID?.()||Date.now().toString(36)+Math.random().toString(36).slice(2);sessionStorage.setItem(key,id);}return 'blog-bookmarks:betacat-intents:v1:'+id;}catch{return null;}})();
    const originalTitles = new Map();
    const previewScores = new Map();
    const observedUrls = new Set();
    const viewedUrls = new Set();
    const snapshotId = globalThis.crypto?.randomUUID?.() || '00000000-0000-4000-8000-' + Math.floor(Math.random()*281474976710656).toString(16).padStart(12,'0');
    let previewTimer,previewTask=Promise.resolve(),pollCount=0,summaryObserver;

    let token = GM_getValue(TOKEN_KEY, '');
    let originalTitleTask;
    let preloadTask;
    let preloadTimer;
    let settingsHost;
    let scanScheduled = false;
    let positionScheduled = false;
    let positionObserver;
    let collapseObserver;
    let lastScreenHeight = 0;

    function normalize(value) {
        const url = new URL(value, location.href);
        if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password)
            throw new Error('僅接受 HTTP(S) 網址');
        url.hash = '';
        return url.href;
    }

    // Mirrors the deterministic mappings in TampermonkeyScripts/src/RedirectUrls.user.js.
    // X's first mirror is a preferred URL, not a verified reachable final destination.

    // Mirrors the @match domains in InternetArchive.user.js and ArchiveToday.user.js.
    // Keep these publisher hosts in sync with ../src/redirect.js.
    // Automatic destinations are resolved by the Worker from the original URL.
    // Only truly external archived URLs are retained as capture hints.
    function sourceAndTarget(input) {
        const url = normalize(input);
        const parsed = new URL(url);
        if(parsed.hostname==='unwall.app'&&unwallSource(parsed))return {url:normalize(unwallSource(parsed)),redirect_url:url};
        // Article lists may already point to an archive entry point. Retain both.
        if (parsed.hostname === 'web.archive.org') {
            const match = parsed.pathname.match(/^\/(?:web\/[^/]+\/)?(https?:\/\/.*)$/i);
            if (match) {
                try { return { url: normalize(match[1] + parsed.search), redirect_url: url }; }
                catch {}
            }
        }
        if (['archive.is','archive.ph'].includes(parsed.hostname) &&
            parsed.pathname === '/submit/' && parsed.searchParams.get('url')) {
            try {
                return { url: normalize(parsed.searchParams.get('url')), redirect_url: url };
            } catch {}
        }
        if (['lightbrd.com','www.lightbrd.com','twstalker.com','www.twstalker.com','nitter.tiekoetter.com', 'nitter.meowing.monster', 'xnologin.com',
            'shitter.thepixora.com'].includes(parsed.hostname) &&
            /^\/[^/]+\/status\/\d+/.test(parsed.pathname)) {
            return { url: 'https://x.com' + parsed.pathname.match(/^\/[^/]+\/status\/\d+/)[0], redirect_url: null };
        }
        return { url, redirect_url: null };
    }

    function request(path, method = 'GET', body, secret = token) {
        return new Promise((resolve, reject) => {
            if (!secret) return reject(new Error('尚未設定 Bookmarks Token'));
            let done = false, transport;
            const finish = (fn, value) => {
                if (done) return;
                done = true;
                clearTimeout(timer);
                fn(value);
            };
            const timeout = path === '' || path === '/remove' ? 25000 : 15000;
            const transient = message => Object.assign(new Error(message), { retryable:true });
            const timer = setTimeout(() => {
                finish(reject, transient('連線逾時'));
                transport?.abort?.();
            }, timeout);
            try {
                transport = GM_xmlhttpRequest({
                    method, url: ENDPOINT + path, timeout,
                    anonymous: true, redirect: 'error',
                    headers: {
                        Authorization: 'Bearer ' + secret,
                        ...(body === undefined ? {} : { 'Content-Type': 'application/json' })
                    },
                    data: body === undefined ? undefined : JSON.stringify(body),
                    onload(response) {
                        try {
                            if (response.finalUrl &&
                                new URL(response.finalUrl).origin !== new URL(ENDPOINT).origin)
                                throw new Error('非預期的 API 重導向');
                            const status=Number(response.status);
                            let result;
                            try{result=JSON.parse(response.responseText);}
                            catch{throw Object.assign(new Error('API 回覆格式無效（HTTP '+status+'）'),{retryable:status>=500||status===0||status>=200&&status<300});}
                            if(status<200||status>=300)
                                throw Object.assign(new Error(result?.error||'HTTP '+status),{status,retryable:status===0||status===408||status===425||status===429||status>=500});
                            finish(resolve, result);
                        } catch (error) { finish(reject, error); }
                    },
                    onerror: () => finish(reject, transient('無法連線到書籤服務')),
                    ontimeout: () => finish(reject, transient('連線逾時')),
                    onabort: () => finish(reject, transient('連線已取消'))
                });
            } catch (error) { finish(reject, error); }
        });
    }

    // Capture every original title as early as the browser inserts it into the DOM.
    // Do not overwrite the first English title with Edge's later translated text.
    function captureOriginalTitles() {
        for (const link of document.querySelectorAll('article.post-item .post-title a.post-url')) {
            try {
                const key = normalize(link.getAttribute('href') || link.href);
                if (originalTitles.has(key)) continue;
                const title = (link.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 500);
                if (title && !/[\u3400-\u9fff]/.test(title)) originalTitles.set(key, title);
            } catch {}
        }
    }

    // One immediate, page-load-only fallback request for untranslated BetaCat HTML.
    // A changing news feed cannot mix titles because keys are the article URLs.
    // This function is never called from the star-click handler.
    function loadOriginalTitles() {
        if (originalTitleTask) return originalTitleTask;
        originalTitleTask = fetch(location.href, { credentials: 'same-origin', cache: 'no-store' })
            .then(response => {
                if (!response.ok) throw new Error('無法讀取原始文章清單');
                return response.text();
            })
            .then(html => {
                const doc = new DOMParser().parseFromString(html, 'text/html');
                for (const link of doc.querySelectorAll('article.post-item .post-title a.post-url')) {
                    try {
                        const key = normalize(link.getAttribute('href'));
                        const title = (link.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 500);
                        if (title && !originalTitles.has(key)) originalTitles.set(key, title);
                    } catch {}
                }
                return { doc, receivedAt: Date.now() };
            })
            .catch(error => { console.debug('Blog Bookmarks: original title unavailable', error); return null; });
        blogBookmarksBetaCatPageTask = originalTitleTask;
        return originalTitleTask;
    }


    function imageUrlForArticle(article) {
        const image = article?.querySelector('.post-summary .feature-image img');
        const source = image?.getAttribute?.('src') || image?.src;
        if (!source) return null;
        try {
            const url = new URL(source, location.href);
            return url.protocol === 'https:' && url.hostname === 'hackernews.betacat.io'
                && url.pathname.startsWith('/image/') ? url.href : null;
        } catch { return null; }
    }

    function articleData(link) {
        const article = link.closest('article.post-item');
        if (!article) throw new Error('找不到文章');
        const key = normalize(link.href);
        const text = value => String(value || '').replace(/\s+/g, ' ').trim();
        const visibleTitle = text(link.textContent).slice(0, 500);
        const sourceTitle = originalTitles.get(key) ||
            text(link.getAttribute('data-original-title')).slice(0, 500) ||
            (/[\u3400-\u9fff]/.test(visibleTitle) ? '' : visibleTitle);
        const urls = sourceAndTarget(key);
        return {
            ...urls,
            title: visibleTitle || sourceTitle || new URL(key).hostname,
            title_zh: /[\u3400-\u9fff]/.test(visibleTitle) ? visibleTitle : null,
            title_original: sourceTitle || null,
            summary: text(article.querySelector('.summary-text')?.textContent).slice(0, 5000),
            image_url: imageUrlForArticle(article),
            tags: []
        };
    }


    function metaNumber(element) {
        const match=String(element?.textContent||'').replace(/,/g,'').match(/(\d+(?:\.\d+)?)\s*([km])?/i);
        return match?Math.round(Number(match[1])*(match[2]?.toLowerCase()==='k'?1000:match[2]?.toLowerCase()==='m'?1000000:1)):null;
    }
    function previewArticle(control) {
        const article=control.link.closest('article.post-item');
        const data=articleData(control.link);
        let hn_id=null;
        try {
            const u=new URL(article?.querySelector('a[rel="comment"],.post-meta .comment a')?.href||'',location.href);
            if(u.hostname==='news.ycombinator.com')hn_id=u.searchParams.get('id');
        }catch{}
        return {url:control.url,title:data.title,title_original:data.title_original||data.title,
            summary:data.summary,hn_id,points:metaNumber(article?.querySelector('.post-meta .score')),
            comments:metaNumber(article?.querySelector('.post-meta .comment'))};
    }
    function useScores(items){
        for(const item of items||[])if(item?.url)previewScores.set(item.url,item);
        // Keep a bounded local list so directly reopened known articles do
        // not require sending unrelated browsing URLs to the bookmark API.
        const stored=GM_getValue('blog-bookmarks:reading-known:v1',{});
        const known=stored&&typeof stored==='object'&&!Array.isArray(stored)?stored:{};
        for(const item of items||[])if(item?.url)known[item.url]={source:item.url,at:Date.now()};
        GM_setValue('blog-bookmarks:reading-known:v1',Object.fromEntries(Object.entries(known)
          .filter(([,v])=>v?.source&&Date.now()-v.at<30*86400000)
          .sort((a,b)=>b[1].at-a[1].at).slice(0,800)));
        render();
    }
    function scheduleSnapshot(){
        if(!token||previewTimer)return;
        previewTimer=setTimeout(()=>{
            previewTimer=null;
            previewTask=previewTask.catch(()=>{}).then(async()=>{
                await originalTitleTask?.catch(()=>{});
                const articles=[];
                for(const control of controls.values()){
                    if(observedUrls.has(control.url))continue;
                    try{articles.push(previewArticle(control));}catch{}
                }
                for(let i=0;i<articles.length;i+=50){
                    const batch=articles.slice(i,i+50);
                    try{
                        const response=await request('/preview','POST',{mode:'snapshot',snapshot_id:snapshotId,page_url:location.href,items:batch});
                        batch.forEach(x=>observedUrls.add(x.url));
                        useScores(response.predictions);
                    }catch(error){console.warn('BetaCats observation:',error.message);}
                }
                if(articles.length && pollCount===0)scheduleScorePoll();
            });
        },450);
    }
    function scheduleScorePoll(){
        if(!token||pollCount>=5)return;
        pollCount++;
        setTimeout(async()=>{
            if(pending.size){pollCount--;scheduleScorePoll();return;}
            const articles=[];
            for(const control of controls.values())try{articles.push(previewArticle(control));}catch{}
            for(let i=0;i<articles.length;i+=50)try{
                const response=await request('/preview','POST',{mode:'lookup',items:articles.slice(i,i+50)});
                useScores(response.predictions);
            }catch(error){console.warn('BetaCats score update:',error.message);}
            if(document.visibilityState==='visible')scheduleScorePoll();
        },7000);
    }
    function recordViewed(control){
        if(!token||viewedUrls.has(control.url))return;
        viewedUrls.add(control.url);
        void previewTask.catch(()=>{}).then(()=>request('/preview','POST',{
            mode:'viewed',snapshot_id:snapshotId,items:[{url:control.url}]
        })).catch(error=>console.warn('BetaCats viewed summary:',error.message));
    }
    // 0–100 maps linearly from dark ochre to saturated bright yellow.
    // Increasing HSL lightness toward white washed out high scores in dark
    // mode. RGB components rise linearly without losing yellow saturation.
    // Alpha belongs to each background, not the whole button, preserving text
    // contrast and the distinct saved-state star on dark or light pages.
    function scoreAppearance(value) {
        const score = Number(value);
        if (value == null || !Number.isFinite(score))
            return { background: 'rgba(63, 63, 48, 0.82)', foreground: '#ffffff' };
        const ratio = Math.max(0, Math.min(100, score)) / 100;
        const red = Math.round(70 + 185 * ratio);
        const green = Math.round(52 + 168 * ratio);
        const blue = Math.round(2 + 4 * ratio);
        return {
            background: 'rgba(' + red + ', ' + green + ', ' + blue + ', 0.82)',
            foreground: ratio >= 0.58 ? '#15190e' : '#ffffff'
        };
    }

    function readingAppearance(reading) {
        const english = Number(reading?.english);
        const cjk = Number(reading?.cjk);
        const words = Number.isFinite(english) && english > 0 ? english : 0;
        const chars = Number.isFinite(cjk) && cjk > 0 ? cjk : 0;
        if (!words && !chars) return { label: '長度未知', color: '#30270b', foreground: '#ffffff' };
        // Compare length, not reading time. Mixed-language counts stay separate.
        const ratio = Math.min(1, (words + chars) / 3000);
        return {
            label: [chars ? chars.toLocaleString('en-US') + ' 字' : '', words ? words.toLocaleString('en-US') + ' words' : ''].filter(Boolean).join(' / '),
            color: `hsl(50 ${70 + 30 * ratio}% ${12 + 42 * ratio}%)`,
            foreground: ratio >= .43 ? '#000000' : '#ffffff'
        };
    }

    function render(onlyUrl = null) {
        for (const [link, control] of controls) {
            if (onlyUrl !== null && control.url !== onlyUrl) continue;
            if (!link.isConnected || !control.button.isConnected) {
                control.rail?.remove();
                control.button.remove();
                control.readingBadge?.remove();
                const article=control.article||link.closest('article.post-item');
                if(article && articleControls.get(article)===control){
                    articleControls.delete(article);
                    for(const node of [article,control.title,control.summary])if(node)positionObserver?.unobserve(node);
                    if(control.summary)summaryObserver?.unobserve(control.summary);
                }
                dirtyPositions.delete(control);
                controls.delete(link);
                continue;
            }
            const { button, url } = control;
            const exists = saved.has(url);
            const label = exists ? '★' : '☆';
            // Keep the star in one permanent element. Browser translation can
            // wrap or replace text nodes, so firstChild must never be used to
            // decide whether to insert another star.
            if (control.glyph) {
                if (control.glyph.textContent !== label) control.glyph.textContent = label;
            } else if (!control.scoreBadge && button.textContent !== label) {
                // Existing test harness / legacy controls without a score badge.
                button.textContent = label;
            }
            const insight=previewScores.get(url);
            if (control.readingBadge) {
                const appearance = readingAppearance(insight?.reading);
                if (control.readingBadge.textContent !== appearance.label)
                    control.readingBadge.textContent = appearance.label;
                if(control.lastReadingColor!==appearance.color){
                    control.readingBadge.style.setProperty('--tm-reading-color', appearance.color);
                    control.readingBadge.style.setProperty('--tm-reading-foreground', appearance.foreground);
                    control.lastReadingColor=appearance.color;
                }
            }
            const chip=control.scoreBadge;
            const score = insight && Number.isFinite(Number(insight.publish))
                ? Math.max(0, Math.min(100, Math.round(Number(insight.publish)))) : null;
            const scoreText = score === null ? '…' : String(score);
            if (chip && chip.textContent !== scoreText) chip.textContent = scoreText;
            if (control.lastScore !== score) {
                const appearance = scoreAppearance(score);
                button.style.setProperty('--tm-bookmarks-score-bg', appearance.background);
                button.style.setProperty('--tm-bookmarks-score-fg', appearance.foreground);
                control.lastScore = score;
            }
            const busy=pending.has(url),failed=errors.has(url);
            const state=String(exists)+'|'+busy+'|'+failed;
            if(control.lastState!==state){
                // A native disabled button can interfere with a touch scroll
                // starting on the star. The pending guard rejects duplicate clicks.
                button.setAttribute('aria-disabled',String(busy));
                button.setAttribute('aria-pressed',String(exists));
                button.setAttribute('aria-busy',String(busy));
                if(failed){button.setAttribute('data-bookmarks-error','true');button.setAttribute('aria-invalid','true');}
                else{button.removeAttribute('data-bookmarks-error');button.removeAttribute('aria-invalid');}
                control.lastState=state;
            }
            const hint = failed?'重試全部失敗的收藏操作':busy?'處理中':exists ? '取消收藏' : '加入未讀收藏';
            const details=insight?' · 偏好傾向 收藏'+insight.interest+' 公開'+insight.publish+' 推薦'+insight.recommend+'（'+(insight.basis==='decision-ai'?'AI':'規則')+' 初評，未校準為機率）· '+insight.reason:'';
            if(control.lastTitle!==hint+details){
                button.title=hint+details;
                button.setAttribute('aria-label',hint+(insight?' · 公開傾向'+insight.publish:''));
                control.lastTitle=hint+details;
            }
        }
    }

    // Keep the original mobile placement heuristic, but give the browser
    // ownership of the complete title -> sticky -> bottom motion. Never move
    // the button into body or measure rectangles on a scroll event.
    function updateScreenHeightVariable() {
        const screenHeight = window.screen?.height;
        if (!Number.isFinite(screenHeight) || screenHeight <= 0 ||
            lastScreenHeight === screenHeight) return;
        lastScreenHeight = screenHeight;
        document.documentElement.style.setProperty('--tm-bookmarks-screen-anchor-base',
            `${(screenHeight * 0.12).toFixed(3)}px`);
    }

    function measurePosition(control) {
        const article = control.article||control.link.closest('article.post-item');
        if (!article?.isConnected) return null;
        const rect = article.getBoundingClientRect();
        const titleRect = (control.title||article.querySelector('.post-title'))?.getBoundingClientRect();
        if (!titleRect) return null;
        const summaryRect = (control.summary||article.querySelector('.post-summary'))?.getBoundingClientRect();
        const viewportRight = document.documentElement.clientWidth || window.innerWidth;
        const mobile = window.matchMedia?.('(max-width: 768px) and (orientation: portrait)').matches;
        const oldShift=mobile?(control.contentShift||0):0;
        const shift=mobile?Math.max(0,Math.min(12,rect.left+oldShift-4)):0;
        const padding=mobile?Math.max(0,Math.ceil(rect.right+oldShift-shift-viewportRight+STAR_WIDTH+4)):0;
        const compact=!!article.classList?.contains('auto-open-new-articles-collapsed');
        const docked=compact||!summaryRect||summaryRect.width<=0||summaryRect.height<=0;
        const height=compact?COLLAPSED_STAR_HEIGHT:STAR_HEIGHT;
        const titleTop=Math.max(0,Math.min(titleRect.top-rect.top,rect.bottom-rect.top-height-4));
        return {article,shift,padding,compact,docked,titleTop,
            hidden:rect.bottom<=rect.top,
            left:Math.round(viewportRight-rect.left-oldShift+shift-STAR_WIDTH)};
    }

    function applyPosition(control,layout) {
        if(!layout)return;
        const {article,shift,padding,compact,docked,titleTop,hidden,left}=layout;
        if(shift!==control.contentShift){
            article.style.setProperty('--tm-betacat-content-shift',shift+'px');
            control.contentShift=shift;
        }
        if(padding!==control.contentPadding){
            article.style.setProperty('--tm-betacat-content-padding',padding+'px');
            control.contentPadding=padding;
        }
        if(compact!==control.compact){
            control.button.setAttribute('data-bookmarks-compact',String(compact));
            control.compact=compact;
        }
        if(docked!==control.docked){
            control.rail.setAttribute('data-bookmarks-docked',String(docked));
            control.docked=docked;
        }
        if(hidden!==control.hidden){
            control.rail.hidden=hidden;
            control.hidden=hidden;
        }
        if(left!==control.positionLeft){
            control.rail.style.setProperty('left',left+'px','important');
            control.positionLeft=left;
        }
        const top=Math.round(titleTop);
        if(top!==control.positionTop){
            control.rail.style.setProperty('top',top+'px','important');
            control.positionTop=top;
        }
    }
    function positionControl(control) { applyPosition(control,measurePosition(control)); }

    function schedulePositions(force=false) {
        if(force===true)allPositionsDirty=true;
        if(positionScheduled)return;
        positionScheduled=true;
        requestAnimationFrame(()=>{
            positionScheduled=false;
            const list=allPositionsDirty?[...controls.values()]:[...dirtyPositions];
            allPositionsDirty=false;dirtyPositions.clear();
            // Read every rectangle first; changing one article's layout must
            // not force layout again before measuring the next article.
            const layouts=list.map(control=>[control,measurePosition(control)]);
            for(const [control,layout] of layouts)applyPosition(control,layout);
        });
    }
    function positionChanges(entries) {
        for(const entry of entries){
            const article=entry.target.closest('article.post-item');
            const control=articleControls.get(article);
            if(control)dirtyPositions.add(control);
        }
        if(dirtyPositions.size)schedulePositions();
    }
    function viewportLayoutChanged() {
        updateScreenHeightVariable();
        const width=document.documentElement.clientWidth||window.innerWidth;
        if(width!==lastLayoutWidth){lastLayoutWidth=width;schedulePositions(true);}
    }

    // One fixed retry control, independent of the article positions or scroll.
    function renderRetry(){
        const count=errors.size;
        if(!count&&!bulkRetrying&&!retryButton)return;
        if(!document.body)return;
        if(!retryButton){
            retryButton=document.createElement('button');
            retryButton.type='button';retryButton.id='tm-bookmarks-retry-all';
            retryButton.className=RETRY_CLASS+' notranslate';retryButton.setAttribute('translate','no');
            retryButton.setAttribute('aria-live','polite');
            retryButton.addEventListener('click',()=>void retryAll());
            document.body.appendChild(retryButton);
        }
        retryButton.hidden=!count&&!bulkRetrying;
        retryButton.disabled=bulkRetrying;
        const label=bulkRetrying?'重試中…':'↻ 重試 '+count+' 筆';
        if(retryButton.textContent!==label)retryButton.textContent=label;
        retryButton.title=count?'重試全部失敗的書籤操作（'+count+' 筆）':'正在重試';
        retryButton.setAttribute('aria-label',retryButton.title);
        const topButton=document.querySelector?.('#scrollUp,button.scroll-top');
        const rect=topButton?.getBoundingClientRect?.();
        const viewport=window.visualViewport;
        const width=viewport?.width||document.documentElement.clientWidth||window.innerWidth;
        if(rect?.width>0&&rect.left>width/2){
            retryButton.style.setProperty('right',Math.max(68,width-rect.left+8)+'px','important');
        }
    }
    function clearError(url){if(errors.delete(url))renderRetry();}
    function showError(intent,message){
        errors.set(intent.url,{intent,title:intent.article?.title||intent.url,message:message||'操作失敗'});
        renderRetry();
    }

    function persistIntents(sync=false){
        intentsDirty=false;
        if(!intentStorageKey)return Promise.resolve();
        // Titles are only those explicitly selected on this tab; secrets are
        // never stored in a job. GM storage is isolated from the host page.
        const values=[...intents.values()].map(j=>({
            url:j.url,action:j.action,article:j.article,previous:j.previous||null,
            known:j.known,epoch:j.epoch,tries:j.tries,failed:errors.has(j.url),
            message:errors.get(j.url)?.message||'',retryAt:j.retryAt||0
        }));
        const generation=++intentWriteGeneration;
        const writeSync=()=>{
            try{
                if(!values.length&&typeof GM_deleteValue==='function')GM_deleteValue(intentStorageKey);
                else GM_setValue(intentStorageKey,values);
            }catch(error){console.warn('Bookmark queue storage:',error.message);}
        };
        if(sync || typeof GM==='undefined'||typeof GM.setValue!=='function'){
            writeSync();intentWriteSettled=generation;return Promise.resolve();
        }
        // Tampermonkey's asynchronous storage avoids blocking scrolling on
        // the extension bridge. Serialize writes so a late snapshot cannot
        // overwrite a newer queue; skip superseded snapshots.
        intentWriteChain=intentWriteChain.catch(()=>{}).then(async()=>{
            if(generation!==intentWriteGeneration)return;
            try{
                if(!values.length&&typeof GM.deleteValue==='function')await GM.deleteValue(intentStorageKey);
                else await GM.setValue(intentStorageKey,values);
            }catch(error){if(generation===intentWriteGeneration)writeSync();}
            finally{if(generation===intentWriteGeneration)intentWriteSettled=generation;}
        });
        return intentWriteChain;
    }
    function deferIntentPersistence(){
        intentsDirty=true;
        if(intentPersistenceScheduled)return;
        intentPersistenceScheduled=true;
        blogBookmarksAfterPaint(()=>{
            intentPersistenceScheduled=false;
            if(intentsDirty)persistIntents();
        });
    }
    function completeJob(job,success,message){
        pending.delete(job.url);
        if(success){intents.delete(job.url);clearError(job.url);}
        else showError(job,message);
        render(job.url);deferIntentPersistence();
        job.resolve?.(success);job.resolve=null;job.promise=null;
    }
    function enqueue(job,resetAttempts=false){
        if(job.promise)return job.promise;
        if(resetAttempts){job.tries=0;job.retryAt=0;}
        job.promise=new Promise(resolve=>{job.resolve=resolve;});
        pending.add(job.url);checked.add(job.url);clearError(job.url);
        intents.set(job.url,job);render(job.url);
        if(job.retryAt>Date.now()){
            setTimeout(()=>{job.retryAt=0;workQueue.push(job);drainQueue();},job.retryAt-Date.now());
        }else{workQueue.push(job);drainQueue();}
        deferIntentPersistence();
        return job.promise;
    }
    function drainQueue(){
        while(activeWorkers<MAX_WORKERS&&workQueue.length){
            const job=workQueue.shift();activeWorkers++;
            void performJob(job).finally(()=>{activeWorkers--;drainQueue();});
        }
    }
    async function performJob(job){
        const secret=token;let changed=false;
        try{
            await new Promise(blogBookmarksAfterPaint);
            if(!secret)throw new Error('尚未設定 Bookmarks Token');
            job.tries++;job.retryAt=0;await persistIntents();
            while(intentWriteSettled!==intentWriteGeneration)await intentWriteChain;
            // Do not re-evaluate the star or turn a retried add into a removal.
            // The server add/remove endpoints are idempotent by URL/expected ID.
            if(job.action==='remove'){
                const result=await request('/remove','POST',{url:job.url,expected_id:job.previous?.id||undefined},secret);
                if(secret!==token)throw new Error('Token 已變更，請重試');
                saved.delete(job.url);
                changed=!!(result.deleted||(job.tries>1&&job.previous));if(changed)blogBookmarksBatch.record(job.epoch,-1);
            }else{
                const result=await request('','POST',{...job.article,defer_classification:true},secret);
                if(secret!==token)throw new Error('Token 已變更，請重試');
                const item=result.item||result;
                if(!item?.id)throw Object.assign(new Error('書籤狀態尚未確認'),{retryable:true});
                saved.set(job.url,{id:item.id,status:item.status,tags:item.tags||[]});
                changed=!result.alreadyExists||(job.tries>1&&job.known&&!job.previous);if(changed)blogBookmarksBatch.record(job.epoch,1);
            }
            completeJob(job,true);
            // This telemetry is not part of the write transaction. Never wait
            // for prediction/reading enrichment before acknowledging the star.
            if(changed||job.tries>1)void request('/preview','POST',{mode:'selection',snapshot_id:snapshotId,items:[{url:job.url}],selected:job.action==='add'})
                .catch(error=>console.warn('BetaCats star event:',error.message));
        }catch(error){
            if(error.retryable&&job.tries<MAX_ATTEMPTS&&secret===token){
                const delay=(job.tries===1?1200:3500)+Math.floor(Math.random()*300);
                job.retryAt=Date.now()+delay;persistIntents();
                setTimeout(()=>{job.retryAt=0;workQueue.push(job);drainQueue();},delay);
                return;
            }
            completeJob(job,false,error.message);
        }
    }
    async function retryAll(){
        if(bulkRetrying||!errors.size)return;
        bulkRetrying=true;renderRetry();
        try{await Promise.all([...errors.values()].map(e=>enqueue(e.intent,true)));}
        finally{bulkRetrying=false;renderRetry();}
    }
    function restoreIntents(){
        if(!intentStorageKey)return;
        const list=GM_getValue(intentStorageKey,[]);
        if(!Array.isArray(list))return;
        for(const item of list){
            try{
                const url=normalize(item.url);
                if(!['add','remove'].includes(item.action)||intents.has(url)||item.action==='add'&&normalize(item.article?.url)!==url)continue;
                const job={...item,url,tries:Math.max(0,Number(item.tries)||0),previous:item.previous||null};
                intents.set(url,job);revisions.set(url,(revisions.get(url)||0)+1);
                if(job.previous)saved.set(url,job.previous);
                if(item.failed||!token||job.tries>=MAX_ATTEMPTS){showError(job,item.message||'尚未確認');}
                else enqueue(job);
            }catch{}
        }
        persistIntents();render();
    }
    async function toggleArticle(link) {
        if (!token) return openSettings(link);
        const control=controls.get(link);if(!control)return;
        const key=control.url;
        if(pending.has(key))return;
        if(errors.has(key))return retryAll();
        const previous=saved.get(key)||null;
        // An empty/unchecked star expresses Add. An existing bookmark will
        // be returned by the idempotent POST, never deleted by a status race.
        const action=previous?'remove':'add',known=checked.has(key);
        revisions.set(key,(revisions.get(key)||0)+1);
        return enqueue({url:key,action,article:action==='add'?articleData(link):null,previous,known,
            epoch:blogBookmarksBatch.begin(),tries:0});
    }
    // Opening a title adds it without toggling or changing a saved decision.
    async function saveOpenedArticle(link){
        if(!token)return;
        const article=articleData(link),key=article.url;
        if(saved.has(key)||pending.has(key))return;
        if(errors.has(key)){
            const job=errors.get(key).intent;
            return job.action==='add'?enqueue(job,true):undefined;
        }
        revisions.set(key,(revisions.get(key)||0)+1);
        return enqueue({url:key,action:'add',article,previous:null,known:checked.has(key),epoch:blogBookmarksBatch.begin(),tries:0});
    }
    document.addEventListener('click',event=>{
        const link=event.target?.closest?.('article.post-item .post-title a.post-url');
        if(link?.href&&event.button===0)void saveOpenedArticle(link).catch(error=>console.warn('Bookmark title:',error.message));
    },true);

    function schedulePreload() {
        if (!token||preloadFailures>=3) return;
        clearTimeout(preloadTimer);
        preloadTimer = setTimeout(() => void preload(), preloadFailures?1500*2**(preloadFailures-1):200);
    }
    async function preload() {
        if (!token || preloadTask) return;
        const urls = [...new Set([...controls.values()].map(x => x.url))]
            .filter(url => !checked.has(url) && !pending.has(url));
        if (!urls.length) return;
        const currentToken = token;
        preloadTask = (async () => {
            for (let i = 0; i < urls.length; i += 75) {
                const batch = urls.slice(i, i + 75);
                const versions = new Map(batch.map(url => [url, revisions.get(url) || 0]));
                const images = [...controls.values()]
                    .filter(control => batch.includes(control.url))
                    .map(control => ({
                        url: control.url,
                        image_url: imageUrlForArticle(control.link.closest('article.post-item'))
                    })).filter(item => item.image_url);
                const found = await request('/status', 'POST', { urls: batch, images }, currentToken);
                if (token !== currentToken) return;
                for (const url of batch)
                    if ((revisions.get(url) || 0) === versions.get(url)) checked.add(url);
                for (const item of found)
                    if ((revisions.get(item.url) || 0) === versions.get(item.url))
                        saved.set(item.url, { id: item.id, status: item.status, tags: item.tags || [] });
                render();
            }
        preloadFailures=0;
        })().catch(error => {preloadFailures++;console.warn('Blog Bookmarks preload:', error);})
            .finally(() => { preloadTask = null; });
        await preloadTask;
        if (currentToken === token && [...controls.values()].some(x => !checked.has(x.url)&&!pending.has(x.url)))
            schedulePreload();
    }

    function openSettings(resumeLink = null) {
        if (settingsHost) return;
        const host = document.createElement('div');
        const shadow = host.attachShadow({ mode: 'closed' });
        const style = document.createElement('style');
        style.textContent = 'dialog{box-sizing:border-box;width:min(28rem,calc(100vw - 24px));padding:20px;border:1px solid #9ba6b2;border-radius:12px;background:#fff;color:#18212b;font:16px/1.5 system-ui,sans-serif}dialog::backdrop{background:#0007}h2{margin:0 0 12px;font-size:20px}p{font-size:14px}label{display:block;margin-top:12px}input{box-sizing:border-box;width:100%;min-height:44px;margin-top:5px;padding:8px;border:1px solid #8996a3;border-radius:6px;font:16px system-ui,sans-serif}.actions{display:flex;justify-content:flex-end;gap:10px;margin-top:16px}button{min-height:44px;padding:8px 12px;font:inherit;cursor:pointer}a{color:#1666a7}.error{color:#a21616}';
        const dialog = document.createElement('dialog');
        const heading = document.createElement('h2');
        heading.textContent = 'Blog Bookmarks 設定';
        const guide = document.createElement('p');
        guide.textContent = '在書籤管理後台產生 Token，貼到這裡。分類、公開與推薦都在後台操作。';
        const admin = document.createElement('a');
        admin.href = 'https://christorng.idv.tw/bookmarks/admin/';
        admin.target = '_blank';
        admin.rel = 'noopener noreferrer';
        admin.textContent = '開啟書籤管理後台 ↗';
        const label = document.createElement('label');
        label.textContent = 'Bookmarks Token';
        const input = document.createElement('input');
        input.type = 'password';
        input.autocomplete = 'off';
        input.value = token;
        label.appendChild(input);
        const error = document.createElement('p');
        error.className = 'error';
        const actions = document.createElement('div');
        actions.className = 'actions';
        const cancel = document.createElement('button');
        cancel.textContent = '取消';
        const apply = document.createElement('button');
        apply.textContent = '儲存';
        actions.append(cancel, apply);
        dialog.append(heading, guide, admin, label, error, actions);
        shadow.append(style, dialog);
        document.body.appendChild(host);
        settingsHost = host;
        function close() {
            input.value = '';
            host.remove();
            if (settingsHost === host) settingsHost = null;
        }
        cancel.onclick = close;
        dialog.addEventListener('cancel', event => { event.preventDefault(); close(); });
        apply.onclick = async () => {
            const next = input.value.trim();
            if (!next) { error.textContent = '請輸入 Token'; return; }
            apply.disabled = true;
            try {
                await request('/tags', 'GET', undefined, next);
                token = next;
                GM_setValue(TOKEN_KEY, token);
                saved.clear();
                checked.clear();
                render();
                close();
                schedulePreload();
                scheduleSnapshot();
                if (resumeLink?.isConnected) void toggleArticle(resumeLink);
            } catch (e) {
                error.textContent = e.message;
            } finally { apply.disabled = false; }
        };
        dialog.showModal();
    }

    function scan() {
        let added = 0;
        for (const link of document.querySelectorAll('article.post-item .post-title a.post-url')) {
            if (controls.get(link)?.button.isConnected) continue;
            try { sourceAndTarget(link.href); } catch { continue; }
            const article = link.closest('article.post-item');
            const title = link.closest('.post-title');
            if (!article || !title) continue;
            const button = document.createElement('button');
            button.type = 'button';
            button.className = BUTTON_CLASS + ' notranslate';
            button.setAttribute('translate', 'no');
            const glyph = document.createElement('span');
            glyph.className = 'tm-bookmarks-glyph notranslate';
            glyph.setAttribute('translate', 'no');
            glyph.textContent = '☆';
            const scoreBadge = document.createElement('span');
            scoreBadge.className = 'tm-bookmarks-predict notranslate';
            scoreBadge.setAttribute('translate', 'no');
            scoreBadge.textContent = '…';
            scoreBadge.setAttribute('aria-hidden', 'true');
            button.append(scoreBadge, glyph);
            button.setAttribute('aria-live', 'polite');
            button.addEventListener('click', event => {
                event.preventDefault();
                event.stopImmediatePropagation();
                void toggleArticle(link);
            });
            const rail=document.createElement('div');
            rail.className=RAIL_CLASS+' notranslate';
            rail.setAttribute('translate','no');
            rail.appendChild(button);
            article.appendChild(rail);
            const readingBadge=document.createElement('span');
            readingBadge.className='tm-bookmarks-reading-length notranslate';
            readingBadge.setAttribute('translate','no');
            readingBadge.textContent='長度未知';
            const meta = article.querySelector('.post-meta');
            if (meta) meta.appendChild(readingBadge);
            const previewSummary=article.querySelector('.post-summary');
            const control = { link, article, title, summary:previewSummary, rail, button, glyph, scoreBadge, readingBadge, url: sourceAndTarget(link.href).url };
            controls.set(link, control);articleControls.set(article,control);
            if(previewSummary)summaryObserver?.observe(previewSummary);
            positionObserver?.observe(article);
            positionObserver?.observe(title);
            const summary = article.querySelector('.post-summary');
            if (summary) positionObserver?.observe(summary);
            collapseObserver?.observe(article, { attributes: true, attributeFilter: ['class'] });
            added++;
        }
        render();
        if (added) {
            preloadFailures=0;
            schedulePositions(true);
            schedulePreload();
            scheduleSnapshot();
        }
    }

    function start() {
        const style = document.createElement('style');
        style.textContent = `
            article.post-item { position: relative !important; }
            .${RAIL_CLASS} {
                all: unset !important; position: absolute !important;
                display: block !important; top: 0 !important; bottom: 4px !important;
                left: 0 !important; width: ${STAR_WIDTH}px !important;
                min-height: ${COLLAPSED_STAR_HEIGHT}px !important;
                overflow: visible !important; pointer-events: none !important;
                z-index: 2147483646 !important;
            }
            .${RAIL_CLASS}[hidden] { display: none !important; }
            .${BUTTON_CLASS} {
                all: unset !important; position: sticky !important;
                left: auto !important; top: calc(50vh - 28px) !important;
                top: calc(50dvh - 28px) !important; right: auto !important; bottom: auto !important;
                pointer-events: auto !important;
                z-index: 2147483646 !important;
                display: flex !important; flex-direction: column !important;
                align-items: center !important; justify-content: center !important;
                gap: 0 !important;
                box-sizing: border-box !important; width: 30px !important; height: 56px !important;
                margin: 0 !important; padding: 0 !important;
                border: 1px solid rgba(135,166,194,.7) !important; border-radius: 6px !important;
                font: 600 24px/1 system-ui,sans-serif !important;
                color: #ffffff !important;
                background: rgba(35,45,39,.35) !important;
                overflow: hidden !important;
                opacity: 1 !important;
                text-align: center !important; cursor: pointer !important; touch-action: manipulation !important;
            }
            .${BUTTON_CLASS}[data-bookmarks-compact="true"],
            article.post-item.auto-open-new-articles-collapsed > .${RAIL_CLASS} > .${BUTTON_CLASS} {
                height: 36px !important;
            }
            .${BUTTON_CLASS}[data-bookmarks-compact="true"] > .tm-bookmarks-predict,
            article.post-item.auto-open-new-articles-collapsed > .${RAIL_CLASS} > .${BUTTON_CLASS} > .tm-bookmarks-predict {
                display: none !important;
            }
            @media (max-width: 768px) and (orientation: portrait) {
                .${BUTTON_CLASS} {
                    top: calc(var(--tm-bookmarks-screen-anchor-base, 84px) + 32vh - 28px) !important;
                    top: calc(var(--tm-bookmarks-screen-anchor-base, 84px) + 32dvh - 28px) !important;
                }
            }
            .${RAIL_CLASS}[data-bookmarks-docked="true"] > .${BUTTON_CLASS},
            article.post-item.auto-open-new-articles-collapsed > .${RAIL_CLASS} > .${BUTTON_CLASS} {
                position: relative !important; top: 0 !important;
            }
            .tm-bookmarks-predict, .tm-bookmarks-glyph {
                position: static !important; inset: auto !important;
                transform: none !important; margin: 0 !important; padding: 0 !important;
                box-sizing: border-box !important; display: block !important;
                width: 100% !important; flex-shrink: 0 !important;
                border: 0 !important;
                text-align: center !important;
                white-space: nowrap !important; pointer-events: none !important;
                opacity: 1 !important;
            }
            .tm-bookmarks-predict {
                height: 20px !important; line-height: 20px !important;
                font: 700 12px/20px system-ui,sans-serif !important;
                font-variant-numeric: tabular-nums !important;
                color: var(--tm-bookmarks-score-fg, #ffffff) !important;
                -webkit-text-fill-color: var(--tm-bookmarks-score-fg, #ffffff) !important;
                color-scheme: only light !important;
                background: var(--tm-bookmarks-score-bg, rgba(63,63,48,.82)) !important;
            }
            .tm-bookmarks-glyph {
                height: 34px !important; line-height: 34px !important;
                font: 600 24px/34px system-ui,sans-serif !important;
                color: #b9f4c9 !important;
                background: rgba(37,68,50,.80) !important;
            }
            .${BUTTON_CLASS}[aria-pressed="true"] .tm-bookmarks-glyph {
                background: rgba(20,166,79,.84) !important;
                color: #ffffff !important;
            }
            .${BUTTON_CLASS}:hover, .${BUTTON_CLASS}:focus-visible {
                opacity: 1 !important; outline: 2px solid #3777b7 !important;
            }
            .${BUTTON_CLASS}[aria-disabled="true"] { cursor: default !important; }
            .${BUTTON_CLASS}[aria-pressed="true"] {
                border-color: rgba(48,206,106,.92) !important;
                opacity: 1 !important;
            }
            .${BUTTON_CLASS}[aria-busy="true"] {
                border-color: #30ce6a !important;
                outline: 2px solid #30ce6a !important;
                outline-offset: 0 !important;
                opacity: 1 !important;
            }
            .${BUTTON_CLASS}[data-bookmarks-error="true"] {
                border: 2px solid #d21d2b !important; outline: 2px solid #d21d2b !important;
                outline-offset: 0 !important; box-shadow: 0 0 0 1px #fff !important;
                opacity: 1 !important;
            }
            article.post-item .post-meta .tm-bookmarks-reading-length {
                display: inline !important; margin-inline-start: .4em !important;
                padding: 1px 3px !important; border-radius: 4px !important;
                font-size: inherit !important; font-weight: 700 !important;
                color: var(--tm-reading-foreground, #ffffff) !important;
                -webkit-text-fill-color: var(--tm-reading-foreground, #ffffff) !important;
                background-color: var(--tm-reading-color, #30270b) !important;
                color-scheme: only light !important; opacity: 1 !important;
                white-space: nowrap !important; font-variant-numeric: tabular-nums !important;
            }
            .${RETRY_CLASS} {
                all:unset!important;position:fixed!important;right:68px!important;bottom:max(16px,env(safe-area-inset-bottom))!important;
                z-index:2147483647!important;box-sizing:border-box!important;display:flex!important;align-items:center!important;
                min-height:36px!important;max-width:calc(100vw - 145px)!important;padding:6px 10px!important;
                font:600 13px/1.2 system-ui,sans-serif!important;color:#fff!important;background:#9e2934!important;
                border:1px solid #ffb0a1!important;border-radius:6px!important;cursor:pointer!important;touch-action:manipulation!important;
                box-shadow:0 2px 5px #0004!important;white-space:nowrap!important;
            }
            .${RETRY_CLASS}[hidden]{display:none!important}
            .${RETRY_CLASS}:disabled{opacity:.8!important}
            .${RETRY_CLASS}:focus-visible{outline:2px solid white!important}
        `;
        document.head.appendChild(style);
        updateScreenHeightVariable();
        lastLayoutWidth=document.documentElement.clientWidth||window.innerWidth;
        positionObserver = typeof ResizeObserver === 'function'
            ? new ResizeObserver(positionChanges) : null;
        collapseObserver = new MutationObserver(positionChanges);
        summaryObserver=typeof IntersectionObserver==='function'
            ?new IntersectionObserver(entries=>{
                for(const entry of entries){
                    if(!entry.isIntersecting||entry.intersectionRatio<.35)continue;
                    const summary=entry.target,article=summary.closest('article.post-item');
                    if(!article||article.classList.contains('auto-open-new-articles-collapsed'))continue;
                    const control=articleControls.get(article);
                    if(!control||viewedUrls.has(control.url))continue;
                    setTimeout(()=>{
                        if(!summary.isConnected||article.classList.contains('auto-open-new-articles-collapsed'))return;
                        const rect=summary.getBoundingClientRect(),h=window.visualViewport?.height||innerHeight;
                        if(rect.height>0&&rect.bottom>h*.15&&rect.top<h*.85)recordViewed(control);
                    },1600);
                }
            },{threshold:[.35]}):null;
        window.addEventListener('resize', viewportLayoutChanged, { passive: true });
        window.addEventListener('orientationchange', () => {
            updateScreenHeightVariable();schedulePositions(true);
        }, { passive: true });
        window.visualViewport?.addEventListener('resize', viewportLayoutChanged, { passive: true });
        // Preserve outstanding intent even if the tab navigates before the
        // first paint. Ordinary clicks never call synchronous GM storage.
        window.addEventListener('pagehide',()=>{if(intentsDirty||intentWriteSettled!==intentWriteGeneration)void persistIntents(true);});
        document.addEventListener('visibilitychange',()=>{
            if(document.visibilityState==='hidden'&&(intentsDirty||intentWriteSettled!==intentWriteGeneration))void persistIntents(true);
        });
        captureOriginalTitles();
        scan();
        restoreIntents();
        if (location.hash === '#blog-bookmarks-settings') openSettings();
        const observer = new MutationObserver(records => {
            if (!touchesArticleLinks(records)||scanScheduled) return;
            scanScheduled = true;
            requestAnimationFrame(() => { scanScheduled = false; scan(); });
        });
        observer.observe(document.body, { childList: true, subtree: true });
    }

    // Start before document-end/Edge Translate. Keep collecting new article
    // nodes if the listing updates, without making any further page requests.
    function touchesArticleLinks(records){
        const selector='article.post-item,.post-title a.post-url';
        for(const record of records){
            if(record.target?.closest?.('.post-title a.post-url')||record.target?.parentElement?.closest?.('.post-title a.post-url'))return true;
            for(const node of [...(record.addedNodes||[]),...(record.removedNodes||[])])
                if(node.matches?.(selector)||node.querySelector?.(selector))return true;
        }
        return false;
    }
    let titleCaptureQueued=false;
    const originalTitleObserver = new MutationObserver(records=>{
        if(titleCaptureQueued||!touchesArticleLinks(records))return;
        titleCaptureQueued=true;requestAnimationFrame(()=>{titleCaptureQueued=false;captureOriginalTitles();});
    });
    originalTitleObserver.observe(document, { childList: true, subtree: true, characterData: true });
    captureOriginalTitles();
    void loadOriginalTitles();

    GM_registerMenuCommand('Blog Bookmarks 設定', () => openSettings());
    // Browser menu only: these are navigation links, not authentication checks.
    for (const [label, path] of [
        ['Blog 後台總覽', '/bookmarks/admin/hub/'],
        ['開啟書籤管理', '/bookmarks/admin/'],
        ['快速處理', '/bookmarks/admin/quick/'],
        ['摘要修復', '/bookmarks/admin/repair/'],
        ['分流', '/bookmarks/admin/triage/'],
        ['隨筆編輯', '/notes/editor/'],
        ['文章郵件管理', '/notes/editor/newsletter/'],
        ['草稿預覽', '/drafts/']
    ]) {
        GM_registerMenuCommand(label, () =>
            window.open('https://christorng.idv.tw' + path, '_blank', 'noopener,noreferrer'));
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
    else start();
})();

// BEGIN BETACAT_READING
(function () {
    'use strict';
    if (new URL(location.href).hostname !== 'hackernews.betacat.io') return;
    const STORAGE_PREFIX = 'autoOpenNewArticles:lastSeen';
    const STAR_CLASS = 'auto-open-new-articles-star';
    const SEEN_CLASS = 'auto-open-new-articles-seen';
    const COLLAPSED_CLASS = 'auto-open-new-articles-collapsed';
    const MANAGED_CLASS = 'auto-open-new-articles-managed';
    const ITEM_TOGGLE_CLASS = 'auto-open-new-articles-item-toggle';
    const ALL_TOGGLE_ID = 'auto-open-new-articles-all-toggle';
    const DATE_NAV_CLASS = 'auto-open-new-articles-date-nav';
    const UPDATE_TIME_CLASS = 'auto-open-new-articles-update-time';
    const BATCH_COUNT_CLASS = 'auto-open-new-articles-bookmark-batch-count';
    const POPULARITY_CLASS = 'auto-open-new-articles-popularity';
    const POPULARITY_HOT_CLASS = 'auto-open-new-articles-popularity-hot';
    const LATEST_LOAD_HISTORY_KEY = 'autoOpenNewArticles:hackerNewsSummary:verifiedLatestLoads';
    const NAV_OWNER_ATTR = 'data-blog-bookmarks-date-nav-owner';
    const SNAPSHOT_KEY = LATEST_LOAD_HISTORY_KEY + ':' + new URL(location.href).pathname;
    let documentLoadHistory;
    const PAGE_LOADED_AT = Date.now();
    const STYLE_ID = 'auto-open-new-articles-style';

    function ensureStyles() {
        const previousStyle = document.getElementById(STYLE_ID);
        if (previousStyle) previousStyle.remove();
        const style = document.createElement('style');
        style.id = STYLE_ID;
        style.textContent = `
            .${STAR_CLASS} {
                color: #f5c842;
                font-weight: 700;
                margin-right: 0.35em;
                text-shadow: 0 0 1px rgba(0, 0, 0, 0.25);
            }
            .${SEEN_CLASS} > .post-title a {
                opacity: 0.68 !important;
            }
            article.post-item .post-meta .${POPULARITY_CLASS} {
                display: inline !important;
                padding: 1px 3px !important;
                border-radius: 4px !important;
                background-color: #30270b !important;
                color: var(--tm-popularity-foreground, #ffffff) !important;
                -webkit-text-fill-color: var(--tm-popularity-foreground, #ffffff) !important;
                color-scheme: only light !important;
                font-weight: 800 !important;
                font-variant-numeric: tabular-nums !important;
                text-shadow: none !important;
                opacity: 1 !important;
                box-decoration-break: clone !important;
                -webkit-box-decoration-break: clone !important;
            }
            article.post-item .post-meta .${POPULARITY_CLASS}.${POPULARITY_HOT_CLASS} {
                background-color: var(--tm-popularity-color, #30270b) !important;
            }
            article.post-item .post-meta .score > i,
            article.post-item .post-meta .comment a > i {
                opacity: 1 !important;
                filter: contrast(1.1) !important;
            }
            article.post-item .post-meta .comment a > i {
                color: #5687aa !important;
            }
            .${COLLAPSED_CLASS} > :not(.post-title):not(.${ITEM_TOGGLE_CLASS}):not(.tm-blog-bookmarks-save):not(.tm-bookmarks-star-rail) {
                /* Keep the original text in layout/DOM for native Edge translation.
                   A zero-height clipped box is not display:none or visibility:hidden. */
                display: block !important;
                height: 0 !important; min-height: 0 !important; max-height: 0 !important;
                overflow: hidden !important;
                padding-block: 0 !important; margin-block: 0 !important;
                border-block-width: 0 !important; pointer-events: none !important;
            }
            .${MANAGED_CLASS} {
                position: relative !important;
                padding-left: 30px !important;
            }
            .${ITEM_TOGGLE_CLASS} {
                position: absolute !important;
                left: 0 !important;
                top: 20px !important;
                width: 24px !important;
                height: 24px !important;
                margin: 0 !important;
                padding: 0 !important;
                border: 1px solid #888 !important;
                border-radius: 4px !important;
                background: #333 !important;
                color: #fff !important;
                line-height: 22px !important;
                text-align: center !important;
                cursor: pointer !important;
            }
            article.post-item.${MANAGED_CLASS} { padding-left: 0 !important; }
            article.post-item.${MANAGED_CLASS} > .post-title {
                position: relative !important;
                display: block !important;
                padding-left: 0 !important;
                box-sizing: border-box !important;
            }
            /* The site/translator may set title links to block or flex.
               Force ordinary inline text flow so later lines use the whole width. */
            article.post-item > .post-title a,
            article.post-item > .post-title > font,
            article.post-item > .post-title > span {
                display: inline !important;
                float: none !important; clear: none !important;
                white-space: normal !important;
            }
            article.post-item > .post-title > .${ITEM_TOGGLE_CLASS},
            article.post-item > .post-title h3 > .${ITEM_TOGGLE_CLASS} {
                position: static !important;
                display: inline-block !important;
                float: none !important; clear: none !important;
                transform: none !important;
                width: 26px !important;
                height: 26px !important;
                line-height: 24px !important;
                font-size: 16px !important;
                vertical-align: middle !important;
                margin: 0 5px 0 0 !important;
                box-sizing: border-box !important;
            }
            @media (max-width: 768px) and (orientation: portrait) {
                article.post-item {
                    left: calc(0px - var(--tm-betacat-content-shift, 0px)) !important;
                    padding-right: var(--tm-betacat-content-padding, 0px) !important;
                    box-sizing: border-box !important;
                }
                article.post-item.${COLLAPSED_CLASS} > .post-title {
                    padding-right: 0 !important;
                }
            }
            article.post-item.${COLLAPSED_CLASS} {
                /* Compact star is 36px high; retain its 4px bottom clearance. */
                min-height: 40px !important;
                margin-block: 2px !important;
                padding-block: 2px !important;
                box-sizing: border-box !important;
            }
            article.post-item.${COLLAPSED_CLASS} > .post-title,
            article.post-item.${COLLAPSED_CLASS} > .post-title h3 {
                margin-block: 0 !important;
                padding-block: 0 !important;
                /* Match the article's ordinary body text, not the root rem size. */
                font-size: inherit !important;
                line-height: 1.4 !important;
            }
            article.post-item.${COLLAPSED_CLASS} > .post-title a {
                font-size: inherit !important;
                line-height: inherit !important;
            }
            /* Reserve the toggle column for every wrapped title line. Leave
               expanded titles in their original inline flow. */
            article.post-item.${COLLAPSED_CLASS} > .post-title h3,
            article.post-item.${COLLAPSED_CLASS} > .post-title:has(> .${ITEM_TOGGLE_CLASS}) {
                display: block !important;
                position: relative !important;
                box-sizing: border-box !important;
                min-height: 26px !important;
                padding-left: 31px !important;
                padding-block: 3px !important;
                overflow-wrap: anywhere !important;
            }
            article.post-item.${COLLAPSED_CLASS} > .post-title > .${ITEM_TOGGLE_CLASS},
            article.post-item.${COLLAPSED_CLASS} > .post-title h3 > .${ITEM_TOGGLE_CLASS} {
                position: absolute !important;
                top: 0 !important;
                left: 0 !important;
                margin: 0 !important;
            }
            @media (min-width: 769px), (orientation: landscape) {
                article.post-item.${COLLAPSED_CLASS} > .post-title { padding-right: 30px !important; }
            }
            .day-nav > a.newer, .day-nav > a.older {
                display: none !important;
            }
            html[data-blog-bookmarks-custom-pager] .day-pager {
                display: none !important;
            }
            .${DATE_NAV_CLASS} {
                display: grid !important;
                grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr) !important;
                align-items: center !important;
                gap: 4px !important;
                margin: 12px 0 !important;
                font-weight: 700 !important;
            }
            .${DATE_NAV_CLASS} a,
            .${DATE_NAV_CLASS} span {
                display: inline-flex !important;
                align-items: center !important;
                min-height: 44px !important;
                padding: 0 8px !important;
                font-size: 18px !important;
                white-space: nowrap !important;
            }
            .${DATE_NAV_CLASS} > :first-child { justify-self: start !important; }
            .${DATE_NAV_CLASS} > :nth-child(3) { justify-self: end !important; }
            .${DATE_NAV_CLASS} > .${UPDATE_TIME_CLASS} {
                grid-row: 2 !important;
                min-width: 0 !important;
                min-height: 0 !important;
                padding: 0 2px !important;
                margin: 0 !important;
                font-size: 11px !important;
                font-weight: 400 !important;
                font-variant-numeric: tabular-nums !important;
                line-height: 1.2 !important;
                white-space: nowrap !important;
                opacity: 0.75 !important;
                pointer-events: none !important;
            }
            .${DATE_NAV_CLASS} > .${UPDATE_TIME_CLASS}.previous {
                grid-column: 1 !important;
                justify-self: start !important;
            }
            .${DATE_NAV_CLASS} > .${UPDATE_TIME_CLASS}.current {
                grid-column: 2 !important;
                justify-self: center !important;
            }
            .${DATE_NAV_CLASS} > .${BATCH_COUNT_CLASS} {
                grid-row: 2 !important;
                grid-column: 3 !important;
                justify-self: end !important;
                min-width: 0 !important;
                margin: 0 !important;
                padding: 0 2px !important;
                font-size: 11px !important;
                font-weight: 600 !important;
                line-height: 1.2 !important;
                color: #4caf50 !important;
                font-variant-numeric: tabular-nums !important;
                white-space: nowrap !important;
                pointer-events: none !important;
            }
            .${DATE_NAV_CLASS} .disabled {
                opacity: 0.35 !important;
                cursor: default !important;
            }
        `;
        document.head.appendChild(style);
    }

    function saveSeenIds(storageKey, articles, seenIds) {
        const updatedIds = Array.from(new Set([
            ...articles.map((article) => article.id),
            ...seenIds
        ])).slice(0, 2000);
        GM_setValue(storageKey, updatedIds);
        return new Set(updatedIds);
    }

    function applyCollapseControlStyle(button) {
        const styles = {
            appearance: 'none', position: 'fixed', top: 'auto', right: 'auto', bottom: '16px',
            left: Math.ceil(72 / Math.min(1, window.visualViewport?.scale || 1)) + 'px', display: 'inline-flex', 'align-items': 'center', 'justify-content': 'center',
            'box-sizing': 'border-box', width: '44px', 'min-width': '44px', 'max-width': '44px', height: '34px',
            'min-height': '34px', 'max-height': '34px', margin: '0', opacity: '0.5', padding: '0', border: '0',
            'border-radius': '6px', 'font-family': 'system-ui, sans-serif', 'font-size': '15px', 'line-height': '1',
            'text-align': 'center', 'text-transform': 'none', 'white-space': 'nowrap', cursor: 'move',
            'user-select': 'none', 'touch-action': 'none', 'box-shadow': '0 2px 6px rgba(0, 0, 0, 0.25)',
            'z-index': '2147483647'
        };
        Object.entries(styles).forEach(([property, value]) => button.style.setProperty(property, value, 'important'));
    }

    function makeFloatingControlDraggable(button) {
        let dragging = false;
        let moved = false;
        let startX;
        let startY;
        let offsetX;
        let offsetY;
        const point = (event) => event.touches ? event.touches[0] : event;

        const start = (event) => {
            const current = point(event);
            dragging = true;
            moved = false;
            startX = current.clientX;
            startY = current.clientY;
            offsetX = startX - button.offsetLeft;
            offsetY = startY - button.offsetTop;
        };
        const drag = (event) => {
            if (!dragging) return;
            const current = point(event);
            if (!moved && Math.abs(current.clientX - startX) < 3 && Math.abs(current.clientY - startY) < 3) return;
            moved = true;
            event.preventDefault();
            const maxX = Math.max(document.documentElement.clientWidth, window.innerWidth) - button.offsetWidth;
            const maxY = Math.max(document.documentElement.clientHeight, window.innerHeight) - button.offsetHeight;
            button.style.setProperty('left', `${Math.min(Math.max(current.clientX - offsetX, 0), maxX)}px`, 'important');
            button.style.setProperty('top', `${Math.min(Math.max(current.clientY - offsetY, 0), maxY)}px`, 'important');
            button.style.setProperty('right', 'auto', 'important');
            button.style.setProperty('bottom', 'auto', 'important');
        };
        const end = () => { dragging = false; };
        button.addEventListener('mousedown', start);
        button.addEventListener('touchstart', start);
        document.addEventListener('mousemove', drag);
        document.addEventListener('touchmove', drag);
        document.addEventListener('mouseup', end);
        document.addEventListener('touchend', end);
        return () => {
            const wasMoved = moved;
            moved = false;
            return wasMoved;
        };
    }

    function setArticleCollapsed(article, collapsed) {
        const button = article.querySelector(`.${ITEM_TOGGLE_CLASS}`);
        article.classList.toggle(COLLAPSED_CLASS, collapsed);
        article.classList.toggle(SEEN_CLASS, collapsed);
        if (button) {
            button.textContent = collapsed ? '▶' : '▼';
            button.title = collapsed ? 'Expand this item' : 'Collapse this item';
            button.setAttribute('aria-label', button.title);
            button.setAttribute('aria-expanded', String(!collapsed));
        }
    }

    function addArticleToggle(article, initiallyCollapsed) {
        article.classList.add(MANAGED_CLASS);
        const button = document.createElement('button');
        button.type = 'button';
        button.className = ITEM_TOGGLE_CLASS;
        button.setAttribute('translate', 'no');
        button.addEventListener('click', () => {
            setArticleCollapsed(article, !article.classList.contains(COLLAPSED_CLASS));
        });
        if (article.matches('article.post-item')) {
            const title = article.querySelector(':scope > .post-title');
            // BetaCat renders div.post-title > h3 > a.post-url. Inserting
            // beside the h3 creates a separate line even with inline CSS.
            const heading = title?.querySelector('h3') || title;
            if (heading) heading.insertBefore(button, heading.firstChild);
            else article.insertBefore(button, article.firstChild);
        } else {
            article.insertBefore(button, article.firstChild);
        }
        setArticleCollapsed(article, initiallyCollapsed);
    }

    function getAvailableDates() {
        return Array.from(document.querySelectorAll('#daily-links-menu a[href*="/daily/"]'))
            .map((link) => {
                try {
                    return new URL(link.href, window.location.href).pathname.match(/^\/daily\/(\d{4}-\d{2}-\d{2})\/?$/)?.[1];
                } catch (error) {
                    return null;
                }
            })
            .filter(Boolean)
            .filter((date, index, dates) => dates.indexOf(date) === index)
            .sort();
    }

    // Native pager links are generated from every published archive date,
    // whereas the dropdown only contains the latest seven. Native directions
    // follow reading order: rel=next is older, rel=prev is newer.
    function getNativeDateNeighbors() {
        const pager = document.querySelector('.day-pager');
        const legacy = document.querySelector('.day-nav');
        if (!pager && !legacy) return null;
        const older = pager ? pager.querySelector('a[rel="next"]') : legacy.querySelector('a.older');
        const newer = pager ? pager.querySelector('a[rel="prev"]') : legacy.querySelector('a.newer');
        function read(link) {
            if (!link) return null;
            try {
                const url = new URL(link.href, window.location.href);
                if (url.origin !== new URL(window.location.href).origin) return null;
                const date = url.pathname.match(/^\/daily\/(\d{4}-\d{2}-\d{2})\/?$/)?.[1];
                if (date) return { date, href: url.pathname + url.search + url.hash };
                if (url.pathname === '/') return { date: null, href: url.pathname + url.search + url.hash };
            } catch {}
            return null;
        }
        // An empty legacy wrapper is not evidence that there are no neighbors.
        if (!pager && !older && !newer) return null;
        return { older: read(older), newer: read(newer) };
    }

    function formatShortDate(dateText) {
        return dateText.slice(5);
    }

    function createDateControl(dateText, direction, href) {
        if (!dateText) {
            const disabled = document.createElement('span');
            disabled.className = 'disabled';
            disabled.textContent = direction === 'previous' ? '‹' : '›';
            disabled.setAttribute('aria-disabled', 'true');
            return disabled;
        }

        const control = document.createElement('a');
        control.href = href || `/daily/${dateText}`;
        control.textContent = direction === 'previous'
            ? `‹ ${formatShortDate(dateText)}`
            : `${formatShortDate(dateText)} ›`;
        control.title = direction === 'previous' ? 'Previous available day' : 'Next available day';
        return control;
    }

    function createLatestControl(href) {
        const control = document.createElement('a');
        control.href = href || '/';
        control.textContent = '最新消息 ›';
        control.title = 'Open latest articles';
        return control;
    }

    function latestSignature(articles) {
        return JSON.stringify(articles.map(({ id, link }) => [
            id,
            link.querySelector('.last-updated[data-submitted]')?.getAttribute('data-submitted') || '',
            link.querySelector('.post-meta .score span')?.textContent?.trim() || '',
            link.querySelector('.post-meta .comment a span')?.textContent?.trim() || ''
        ]).sort((a, b) => a[0].localeCompare(b[0])));
    }

    function getLatestSnapshots() {
        try {
            const stored = JSON.parse(sessionStorage.getItem(SNAPSHOT_KEY) || '[]');
            if (Array.isArray(stored)) return stored;
        } catch (_) {}
        return [];
    }

    function recordVerifiedLatestLoad(signature, receivedAt, snapshots) {
        const current = new Date(receivedAt).toISOString();
        const saved = GM_getValue(LATEST_LOAD_HISTORY_KEY, null);
        const lastLoad = saved && typeof saved.current === 'string' && Number.isFinite(Date.parse(saved.current))
            ? new Date(saved.current).toISOString()
            : null;
        documentLoadHistory = current === lastLoad
            ? { current, previous: saved.previous || null }
            : { current, previous: lastLoad };
        if (current !== lastLoad) GM_setValue(LATEST_LOAD_HISTORY_KEY, documentLoadHistory);
        try {
            sessionStorage.setItem(SNAPSHOT_KEY, JSON.stringify([
                { signature, history: documentLoadHistory },
                ...snapshots.filter(item => item.signature !== signature)
            ].slice(0, 12)));
        } catch (_) {}
        return documentLoadHistory;
    }

    function latestNavigationTiming() {
        const perf = window.performance;
        return { nav: perf?.getEntriesByType?.('navigation')?.[0], origin: perf?.timeOrigin };
    }

    function recordLatestBrowserLoad(articles) {
        if (documentLoadHistory) return documentLoadHistory;
        const { nav, origin } = latestNavigationTiming();
        const signature = latestSignature(articles);
        const snapshots = getLatestSnapshots();
        const networkConfirmed = nav && nav.transferSize > 0 && !nav.workerStart
            && (!nav.responseStatus || (nav.responseStatus >= 200 && nav.responseStatus < 400))
            && Number.isFinite(origin) && Number.isFinite(nav.responseEnd) && nav.responseEnd > 0;
        if (networkConfirmed)
            return recordVerifiedLatestLoad(signature, origin + nav.responseEnd, snapshots);
        documentLoadHistory = snapshots.find(item => item.signature === signature)?.history
            || { current: null, previous: null };
        return documentLoadHistory;
    }

    // Edge may omit navigation transfer metrics even for a manual reload.
    // Reuse the existing cache-bypassing title fetch, but only certify the
    // visible listing if its IDs, submission times and counts match that response.
    // Never re-date a known cached snapshot just because its tab is restored.
    function verifyAmbiguousLatestLoad(articles, onVerified) {
        const { nav, origin } = latestNavigationTiming();
        if (nav?.transferSize > 0 && !nav.workerStart
            && (!nav.responseStatus || (nav.responseStatus >= 200 && nav.responseStatus < 400))
            && Number.isFinite(origin) && Number.isFinite(nav.responseEnd) && nav.responseEnd > 0) return;
        if (document.wasDiscarded || nav?.type === 'back_forward') return;
        if (nav?.type !== 'reload' && (documentLoadHistory?.current || getLatestSnapshots().length)) return;
        if (typeof blogBookmarksBetaCatPageTask === 'undefined' || !blogBookmarksBetaCatPageTask) return;
        const signature = latestSignature(articles);
        blogBookmarksBetaCatPageTask.then(result => {
            if (!result || !Number.isFinite(result.receivedAt)) return;
            const remoteArticles = collectHackerNewsArticles(result.doc);
            if (!remoteArticles.length || latestSignature(remoteArticles) !== signature
                || latestSignature(articles) !== signature) return;
            const history = recordVerifiedLatestLoad(signature, result.receivedAt, getLatestSnapshots());
            onVerified(history);
        }).catch(() => {});
    }

    function formatUpdateTime(timestamp) {
        if (!timestamp) {
            return '—';
        }
        const date = new Date(timestamp);
        const today = new Date();
        const time = `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
        const isToday = date.getFullYear() === today.getFullYear()
            && date.getMonth() === today.getMonth()
            && date.getDate() === today.getDate();
        return isToday ? time : `${date.getMonth() + 1}/${date.getDate()} ${time}`;
    }

    function addUpdateTime(navigation, kind, timestamp) {
        const label = document.createElement('time');
        label.className = `${UPDATE_TIME_CLASS} ${kind}`;
        label.textContent = formatUpdateTime(timestamp);
        label.title = kind === 'previous' ? 'Previous verified server retrieval of Latest' : 'Verified server retrieval of this Latest page';
        if (timestamp) {
            label.setAttribute('datetime', timestamp);
        }
        navigation.appendChild(label);
    }

    function createDateNavigation(displayedDate, availableDates, updateHistory, nativeNeighbors) {
        // The home page is a live Latest view, not the newest dated archive.
        const isLatest = displayedDate === null;
        const currentIndex = isLatest ? availableDates.length : availableDates.indexOf(displayedDate);
        if (!nativeNeighbors && (availableDates.length === 0 || currentIndex === -1)) {
            return null;
        }

        const navigation = document.createElement('nav');
        navigation.className = DATE_NAV_CLASS + ' notranslate';
        navigation.setAttribute('translate', 'no');
        navigation.setAttribute('aria-label', 'Hacker News Summary date navigation');

        const previous = nativeNeighbors
            ? createDateControl(nativeNeighbors.older?.date, 'previous', nativeNeighbors.older?.href)
            : createDateControl(availableDates[currentIndex - 1], 'previous');
        const current = document.createElement('a');
        current.href = isLatest ? '/' : `/daily/${displayedDate}`;
        current.textContent = isLatest ? '最新消息' : formatShortDate(displayedDate);
        current.title = isLatest ? 'Open latest articles' : 'Open this daily archive';
        const next = isLatest
            ? createDateControl(null, 'next')
            : nativeNeighbors
                ? nativeNeighbors.newer && !nativeNeighbors.newer.date
                    ? createLatestControl(nativeNeighbors.newer.href)
                    : createDateControl(nativeNeighbors.newer?.date, 'next', nativeNeighbors.newer?.href)
                : currentIndex === availableDates.length - 1
                    ? createLatestControl()
                    : createDateControl(availableDates[currentIndex + 1], 'next');
        navigation.append(previous, current, next);
        if (isLatest && updateHistory) {
            addUpdateTime(navigation, 'previous', updateHistory.previous);
            addUpdateTime(navigation, 'current', updateHistory.current);
        }
        return navigation;
    }

    function addDateNavigation(articles, displayedDate) {
        const availableDates = getAvailableDates();
        const nativeNeighbors = getNativeDateNeighbors();
        let first = articles[0].link;
        let last = articles[articles.length - 1].link;
        const updateHistory = displayedDate === null ? recordLatestBrowserLoad(articles) : null;
        const topNavigation = createDateNavigation(displayedDate, availableDates, updateHistory, nativeNeighbors);
        const bottomNavigation = createDateNavigation(displayedDate, availableDates, updateHistory, nativeNeighbors);
        if (!topNavigation || !bottomNavigation || !first.parentNode || !last.parentNode) {
            return;
        }
        // Remove old standalone-script navigation or copies from a restored DOM.
        document.querySelectorAll(`.${DATE_NAV_CLASS}`).forEach(nav => nav.remove());
        topNavigation.setAttribute('data-betacat-nav-position', 'top');
        bottomNavigation.setAttribute('data-betacat-nav-position', 'bottom');
        first.parentNode.insertBefore(topNavigation, first);
        last.insertAdjacentElement('afterend', bottomNavigation);
        document.documentElement.setAttribute('data-blog-bookmarks-custom-pager', 'true');
        const articleParent = first.parentNode;
        // Only the upper pager shows the last completed batch. The Latest
        // pager already has a free right-hand cell beside its retrieval times.
        const batchCount = document.createElement('output');
        batchCount.className = BATCH_COUNT_CLASS + ' notranslate';
        batchCount.setAttribute('translate', 'no');
        batchCount.title = '上次回頂端以來新增的書籤數（扣除取消）';
        batchCount.setAttribute('aria-label', batchCount.title);
        const renderBatchCount = () => {
            const count = blogBookmarksBatch.last();
            if (count === null) return;
            const label = '★' + count;
            if (batchCount.textContent !== label) batchCount.textContent = label;
            if (batchCount.parentNode !== topNavigation) topNavigation.appendChild(batchCount);
        };
        blogBookmarksBatch.onChange = renderBatchCount;
        window.addEventListener?.('pageshow', renderBatchCount);
        renderBatchCount();
        if (displayedDate === null) verifyAmbiguousLatestLoad(articles, history => {
            for (const nav of [topNavigation, bottomNavigation]) {
                nav.querySelectorAll(`.${UPDATE_TIME_CLASS}`).forEach(label => label.remove());
                addUpdateTime(nav, 'previous', history.previous);
                addUpdateTime(nav, 'current', history.current);
            }
        });

        // Keep canonical controls even if a translator clones children in-place.
        const canonicalLinks = new Map([topNavigation, bottomNavigation].map(nav => [nav, Array.from(nav.children).slice(0, 3)]));
        // Translation/legacy scripts may clone or move the controls. Keep precisely one
        // at each end, without recomputing the acquisition time.
        function reconcileNavigation() {
            const ordered = Array.from(articleParent.children).filter(node => node.matches?.('article.post-item') && !node.classList.contains('ad'));
            if (!ordered.length) return;
            first = ordered[0];
            last = ordered[ordered.length - 1];
            if (!first.isConnected || !last.isConnected) return;
            document.querySelectorAll(`.${DATE_NAV_CLASS}`).forEach(nav => {
                if (nav !== topNavigation && nav !== bottomNavigation) nav.remove();
            });
            for (const [nav, links] of canonicalLinks) {
                const timeKinds = new Set();
                for (const child of Array.from(nav.children)) {
                    if (links.includes(child) || (nav === topNavigation && child === batchCount)) continue;
                    const kind = child.classList.contains('previous') ? 'previous' : child.classList.contains('current') ? 'current' : null;
                    if (child.classList.contains(UPDATE_TIME_CLASS) && kind && !timeKinds.has(kind)) {
                        timeKinds.add(kind);
                    } else child.remove();
                }
                links.forEach((link, index) => {
                    if (nav.children[index] !== link)
                        nav.insertBefore(link, nav.children[index] || null);
                });
            }
            renderBatchCount();
            const before = Array.from(first.parentNode.children);
            if (before[before.indexOf(first) - 1] !== topNavigation) {
                topNavigation.remove();
                first.parentNode.insertBefore(topNavigation, first);
            }
            const after = Array.from(last.parentNode.children);
            if (after[after.indexOf(last) + 1] !== bottomNavigation) {
                bottomNavigation.remove();
                last.insertAdjacentElement('afterend', bottomNavigation);
            }
        }
        if (typeof MutationObserver !== 'undefined') {
            const touchesNavigation = node => node?.matches?.(`.${DATE_NAV_CLASS}`)
                || node?.querySelector?.(`.${DATE_NAV_CLASS}`);
            const observer = new MutationObserver(records => {
                if (records.some(record => record.target === articleParent || record.target === topNavigation || record.target === bottomNavigation ||
                    [...record.addedNodes, ...record.removedNodes].some(touchesNavigation)))
                    reconcileNavigation();
            });
            observer.observe(document.body, { childList: true, subtree: true });
        }
    }

    function readPopularityNumber(metric, selector) {
        const value = metric?.querySelector(selector)?.textContent?.trim() || '';
        return /^\d[\d,]*$/.test(value) ? Number(value.replace(/,/g, '')) : null;
    }

    function popularityRate(count, ageHours, kind) {
        // Two-hour smoothing avoids overrating a handful of very early votes.
        // HN's first score point belongs to the submitter, not other readers.
        return (kind === 'score' ? Math.max(0, count - 1) : count) / (ageHours + 2);
    }

    function markPopularity(metric, count, ageHours, kind, isLatest, pageMaxRate) {
        if (!metric || count === null || !Number.isFinite(count)) return;
        // The number alone receives a background: never the adjacent icon,
        // article link arrow or punctuation separators.
        const number = metric.querySelector(kind === 'score' ? 'span' : 'a span');
        if (!number) return;
        number.classList.add(POPULARITY_CLASS, 'notranslate');
        number.setAttribute('translate', 'no');
        number.style.setProperty('--tm-popularity-foreground', '#ffffff');
        number.style.setProperty('color', 'var(--tm-popularity-foreground)', 'important');
        number.style.setProperty('-webkit-text-fill-color', 'var(--tm-popularity-foreground)', 'important');

        const label = kind === 'score' ? '推薦分數' : '留言';
        if (!isLatest || ageHours === null) {
            metric.title = `${label} ${count}；未提供可比較的即時發文時間，不計算熱度`;
            return;
        }

        const rate = popularityRate(count, ageHours, kind);
        const relativeHeat = pageMaxRate > 0 ? Math.min(1, Math.max(0, rate / pageMaxRate)) : 0;
        metric.title = `${label} ${count}；發文約 ${ageHours.toFixed(1)} 小時；平滑平均 ${rate.toFixed(1)}/小時（含 2 小時平滑）；本頁相對熱度 ${(relativeHeat * 100).toFixed(1)}%（非即時增量）`;
        if (relativeHeat <= 0) return;

        // Linear normalization to the hottest visible listing; no logarithm,
        // fixed rate threshold, discrete bands or saturation plateau.
        // A page of similarly popular articles gives all of them bright yellow.
        const saturation = 70 + 30 * relativeHeat;
        const lightness = 12 + 42 * relativeHeat;
        number.style.setProperty('--tm-popularity-foreground', relativeHeat >= .43 ? '#000000' : '#ffffff');
        number.classList.add(POPULARITY_HOT_CLASS);
        number.style.setProperty('--tm-popularity-color',
            `hsl(50 ${saturation.toFixed(3)}% ${lightness.toFixed(3)}%)`);
    }

    function addHackerNewsPopularity(articles, displayedDate) {
        const isLatest = displayedDate === null;
        const rows = [];
        const maxRates = { score: 0, comments: 0 };

        articles.forEach(({ link }) => {
            if (link.classList.contains('ad')) return;
            const timestamp = link.querySelector('.last-updated[data-submitted]')?.getAttribute('data-submitted');
            const submittedAt = timestamp ? Date.parse(timestamp) : NaN;
            const ageHours = Number.isFinite(submittedAt) && submittedAt <= PAGE_LOADED_AT
                ? Math.max(0, (PAGE_LOADED_AT - submittedAt) / 3600000)
                : null;
            const score = link.querySelector('.post-meta .score');
            const comments = link.querySelector('.post-meta .comment');
            const scoreCount = readPopularityNumber(score, 'span');
            const commentCount = readPopularityNumber(comments, 'a span');
            if (isLatest && ageHours !== null) {
                if (scoreCount !== null)
                    maxRates.score = Math.max(maxRates.score, popularityRate(scoreCount, ageHours, 'score'));
                if (commentCount !== null)
                    maxRates.comments = Math.max(maxRates.comments, popularityRate(commentCount, ageHours, 'comments'));
            }
            rows.push({ score, comments, scoreCount, commentCount, ageHours });
        });

        rows.forEach(({ score, comments, scoreCount, commentCount, ageHours }) => {
            markPopularity(score, scoreCount, ageHours, 'score', isLatest, maxRates.score);
            markPopularity(comments, commentCount, ageHours, 'comments', isLatest, maxRates.comments);
        });
    }

    function setupHackerNewsControls(articles, storageKey, storedIds, displayedDate) {
        addHackerNewsPopularity(articles, displayedDate);
        let seenIds = new Set(storedIds);
        articles.forEach((article) => addArticleToggle(article.link, seenIds.has(article.id)));

        const allToggle = document.createElement('button');
        allToggle.id = ALL_TOGGLE_ID;
        allToggle.type = 'button';
        applyCollapseControlStyle(allToggle);
        const wasDragged = makeFloatingControlDraggable(allToggle);
        const updateAllToggle = () => {
            const hasCollapsed = articles.some((article) => article.link.classList.contains(COLLAPSED_CLASS));
            allToggle.textContent = hasCollapsed ? '+' : '−';
            allToggle.title = hasCollapsed ? 'Expand all items' : 'Collapse all items';
            allToggle.setAttribute('aria-label', allToggle.title);
            allToggle.setAttribute('aria-pressed', String(!hasCollapsed));
            allToggle.style.setProperty('background-color', hasCollapsed ? 'rgba(0, 0, 0, 0.55)' : 'rgba(34, 139, 34, 0.85)', 'important');
            allToggle.style.setProperty('color', hasCollapsed ? '#f0f0f0' : '#ffffff', 'important');
        };
        allToggle.addEventListener('click', () => {
            if (wasDragged()) return;
            const shouldCollapse = !articles.some((article) => article.link.classList.contains(COLLAPSED_CLASS));
            articles.forEach((article) => setArticleCollapsed(article.link, shouldCollapse));
            updateAllToggle();
        });
        document.body.appendChild(allToggle);
        // Reserve the report button's lower-left slot. A manual drag takes precedence.
        const reserveReportSlot = () => {
            if (allToggle.style.getPropertyValue?.('top') !== 'auto') return;
            const scale = Math.min(1, window.visualViewport?.scale || 1);
            const report = document.getElementById('tm-webdiag-toggle')?.getBoundingClientRect?.();
            const left = Math.ceil(Math.max(72 / scale, (report?.right || 0) + 8 / scale)) + 'px';
            if (allToggle.style.getPropertyValue('left') !== left)
                allToggle.style.setProperty('left', left, 'important');
        };
        reserveReportSlot();
        window.addEventListener?.('resize', reserveReportSlot, { passive: true });
        updateAllToggle();

        // BetaCat replaced #scrollUp with button.scroll-top (including nested SVG/icon).
        // Capture on the document so a newly inserted/replaced button also works.
        document.addEventListener('click', (event) => {
            const target = event.target;
            if (!target?.closest?.('#scrollUp') && !target?.closest?.('button.scroll-top')) return;
            event.preventDefault();
            event.stopImmediatePropagation?.();
            // Jump immediately, even when the site sets scroll-behavior: smooth.
            window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
            // Close the counting epoch at click time, not when deferred work runs.
            blogBookmarksBatch.finish(false);
            blogBookmarksAfterPaint(() => {
                blogBookmarksBatch.onChange?.();
                const currentSeen = GM_getValue(storageKey, []);
                if (Array.isArray(currentSeen)) currentSeen.forEach(id => seenIds.add(id));
                seenIds = saveSeenIds(storageKey, articles, seenIds);
                articles.forEach((article) => setArticleCollapsed(article.link, true));
                updateAllToggle();
            });
        }, true);

        addDateNavigation(articles, displayedDate);
    }


    // Keep the site's scroll-up control, and preserve our inline date navigation.
    function collectHackerNewsArticles(root) {
        const links = Array.from(root.querySelectorAll('article.post-item'))
            .filter(article => !article.classList.contains('ad'));
        return links.map(link => {
            const comment = link.querySelector('a[rel="comment"]');
            let id = '';
            try { id = new URL(comment?.href || '', window.location.href).searchParams.get('id') || ''; } catch (_) {}
            const titleLink = link.querySelector('.post-title a[href]');
            return { link, id: id ? 'hackernews:' + id : titleLink ? 'hackernews:url:' + titleLink.href : '' };
        }).filter(article => article.id);
    }

    function handleArticles() {
        const url = new URL(window.location.href);
        const dated = url.pathname.match(/^\/daily\/(\d{4}-\d{2}-\d{2})\/?$/);
        if (!dated && !['/', '/zh', '/zh/'].includes(url.pathname)) return;
        if (document.documentElement.hasAttribute(NAV_OWNER_ATTR)) return;
        const articles = collectHackerNewsArticles(document);
        if (!articles.length) return;
        document.documentElement.setAttribute(NAV_OWNER_ATTR, 'true');
        ensureStyles();
        // Older installed Auto Open New Articles may already own the collapse controls.
        // Take over only the date navigation rather than creating duplicate buttons.
        if (document.getElementById(ALL_TOGGLE_ID)) {
            addDateNavigation(articles, dated?.[1] || null);
            return;
        }
        const storageKey = STORAGE_PREFIX + ':hackernews-summary:listings';
        const stored = GM_getValue(storageKey, []);
        setupHackerNewsControls(articles, storageKey, Array.isArray(stored) ? stored : [], dated?.[1] || null);
    }
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => {
            handleArticles();
            
        });
    } else {
        handleArticles();
        
    }

})();
// END BETACAT_READING

// BEGIN BETACAT_MOBILE_LAYOUT
(function () {
    'use strict';
    if (new URL(location.href).hostname !== 'hackernews.betacat.io') return;

    const STYLE_ID = 'tm-better-mobile-view-style';
    const STYLE_CONTENT = `
@media (max-width: 768px) and (orientation: portrait) {
    .post-summary {
        display: block !important;
    }

    .post-summary .feature-image {
        display: block !important;
        float: none !important;
        margin: 0 0 12px 0 !important;
        width: 100% !important;
    }

    .post-summary .feature-image img {
        display: block !important;
        height: auto !important;
        max-width: 100% !important;
        width: 100% !important;
    }

    .post-summary .summary-text {
        clear: both !important;
        float: none !important;
        margin-left: 0 !important;
        width: 100% !important;
    }
}
`;

    function insertStyle() {
        if (document.getElementById(STYLE_ID)) {
            return;
        }

        const style = document.createElement('style');
        style.id = STYLE_ID;
        style.textContent = STYLE_CONTENT;

        const target = document.head || document.documentElement;
        target.appendChild(style);
    }

    if(document.head||document.documentElement)insertStyle();
    else document.addEventListener('DOMContentLoaded',insertStyle,{once:true});
})();
// END BETACAT_MOBILE_LAYOUT

// BEGIN BETACAT_EXTERNAL_LINKS
(function () {
    'use strict';
    if (new URL(location.href).hostname !== 'hackernews.betacat.io') return;

    const STYLE_ID = 'tampermonkey-articles-new-tab-style';
    const ICON_CLASS_NAME = 'articles-new-tab-icon';
    const PROCESSED_FLAG = 'articlesNewTabProcessed';
    const LISTENER_FLAG = 'articlesNewTabListenerAttached';
    const ICON_TEXT = '↗︎';

    function ensureStyles() {
        if (document.getElementById(STYLE_ID)) {
            return;
        }

        const style = document.createElement('style');
        style.id = STYLE_ID;
        style.textContent = `
            .${ICON_CLASS_NAME} {
                display: inline-flex;
                align-items: center;
                justify-content: center;
                margin-left: 0.35em;
                font-size: 0.8em;
                line-height: 1;
                text-decoration: none;
                color: inherit;
            }
        `;
        document.head.appendChild(style);
    }

    function createIconElement() {
        const span = document.createElement('span');
        span.className = ICON_CLASS_NAME;
        span.setAttribute('aria-hidden', 'true');
        span.textContent = ICON_TEXT;
        return span;
    }

    function markAsProcessed(link) {
        link.dataset[PROCESSED_FLAG] = 'true';
    }

    function hasBeenProcessed(link) {
        return link.dataset[PROCESSED_FLAG] === 'true';
    }

    function isLinkEligible(link) {
        if (!link?.href) return false;
        try {
            const url = new URL(link.href, window.location.href);
            if (url.hostname === 'hackernews.betacat.io') return false;
            if (url.hostname === 'news.ycombinator.com') return /^\/(item|user)/.test(url.pathname);
            return true;
        } catch (_) { return false; }
    }

    function ensureTargetAttributes(link) {
        link.target = '_blank';

        if (link.relList && typeof link.relList.add === 'function') {
            link.relList.add('noopener', 'noreferrer');
        } else {
            link.rel = 'noopener noreferrer';
        }
    }

    function openInBackgroundTab(url) {
        if (typeof GM_openInTab === 'function') {
            GM_openInTab(url, { active: false, insert: true });
            return;
        }

        window.open(url, '_blank', 'noopener');
    }

    function attachClickListener(link) {
        if (link.dataset[LISTENER_FLAG] === 'true') {
            return;
        }

        link.addEventListener('click', (event) => {
            if (event.defaultPrevented) {
                return;
            }

            if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
                return;
            }

            event.preventDefault();
            openInBackgroundTab(link.href);
        });

        link.dataset[LISTENER_FLAG] = 'true';
    }

    function appendIcon(link) {
        if (!link.parentElement) {
            return;
        }

        const icon = createIconElement();
        link.insertAdjacentElement('afterend', icon);
    }

    function processLink(link) {
        if (hasBeenProcessed(link) || !isLinkEligible(link)) {
            return;
        }

        ensureTargetAttributes(link);
        attachClickListener(link);
        appendIcon(link);
        markAsProcessed(link);
    }

    function processAllLinks(root) {
        const isSupportedRoot =
            root === document ||
            root instanceof Element ||
            root instanceof DocumentFragment;

        if (!isSupportedRoot) {
            return;
        }

        const links = root.querySelectorAll ? root.querySelectorAll('a[href]') : [];
        links.forEach(processLink);
    }

    function observeMutations() {
        const observer = new MutationObserver((mutations) => {
            for (const mutation of mutations) {
                mutation.addedNodes.forEach((node) => {
                    if (node instanceof Element) {
                        if (node.matches('a[href]')) {
                            processLink(node);
                        }

                        processAllLinks(node);
                        return;
                    }

                    if (node instanceof DocumentFragment) {
                        processAllLinks(node);
                    }
                });
            }
        });

        observer.observe(document.body, { childList: true, subtree: true });
    }

    function init() {
        ensureStyles();
        processAllLinks(document);
        observeMutations();
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init, { once: true });
    } else {
        init();
    }
})();
// END BETACAT_EXTERNAL_LINKS


// BEGIN READING_INSIGHTS
(function readingInsights(){
 'use strict';
 if(window.top && window!==window.top && window.self!==window.top)return;
 if(typeof GM_getValue!=='function'||typeof GM_xmlhttpRequest!=='function')return;
 let secret=GM_getValue('blog-bookmarks-ingest-token','');
 const endpoint='https://christorng.idv.tw/bookmarks/api/ingest/reading';
 const jobsKey='blog-bookmarks:reading-jobs:v1';
 const ttl=2*60*60*1000;
 const norm=value=>{try{const u=new URL(value);if(!/^https?:$/.test(u.protocol)||u.username||u.password)return '';u.hash='';return u.href;}catch{return '';}};
 const isXReader=host=>['lightbrd.com','twstalker.com','nitter.tiekoetter.com','nitter.meowing.monster','xnologin.com','shitter.thepixora.com'].includes(host.replace(/^www\./,''));
 const identity=value=>{try{
  const u=new URL(norm(value));
  const post=u.pathname.match(/^\/([A-Za-z0-9_]+)\/status\/(\d+)(?:\/|$)/);
  if(post&&(isXReader(u.hostname)||['x.com','twitter.com'].includes(u.hostname.replace(/^www\./,''))))return 'x.com/'+post[1].toLowerCase()+'/status/'+post[2];u.hostname=u.hostname.replace(/^www\./,'');u.pathname=u.pathname.replace(/\/+$/,'')||'/';
  for(const k of [...u.searchParams.keys()])if(/^utm_/i.test(k)||/^(fbclid|gclid|msclkid)$/i.test(k))u.searchParams.delete(k);
  u.searchParams.sort();return u.hostname+u.pathname+u.search;
 }catch{return '';}};
 const archive=host=>/^archive\.(?:is|today|ph|vn|md)$/.test(host);
 const jobs=()=>{const x=GM_getValue(jobsKey,{});return Object.fromEntries(Object.entries(x&&typeof x==='object'?x:{}).filter(([,v])=>v?.source&&Date.now()-v.at<ttl&&Date.now()>=v.at));};
 function request(mode,url,content,onChunk,onStage){
  return new Promise((resolve,reject)=>{
   let offset=0,result=null,error='';
   function consume(value){
    if(typeof value!=='string')return;
    // GM onprogress may omit responseText on some Android versions. Final
    // onload parses the remaining frames and works even without progress.
    const last=value.lastIndexOf('\n\n');if(last<offset)return;
    const events=value.slice(offset,last+2).split('\n\n');offset=last+2;
    for(const raw of events){
     if(!raw.startsWith('data:'))continue;
     try{const event=JSON.parse(raw.slice(5));
      if(event.type==='chunk'&&typeof event.text==='string')onChunk?.(event.text);
      if(event.type==='stage'&&typeof event.text==='string')onStage?.(event.text);
      if(event.type==='result')result=event.result;
      if(event.type==='error')error=event.error;
     }catch{}
    }
   }
   GM_xmlhttpRequest({method:'POST',url:endpoint,anonymous:true,redirect:'error',timeout:240000,
    headers:{Authorization:'Bearer '+secret,'Content-Type':'application/json'},
    data:JSON.stringify({mode,url,...(content?{content,complete:true}:{}),...(onChunk?{stream:true}:{})}),
    responseType:'text',
    onprogress:r=>{if(onChunk&&(!r.finalUrl||new URL(r.finalUrl).origin===new URL(endpoint).origin))consume(r.responseText);},
    onload:r=>{try{
     if(r.finalUrl&&new URL(r.finalUrl).origin!==new URL(endpoint).origin)throw Error('非預期的 API 重導向');
     if(onChunk&&r.status>=200&&r.status<300&&String(r.responseText).startsWith('data:')){
      consume(r.responseText);if(error)throw Error(error);if(!result)throw Error('摘要串流未正常完成，請重新查詢。');resolve(result);return;
     }
     const data=JSON.parse(r.responseText);if(r.status<200||r.status>=300)throw Error(data.error||'HTTP '+r.status);resolve(data);
    }catch(e){reject(e);}},
    onerror:()=>reject(Error('無法連線至摘要服務')),ontimeout:()=>reject(Error('摘要服務逾時'))});
  });
 }
 function queue(source,target){
  source=norm(source);target=norm(target)||source;if(!source)return;
  const x=jobs();x[source]={source,target,at:Date.now()};
  GM_setValue(jobsKey,Object.fromEntries(Object.entries(x).sort((a,b)=>b[1].at-a[1].at).slice(0,80)));
  // Opening an article does not start deep-summary inference.
 }
 if(location.hostname==='hackernews.betacat.io'){
  if(!secret)return;
  document.addEventListener('click',event=>{
   const link=event.target?.closest?.('article.post-item .post-title a.post-url');
   if(!link?.href)return;
   let original=link.href;
   try {
    const u=new URL(link.href);
    if(unwallSource(u))original=unwallSource(u);
    if(u.hostname==='web.archive.org'){const m=u.pathname.match(/https?:\/\/.+/);if(m)original=m[0]+u.search;}
    if(archive(u.hostname)&&u.searchParams.get('url'))original=u.searchParams.get('url');
    if(isXReader(u.hostname)&&/\/status\/\d+/.test(u.pathname))original='https://x.com'+u.pathname;
   }catch{}
   queue(original,link.href);
  },true);
  return;
 }
 if(location.hostname==='christorng.idv.tw'&&/^\/bookmarks\/admin(?:\/|$)/.test(location.pathname)){
  if(!secret)return;
  window.addEventListener('blog-bookmarks:reading-open',event=>{
   const d=event.detail||{};queue(d.source,d.target);
  });
  return;
 }
 // Public pages of our own blog are never external reading targets.
 if(['christorng.idv.tw','blog-staging.christorng.idv.tw'].includes(location.hostname) && !(location.hostname==='christorng.idv.tw'&&location.pathname==='/TampermonkeyScripts/IframeViewer.html'))return;
 const currentUrl=()=>unwallSource(new URL(location.href))|| (location.hostname==='christorng.idv.tw'&&location.pathname==='/TampermonkeyScripts/IframeViewer.html'
  ?norm(new URL(location.href).searchParams.get('url')):norm(location.href));
 function candidateIds(){
  const ids=new Set([identity(currentUrl())]);
  try{
   const here=new URL(currentUrl());
   if(archive(here.hostname)){
    for(const key of ['url','q']){const v=here.searchParams.get(key);if(v)ids.add(identity(v));}
    for(const el of document.querySelectorAll('#HEADER a[href],#HEADER input[value],#header a[href],input[name="url"],link[rel="canonical"]')){
     const v=el.href||el.value;if(v)ids.add(identity(v));
    }
   }
   if(here.hostname==='web.archive.org'){
    const m=here.pathname.match(/https?:\/\/.+/);if(m)ids.add(identity(m[0]+here.search));
   }
   const canonical=document.querySelector('link[rel="canonical"]')?.href;
   if(canonical&&new URL(canonical).hostname.replace(/^www\./,'')===here.hostname.replace(/^www\./,''))ids.add(identity(canonical));
   if(isXReader(here.hostname)&&/\/status\/\d+/.test(here.pathname)){
    ids.add(identity('https://x.com'+here.pathname));ids.add(identity('https://twitter.com'+here.pathname));
   }
   if(here.hostname==='arxiv.org'&&/^\/html\//.test(here.pathname)){
    ids.add(identity('https://arxiv.org'+here.pathname.replace('/html/','/abs/')));
    ids.add(identity('https://arxiv.org'+here.pathname.replace('/html/','/pdf/')+'.pdf'));
   }
  }catch{}
  ids.delete('');return ids;
 }
 async function trackedSource(){
  const ids=candidateIds(),pending=Object.values(jobs());
  const matches=pending.filter(j=>ids.has(identity(j.source))||ids.has(identity(j.target)));
  const unique=[...new Set(matches.map(j=>j.source))];
  if(unique.length===1)return unique[0];
  if(unique.length>1)return '';
  const stored=GM_getValue('blog-bookmarks:reading-known:v1',{});
  const known=Object.values(stored&&typeof stored==='object'?stored:{}).filter(j=>j?.source&&Date.now()-j.at<30*86400000&&ids.has(identity(j.source)));
  const sources=[...new Set(known.map(j=>j.source))];
  if(sources.length===1)return sources[0];
  const destination=currentUrl();
  const moves=destination===norm(location.href)&&verifiedBookmarkMoves(pending.flatMap(j=>[j.source,j.target]),destination);
  if(moves){
   const verified=await moves;
   const moved=[...new Set(pending.filter(j=>verified.has(j.source)||verified.has(j.target)).map(j=>j.source))];
   if(moved.length===1)return moved[0];
   if(moved.length>1)return '';
  }
  // Explicit test/deep link and trusted referring list are allowed. No
  // automatic lookup of arbitrary unrelated browsing history.
  if(location.hash==='#blog-bookmarks-reading')return currentUrl();
  try{const ref=new URL(document.referrer);if(ref.hostname==='hackernews.betacat.io'||(ref.hostname==='christorng.idv.tw'&&/^\/bookmarks\/admin(?:\/|$)/.test(ref.pathname)))return currentUrl();}catch{}
  return '';
 }
 function extract(manual=false,maxBody=160000){
  if(location.hostname==='unwall.app')return unwallText().slice(0,maxBody);
  if(!document.body||(!manual&&document.body.querySelector('input[type="password"]')))return '';
  if(/^(?:just a moment|attention required|verify you are human|access denied|checking your browser|security verification|安全驗證)/i.test(document.title))return '';
  const pageText=(document.body.textContent||'').slice(0,4000);
  if(pageText.length<3500&&/(?:verify (?:you are|that you are) (?:a )?human|complete (?:the )?captcha|checking if the site connection is secure|機器人驗證|請完成驗證)/i.test(pageText))return '';
  if(!manual&&document.querySelector('meta[property="article:isAccessibleForFree"][content="false"]'))return '';
  const msn=msnBookmarkArticleText(manual);
  if(msn!==null)return msn;
  const astronomy=astronomyArticleRoot();
  const lessWrong=lessWrongArticleRoot();
  if(isLessWrongPost()&&!lessWrong)return '';
  const epub=sageEpubArticleRoot();
  const roots=epub!==undefined?(epub?[epub]:[]):lessWrong?[lessWrong]:astronomy?[astronomy]:[...document.querySelectorAll(BOOKMARK_BODY_ROOTS+',article,main,[role="main"]')];
  const read=el=>{
   const copy=el.cloneNode(true);
  preserveBookmarkMath(copy);
   copy.querySelectorAll(BOOKMARK_PAGE_CHROME+',header,svg,.tm-bookmarks-reading-length,.share,.social-share').forEach(x=>x.remove());
   // Preserve original heading structure without asking AI to invent navigation.
   for(const h of copy.querySelectorAll('h2,h3,h4,h5,h6')){
    const title=(h.textContent||'').replace(/\s+/g,' ').trim();
    if(!title)continue;
    const id=h.id&&identity(currentUrl())===identity(source)&&document.getElementById(h.id)&&document.querySelectorAll('[id="'+CSS.escape(h.id)+'"]').length===1? '[id:'+encodeURIComponent(h.id)+'] ':'';
    h.textContent='\n'+'#'.repeat(Number(h.localName[1]))+' '+id+title+'\n';
   }
   copy.querySelectorAll('p,li,h1,h2,h3,h4,h5,h6,blockquote,pre,br,tr,section,figcaption').forEach(x=>x.append(document.createTextNode('\n')));
    copy.querySelectorAll('td,th').forEach(x=>x.append(document.createTextNode(' | ')));
   const text=(copy.textContent||'').replace(/[ \t]+/g,' ').replace(/\n\s*\n\s*\n/g,'\n\n').trim();
   const paragraphs=[...copy.querySelectorAll('p,li,blockquote,pre')];
    return {text,prose:paragraphs.filter(x=>(x.textContent||'').trim().length>=65).length,paragraphs:paragraphs.length};
   };
   const result=chooseBookmarkArticle(roots,el=>{const item=read(el);return item.paragraphs?item:null;},true);
   const text=epub!==undefined?(result?.text||''):(result?.text||structuredBookmarkText()||(manual?manualBookmarkPageText():''));
  if(text.length>maxBody)throw Error('正文超過 50 萬字元，請至該筆書籤管理頁繼續處理。');
  return text;
 }
 let pageItem=null,pageChecked=false,pageBusy=false,pageError='',pageActions,pageState,pageImage,fullManage,pageReady=false,retryPageAction=null,pagePhase='';
 let source='',host,root,icon,panel,body,meta,retry,manage,expanded=false,hidden=false,touched=false,data=null,busy=false,lastError='',partialSummary='',readingPhase='',readingNotice,deleteReadingButton,showReadingResult=false,starting=false,started=false,attempt=0,pollTimer;
 // A viewport scale change during page load, responsive layout, or browser
 // toolbar motion is not a pinch. Only an actual multi-touch gesture may
 // switch the control from viewport positioning to document positioning.
 let normalScale=window.visualViewport?.scale||1,orientation=window.screen?.orientation?.type,pinched=false,documentAnchor=null;
 let pinchSession=false,pinchActive=false;
 let manualOffset=null,autoRaised=false,raisedModal=null,lastHeaderCheck=-Infinity,cachedHeaderOffset=0;

 function startPinch(event){
  if((event.touches?.length||0)<2||pinchActive)return;
  if(!pinchSession)normalScale=window.visualViewport?.scale||1;
  pinchSession=true;pinchActive=true;
 }
 function endPinch(event){
  if((event.touches?.length||0)>=2||!pinchActive)return;
  pinchActive=false;place();
 }
 function pageRequest(mode,extra={}){
  return new Promise((resolve,reject)=>GM_xmlhttpRequest({
   method:'POST',url:endpoint.replace(/\/reading$/,'/page'),anonymous:true,redirect:'error',timeout:115000,
   headers:{Authorization:'Bearer '+secret,'Content-Type':'application/json'},
   data:JSON.stringify({mode,url:source,...extra}),
   onload:r=>{try{
    if(r.finalUrl&&new URL(r.finalUrl).origin!==new URL(endpoint).origin)throw Error('非預期的 API 重導向');
    const value=JSON.parse(r.responseText);if(r.status<200||r.status>=300)throw Error(value.error||'HTTP '+r.status);resolve(value);
   }catch(e){reject(e);}},onerror:()=>reject(Error('書籤服務連線失敗')),ontimeout:()=>reject(Error('書籤處理逾時，請重試'))
  }));
 }
 function openTab(url){if(typeof GM_openInTab==='function')GM_openInTab(url,{active:true,insert:true});else window.open(url,'_blank','noopener');}
 function pageMetadata(){
    const original=(astronomyArticleRoot()&&document.querySelector('#CCMS_Content .simple-text.title h3')?.textContent||document.querySelector('meta[property="og:title"]')?.content||document.title||'').trim();
    let image_url=null;try{image_url=browserBookmarkImage();}catch{}
    return {title_original:original.slice(0,500),image_url};
 }
 function capturePayload(){
    const content=extract(true,500000);
    if(!content)throw Error('目前頁面尚無可辨識的正文，請確認文章已顯示後再試。');
    if(content.length>500000)throw Error('正文超過 50 萬字元，請至該筆書籤管理頁繼續處理。');
    return {content,complete:true,...pageMetadata(),repair:true};
 }
 function acceptPage(value){
  pageItem=value.item||null;pageChecked=true;
  pageReady=value.ready??(!!pageItem?.summary&&(pageItem.tags||[]).some(t=>String(t).toLowerCase()!=='default'));
  if(pageItem)source=pageItem.url;
 }
 function isPublished(){return [3,4].includes(pageItem?.status);}
 async function publishPage(){
  if(pageBusy)return;
  secret=GM_getValue('blog-bookmarks-ingest-token','');
  if(!secret){restorePanel();return;}
  pageBusy=true;pageError='';retryPageAction=null;expanded=false;pagePhase='查詢書籤';render();
  try{
   if(!pageChecked){source=await trackedSource()||currentUrl();acceptPage(await pageRequest('lookup'));}
   if(!isPublished()){
    if(!pageReady){
     // Save the draft and its ID before extraction, AI, or a potentially slow
     // response. This also promotes an incomplete existing unread bookmark.
     if(!pageItem||pageItem.status===0){
      pagePhase='儲存待處理書籤';render();
      try{acceptPage(await pageRequest('save',pageMetadata()));}
      catch(error){
       try{acceptPage(await pageRequest('lookup'));}catch{}
       if(!pageItem?.id||pageItem.status===0)throw error;
      }
      if(!pageItem?.id)throw Error('書籤尚未確認儲存，請重試。');
     }
     if(!pageReady){
      pagePhase='擷取正文、摘要與分類';render();
      await new Promise(resolve=>setTimeout(resolve,0));
      try{acceptPage(await pageRequest('capture',capturePayload()));}
      catch(error){throw Error((error.message||'摘要失敗')+'；書籤已保留，請至該項管理頁補齊。');}
     }
    }
    if(!isPublished()){
     if(!pageReady)throw Error('書籤已保留；摘要或分類未完成，請至該項管理頁補齊。');
     pagePhase='公開書籤';render();
     acceptPage(await pageRequest('status',{status:3}));
     if(!isPublished())throw Error('書籤尚未公開，請重試。');
    }
   }
   expanded=true;
  }catch(e){pageError=e.message||'書籤處理失敗';pageChecked=false;expanded=true;}
  finally{pageBusy=false;pagePhase='';render();place();if(expanded&&pageItem)void lookupReading();}
 }
 async function pageOperation(mode,status){
  if(pageBusy)return;
  pageBusy=true;pageError='';retryPageAction=null;render();
  try{
   let extra={};
   if(mode==='capture'||mode==='refresh'){
    if(mode==='capture'&&(!pageItem||pageItem.status===0))acceptPage(await pageRequest('save',pageMetadata()));
    extra=capturePayload();
   }
   else if(mode==='status')extra={status};
   acceptPage(await pageRequest(mode,extra));
  }catch(e){pageError=(e.message||'書籤處理失敗')+(mode==='capture'&&pageItem?'；書籤已保留，請至該項管理頁補齊。':'');retryPageAction=()=>void pageOperation(mode,status);expanded=true;}
  finally{pageBusy=false;render();place();if(expanded&&pageItem)void lookupReading();}
 }
 function renderPageActions(){
  pageActions.replaceChildren();
  const status=pageItem?.status;
  const label=['待閱讀','待處理','不公開','已公開','已推薦','延後處理'][status];
  pageState.textContent=pageBusy?'正在處理書籤（擷取、摘要、分類或儲存）…':pageError||(pageItem?label+' · '+(pageItem.tags||[]).join('、'):'尚未加入書籤');
  const add=(label,fn,disabled=false)=>{const b=document.createElement('button');b.type='button';b.textContent=label;b.disabled=pageBusy||disabled;b.addEventListener('click',fn);pageActions.append(b);};
  if(!secret){pageState.textContent='尚未設定書籤 Token；請先設定後再操作。';add('設定書籤 Token ↗',()=>openTab('https://hackernews.betacat.io/#blog-bookmarks-settings'));return;}
  if(pageError){add(retryPageAction?'重試剛才的操作':'重試書籤處理',retryPageAction||(()=>void publishPage()));return;}
  if(!pageChecked){add('公開書籤',()=>void publishPage());return;}
  if(!pageItem){add('加入書籤 · 產生摘要與分類',()=>void publishPage());return;}
  if(status<2||status===5){
   add('待閱讀',()=>void pageOperation('status',0),status===0);
   add('待處理',()=>void pageOperation('status',1),status===1);
  }
  const ready=pageReady;
  if(!ready&&status!==3&&status!==4)add('重新擷取摘要與分類',()=>void pageOperation('capture'));
  if(ready)add('重新擷取全文與摘要',()=>void pageOperation('refresh'));
  if(status<3)add('公開',()=>void pageOperation('status',3),!ready);
  if(status!==4)add('推薦',()=>void pageOperation('status',4),!ready);
  const published=status===3||status===4;
  const preview=published?(pageItem.slug?'/bookmarks/'+encodeURIComponent(pageItem.slug)+'/':'/bookmarks/view/?id='+encodeURIComponent(pageItem.id)):'/bookmarks/api/admin/preview/?id='+encodeURIComponent(pageItem.id);
  add(published?'公開書籤 ↗':'預覽書籤 ↗',()=>openTab('https://christorng.idv.tw'+preview));
  add('寫隨筆 ↗',()=>openTab('https://christorng.idv.tw/notes/editor/?bookmark='+encodeURIComponent(pageItem.id)));
  if(!ready&&status<3)pageState.textContent+='；摘要或分類未完成，請至管理頁補齊。';
 }
 function viewport(){const v=window.visualViewport;return {w:v?.width||innerWidth,h:v?.height||innerHeight,x:v?.offsetLeft||0,y:v?.offsetTop||0,s:Math.max(1,Math.min(4,1/(v?.scale||1)))};}
 function syncVisibility(){if(host)host.style.setProperty('display',hidden?'none':'block','important');}
 function releaseRaisedPanel(){
  if(!host)return;
  if(host.hasAttribute('popover')){
   try{if(host.matches(':popover-open'))host.hidePopover();}catch{}
   host.removeAttribute('popover');
  }
  if(raisedModal&&host.parentElement===raisedModal)document.documentElement.append(host);
  raisedModal=null;autoRaised=false;
 }
 // Client-rendered pages may remove our host during hydration or navigation.
 // Reattach the same node to preserve its closed shadow root, state and listeners.
 function ensureHostConnected(){
  if(!host||!document.documentElement)return false;
  if(host.isConnected)return true;
  releaseRaisedPanel();
  if(!host.isConnected)document.documentElement.append(host);
  lastHeaderCheck=0;cachedHeaderOffset=0;
  return host.isConnected;
 }
 function raisePanel(automatic=false){
  if(!ensureHostConnected()||typeof host.showPopover!=='function')return;
  const modal=Array.from(document.querySelectorAll('dialog:modal')).at(-1)||null;
  if(host.matches(':popover-open')&&raisedModal===modal){autoRaised=autoRaised||automatic;return;}
  releaseRaisedPanel();
  if(modal){modal.append(host);raisedModal=modal;}
  host.setAttribute('popover','manual');
  try{host.showPopover();autoRaised=automatic;}catch{releaseRaisedPanel();}
 }
 function maintainPanel(){
  if(document.hidden||!host)return;
  if(!host.isConnected||(!hidden&&!expanded))place();
  if(!hidden&&!expanded)recoverCoveredPanel();
 }
 function recoverCoveredPanel(){
  if(!host||hidden||expanded||pinched||document.hidden||document.fullscreenElement||
     document.documentElement.classList?.contains('tm-fullscreen-game-view-active')||
     !document.elementFromPoint||typeof host.showPopover!=='function')return;
  if(raisedModal&&!raisedModal.matches(':modal')){releaseRaisedPanel();place();}
  if(window.getComputedStyle?.(host)?.visibility==='hidden')return;
  const rect=host.getBoundingClientRect?.();
  if(!rect||!rect.width||!rect.height)return;
  const x=rect.left+rect.width/2,y=rect.top+rect.height/2;
  if(x<0||y<0||x>=innerWidth||y>=innerHeight)return;
  const hit=document.elementFromPoint(x,y);
  if(hit===host||host.contains(hit)||hit?.closest?.('#tm-webdiag-host,#tm-shared-floating-menu'))return;
  raisePanel(true);
 }
 function restorePanel(){
  if(!host){
   if(!document.body){document.addEventListener('DOMContentLoaded',restorePanel,{once:true});return;}
   void begin(true);return;
  }
  hidden=false;touched=true;expanded=true;
  render();
  // Browser top layer gives the explicit recovery action a path past a site
  // header/modal even when the page uses the maximum CSS z-index.
  raisePanel();
  place();
 }
 function headerBelow(left,top,scale,v){
  if(hidden||host.hasAttribute('popover')||!document.elementFromPoint)return top;
  // Respect the intentional scroll-hide policy and do not use a page dialog
  // as an anchor. Only move down for a short sticky/fixed strip covering us.
  if(window.getComputedStyle?.(host)?.visibility==='hidden')return top;
  const hit=document.elementFromPoint(left+16*scale,top+16*scale);
  if(!hit||hit===host||host.contains(hit))return top;
  for(let el=hit,depth=0;el&&depth<8;el=el.parentElement,depth++){
   if(el===document.body||el===document.documentElement)break;
   const position=window.getComputedStyle?.(el)?.position;
   if(position!=='sticky'&&position!=='fixed')continue;
   const bounds=el.getBoundingClientRect(),next=bounds.bottom+8*scale;
   if(bounds.top<=top+16*scale&&bounds.height<=v.h/3&&next+40*scale<=v.y+v.h)
    return next;
  }
  return top;
 }
 function place(){
  if(!ensureHostConnected())return;
  const currentScale=window.visualViewport?.scale||1,currentOrientation=window.screen?.orientation?.type;
  if(currentOrientation!==orientation){
   orientation=currentOrientation;pinchSession=pinchActive=false;documentAnchor=null;
  }
  if(!pinchActive&&pinchSession&&currentScale<=normalScale*1.05)pinchSession=false;
  if(!pinchSession)normalScale=currentScale;
  pinched=pinchSession&&currentScale>normalScale*1.05;
  syncVisibility();
  if(pinched&&documentAnchor){
   // Freeze document coordinates and the original CSS scale, not the apparent size.
   host.style.setProperty('position','absolute','important');
   host.style.setProperty('left',documentAnchor.x+'px','important');host.style.setProperty('top',documentAnchor.y+'px','important');
   return;
  }
  const v=viewport(),scale=v.s;
  const left=Math.min(v.x+v.w-32*scale,Math.max(v.x,v.x+8*scale+(manualOffset?.x||0)));
  const baseTop=Math.min(v.y+v.h-32*scale,Math.max(v.y,v.y+8*scale+(manualOffset?.y||0)));
  const scrollX=window.scrollX||0,scrollY=window.scrollY||0;
  host.style.setProperty('position','fixed','important');
  host.style.setProperty('left',left+'px','important');host.style.setProperty('top',baseTop+'px','important');
  host.style.setProperty('transform','scale('+scale+')','important');
  if(!manualOffset&&Date.now()-lastHeaderCheck>=4000){
   lastHeaderCheck=Date.now();cachedHeaderOffset=headerBelow(left,baseTop,scale,v)-baseTop;
  }
  const top=manualOffset||host.hasAttribute('popover')?baseTop:Math.min(v.y+v.h-32*scale,baseTop+cachedHeaderOffset);
  if(top!==baseTop)host.style.setProperty('top',top+'px','important');
  documentAnchor={x:left+scrollX,y:top+scrollY};
  host.style.setProperty('transform-origin','top left','important');
  panel.style.width=Math.min(460,Math.max(100,v.w/scale-16))+'px';
  panel.style.left='0px';panel.style.top='0px';panel.style.bottom='auto';
  panel.style.maxHeight=Math.max(75,(v.y+v.h-top)/scale-8)+'px';
 }
 const svg='<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 3h10l4 4v14H5z"/><path d="M14 3v5h5M8 12h8M8 16h8"/></svg>';
 function make(){
  if(host||!document.body)return;
  host=document.createElement('div');host.id='tm-reading-insights';host.className='notranslate';host.setAttribute('translate','no');
  host.style.cssText='position:fixed!important;z-index:2147483639!important;width:32px!important;height:32px!important;inset:auto!important;display:block!important;pointer-events:none!important;margin:0!important;padding:0!important;border:0!important;background:transparent!important;overflow:visible!important;transform:none!important;';
  root=host.attachShadow({mode:'closed'});
  const style=document.createElement('style');style.textContent=':host{color-scheme:light dark;font:16px/1.55 system-ui,sans-serif;color:CanvasText}button{font:inherit;color:inherit;cursor:pointer;border:1px solid color-mix(in srgb,CanvasText 22%,transparent);border-radius:7px;background:Canvas;padding:4px;min-width:38px;min-height:38px}#toggle{display:grid;place-items:center;box-sizing:border-box;width:32px;height:32px;min-width:32px;min-height:32px;opacity:.86;pointer-events:auto;box-shadow:0 1px 4px #0003;padding:0}#toggle:hover,#toggle:focus-visible{opacity:1}#toggle[data-busy=true]{outline:2px dotted currentColor;animation:tm-bookmark-progress 1s linear infinite}@keyframes tm-bookmark-progress{50%{outline-color:transparent}}section{position:absolute;box-sizing:border-box;width:min(420px,calc(100vw - 16px));background:Canvas;border:1px solid color-mix(in srgb,CanvasText 22%,transparent);border-radius:10px;padding:10px 13px;box-shadow:0 3px 16px #0003;overflow:auto;overscroll-behavior:contain;pointer-events:auto}section[hidden],img[hidden]{display:none!important}header{display:flex;align-items:center;gap:5px;position:sticky;top:-10px;background:Canvas;z-index:1;padding:3px 0}header{padding-right:38px}#toggle[hidden]{display:none!important}strong{flex:1}#meta{font-size:12px;opacity:.9;margin:3px 0 8px}#meta .reading-bar{display:flex;height:8px;background:#64748b;border-radius:4px;overflow:hidden;justify-content:flex-end;margin-bottom:4px}#meta .reading-bar span{height:100%;background:#22a06b}#meta .reading-labels{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:2px;white-space:nowrap;font-size:clamp(9px,3vw,12px);font-variant-numeric:tabular-nums}#meta .reading-labels span:nth-child(2){text-align:center}#meta .reading-labels span:last-child{text-align:right}#body a{color:LinkText;text-decoration:underline}#body{overflow-wrap:anywhere;font-size:16px;line-height:1.6}#body p{margin:.55em 0}#body h1,#body h2,#body h3,#body h4{font-size:1.12em;line-height:1.35;margin:.85em 0 .35em}#body ul,#body ol{padding-inline-start:1.35em;margin:.4em 0}#body li{margin:.3em 0}#body code{white-space:pre-wrap;background:color-mix(in srgb,CanvasText 9%,Canvas);border-radius:3px;padding:0 .15em}#body pre{white-space:pre-wrap;margin:.5em 0}#body blockquote{margin:.5em 0;padding-inline-start:.7em;border-inline-start:3px solid currentColor}#retry{margin-top:8px;width:100%}#retry[hidden]{display:none!important}';
  icon=document.createElement('button');icon.id='toggle';icon.type='button';icon.innerHTML=svg;icon.title='書籤管理';icon.setAttribute('aria-label',icon.title);
  panel=document.createElement('section');panel.hidden=true;panel.setAttribute('role','region');panel.setAttribute('aria-label','書籤管理');
  const head=document.createElement('header'),title=document.createElement('strong');title.textContent='書籤管理';
  const collapse=document.createElement('button');collapse.type='button';collapse.textContent='−';collapse.title='收合書籤管理';collapse.setAttribute('aria-label',collapse.title);
  const close=document.createElement('button');close.type='button';close.textContent='×';close.title='隱藏本頁圖示';close.setAttribute('aria-label',close.title);
  head.append(title,collapse,close);meta=document.createElement('div');meta.id='meta';body=document.createElement('div');body.id='body';body.setAttribute('aria-live','polite');
  readingNotice=document.createElement('div');readingNotice.id='reading-notice';readingNotice.setAttribute('role','status');readingNotice.style.cssText='font-size:13px;white-space:pre-wrap;margin:6px 0;color:CanvasText';
  retry=document.createElement('button');retry.id='retry';retry.type='button';retry.textContent='產生精讀摘要';retry.hidden=true;
  deleteReadingButton=document.createElement('button');deleteReadingButton.type='button';deleteReadingButton.textContent='刪除精讀摘要';deleteReadingButton.hidden=true;
  deleteReadingButton.style.cssText='margin-top:8px;color:#c43d32';
  deleteReadingButton.addEventListener('click',()=>void deleteReading());
  const manageLinks=document.createElement('nav');manageLinks.setAttribute('aria-label','開啟書籤後台');
  manageLinks.style.cssText='display:flex;flex-wrap:wrap;gap:6px 12px;margin:4px 0 8px';
  function managementLink(label){
   const link=document.createElement('a');link.textContent=label;link.target='_blank';link.rel='noopener noreferrer';
   link.style.cssText='color:LinkText;text-decoration:underline;padding:4px 0;overflow-wrap:anywhere';
   manageLinks.append(link);return link;
  }
  fullManage=managementLink('完整書籤管理 ↗');
  manage=managementLink('快速書籤管理 ↗');
  pageState=document.createElement('div');pageState.setAttribute('aria-live','polite');pageState.style.cssText='font-size:13px;margin:4px 0';
  pageActions=document.createElement('div');pageActions.style.cssText='display:flex;flex-wrap:wrap;gap:6px;margin:4px 0 8px';
  pageImage=document.createElement('img');pageImage.alt='書籤圖片';pageImage.hidden=true;pageImage.referrerPolicy='no-referrer';pageImage.style.cssText='display:block;float:right;max-width:35%;max-height:110px;object-fit:contain;margin:0 0 6px 8px;border-radius:4px';pageImage.addEventListener('error',()=>{pageImage.hidden=true;});
  panel.append(head,pageState,manageLinks,pageActions,meta,pageImage,body,readingNotice,retry,deleteReadingButton);root.append(style,icon,panel);document.documentElement.append(host);
  icon.style.setProperty('touch-action','none','important');
  let drag=null,suppressClick=false;
  icon.addEventListener('pointerdown',event=>{
   if(!event.isPrimary||event.button!==0)return;
   suppressClick=false;
   const rect=host.getBoundingClientRect(),v=viewport();
   drag={id:event.pointerId,x:event.clientX,y:event.clientY,left:rect.left-(v.x+8*v.s),top:rect.top-(v.y+8*v.s),anchor:documentAnchor?{...documentAnchor}:null};
   try{icon.setPointerCapture?.(event.pointerId);}catch{}
  });
  icon.addEventListener('pointermove',event=>{
   if(!drag||drag.id!==event.pointerId)return;
   const dx=event.clientX-drag.x,dy=event.clientY-drag.y;
   if(!suppressClick&&Math.hypot(dx,dy)<6)return;
   suppressClick=true;manualOffset={x:drag.left+dx,y:drag.top+dy};
   if(pinched&&drag.anchor)documentAnchor={x:drag.anchor.x+dx,y:drag.anchor.y+dy};
   place();
  });
  const endDrag=event=>{if(drag?.id===event.pointerId)drag=null;};
  icon.addEventListener('pointerup',endDrag);icon.addEventListener('pointercancel',endDrag);icon.addEventListener('lostpointercapture',endDrag);
  icon.addEventListener('click',()=>{if(suppressClick){suppressClick=false;return;}touched=true;if(pageBusy)return;if(pageError||lastError||busy||data?.generating){restorePanel();return;}if(!isPublished()||!pageChecked){void publishPage();return;}expanded=!expanded;render();place();if(expanded)void lookupReading();});
  collapse.addEventListener('click',()=>{touched=true;expanded=false;render();});
  close.addEventListener('click',()=>{touched=true;hidden=true;expanded=false;render();});
  retry.addEventListener('click',()=>{touched=true;expanded=false;showReadingResult=true;void generate(true);});
  let placementQueued=false;
  const queuePlacement=()=>{
   if(!window.requestAnimationFrame){place();return;}
   if(placementQueued)return;
   placementQueued=true;
   window.requestAnimationFrame(()=>{placementQueued=false;place();});
  };
  window.addEventListener('scroll',queuePlacement,{passive:true});window.addEventListener('resize',queuePlacement,{passive:true});window.visualViewport?.addEventListener('resize',queuePlacement,{passive:true});window.visualViewport?.addEventListener('scroll',queuePlacement,{passive:true});
  document.addEventListener('touchstart',startPinch,{capture:true,passive:true});
  document.addEventListener('touchmove',startPinch,{capture:true,passive:true});
  document.addEventListener('touchend',endPinch,{capture:true,passive:true});
  document.addEventListener('touchcancel',endPinch,{capture:true,passive:true});
  window.addEventListener('pageshow',place);window.addEventListener('focus',place);
  render();place();queuePlacement();
  // Recover a removed host even when the panel was expanded; preserve manual hide.
  // The hit test remains limited to a visible, collapsed panel.
  setInterval(maintainPanel,4000);
 }
 function updateManagementLinks(){
  const id=String(pageItem?.id||'');
  const known=/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id)?encodeURIComponent(id):'';
  fullManage.textContent=known?'此筆完整書籤管理 ↗':'完整書籤管理 ↗';
  manage.textContent=known?'此筆快速書籤管理 ↗':'快速書籤管理 ↗';
  fullManage.href='https://christorng.idv.tw/bookmarks/admin/'+(known?'?edit='+known:'');
  manage.href='https://christorng.idv.tw/bookmarks/admin/quick/'+(known?'?id='+known:'');
 }
 function renderReadingMarkdown(target,text){
  const frag=document.createDocumentFragment();
  const inline=(node,value)=>{
   const pattern=/`([^`\n]+)`|\\\((.+?)\\\)|\\\[(.+?)\\\]|\$\$([^$\r\n]+?)\$\$|\$(?![\s$])([^$\r\n]+?)(?<![\s\\])\$(?![\d$])|\*\*([^*\n]+)\*\*|__([^_\n]+)__|\*([^*\n]+)\*/g;
   let last=0;
   for(const m of value.matchAll(pattern)){
    node.append(document.createTextNode(value.slice(last,m.index)));
    const tex=m[2]??m[3]??m[4]??m[5];
    if(tex!==undefined){
     const math=document.createElement('span');math.className='notranslate';
     try{if(typeof katex==='undefined'||tex.length>4000)throw Error('math');katex.render(tex,math,{output:'mathml',displayMode:!!(m[3]||m[4]),throwOnError:true,trust:false,maxExpand:1000,maxSize:20});}
     catch{math.textContent=m[0];}
     node.append(math);
    }else{
     const child=document.createElement(m[1]?'code':m[6]||m[7]?'strong':'em');
     child.textContent=m[1]||m[6]||m[7]||m[8];node.append(child);
    }
    last=m.index+m[0].length;
   }
   node.append(document.createTextNode(value.slice(last)));
  };
  let list=null,paragraph=null,code=null;
  const lines=String(text||'').split(/\r?\n/);
  for(let i=0;i<lines.length;i++){
   const line=lines[i];
   if(!code&&/^\s*(\$\$|\\\[)\s*$/.test(line)){
    const close=line.trim()==='$$'?'$$':'\\]';
    let end=i+1;
    while(end<lines.length&&lines[end].trim()!==close)end++;
    if(end<lines.length){
     list=paragraph=null;
     const block=document.createElement('div');block.style.overflowX='auto';
     const tex=lines.slice(i+1,end).join('\n');
     try{if(typeof katex==='undefined'||tex.length>4000)throw Error('math');katex.render(tex,block,{output:'mathml',displayMode:true,throwOnError:true,trust:false,maxExpand:1000,maxSize:20});}
     catch{block.textContent=lines.slice(i,end+1).join('\n');}
     frag.append(block);i=end;continue;
    }
   }
   if(/^\s*```/.test(line)){list=paragraph=null;if(code){code=null;}else{code=document.createElement('pre');frag.append(code);}continue;}
   if(code){code.append(document.createTextNode(line+'\n'));continue;}
   if(!line.trim()){list=paragraph=null;continue;}
   const heading=line.match(/^\s*(#{1,6})\s+(.+)$/),item=line.match(/^\s*([-+*]|\d+[.)])\s+(.+)$/);
   if(heading){
    list=paragraph=null;const h=document.createElement('h'+Math.min(6,heading[1].length));
    const link=heading[2].match(/^\[((?:\\.|[^\]])+)\]\((https?:\/\/[^\s)]+)\)$/);
    let url;try{if(link)url=new URL(link[2]);}catch{}
    if(url&&url.hash&&identity(url.href)===identity(source)){
     const a=document.createElement('a');a.href=url.href;inline(a,link[1].replace(/\\([\[\]\\])/g,'$1'));
     a.addEventListener('click',event=>{
      if(event.ctrlKey||event.metaKey||event.shiftKey||event.altKey)return;
      const hash=url.hash.slice(1);let target=null;
      try{
       if(hash.startsWith(':~:text=')){
        const phrase=decodeURIComponent(hash.slice(8));
        const matches=[...document.querySelectorAll('h1,h2,h3,h4,h5,h6')].filter(el=>(el.textContent||'').replace(/\s+/g,' ').trim()===phrase);
        if(matches.length===1)target=matches[0];
       }else if(identity(currentUrl())===identity(source))target=document.getElementById(decodeURIComponent(hash));
      }catch{}
      touched=true;expanded=false;render();
      if(target){event.preventDefault();target.scrollIntoView({block:'start',behavior:'instant'});}
     });h.append(a);
    }else inline(h,heading[2].replace(/^\[S\d+\]\s*/,''));
    frag.append(h);continue;
   }
   if(item){paragraph=null;const tag=/^\d/.test(item[1])?'ol':'ul';if(!list||list.localName!==tag){list=document.createElement(tag);frag.append(list);}const li=document.createElement('li');inline(li,item[2]);list.append(li);continue;}
   list=null;
   if(/^\s*>\s?/.test(line)){paragraph=null;const q=document.createElement('blockquote');inline(q,line.replace(/^\s*>\s?/,''));frag.append(q);continue;}
   if(!paragraph){paragraph=document.createElement('p');frag.append(paragraph);}else paragraph.append(document.createElement('br'));
   inline(paragraph,line);
  }
  target.replaceChildren(frag);
 }
 function render(){
  if(!host)return;
  host.setAttribute('data-tm-panel-open',String(expanded));
  host.setAttribute('data-tm-page-busy',String(pageBusy||busy||!!data?.generating));
  // Other installed versions of the shared scroll controller may use the old selector.
  if(pageBusy||busy||data?.generating){host.style.setProperty('translate','none','important');host.style.setProperty('visibility','visible','important');}
  else{host.style.removeProperty('translate');host.style.removeProperty('visibility');}
  if(hidden||(!expanded&&!autoRaised))releaseRaisedPanel();
  syncVisibility();panel.hidden=!expanded;icon.hidden=expanded;icon.setAttribute('aria-expanded',String(expanded));icon.dataset.busy=String(pageBusy||busy||!!data?.generating);
  renderPageActions();
  updateManagementLinks();
  icon.textContent=isPublished()?'●':pageItem?'○':pageError?'!':'?';
  icon.style.color=pageError?'#c43d32':isPublished()||pageItem?'#22a06b':'';
  icon.title=busy||data?.generating?(readingPhase||'正在產生精讀摘要'):lastError?'精讀摘要失敗：'+lastError:pageBusy?pagePhase:pageError?'處理失敗：'+pageError+'（按一下查看處理方式）':isPublished()?'已公開 · 檢視書籤':'按一下公開書籤';
  if(!secret){icon.textContent='?';icon.title='尚未設定書籤 Token · 按一下設定';}
  icon.setAttribute('aria-label',icon.title);
  if(pageError||lastError&&!busy&&!data?.generating)icon.textContent='!';
  if(pageBusy&&!pageItem)icon.textContent='?';
  const image=pageItem?.image_url;
  if(image&&/^https:\/\//i.test(image)){if(pageImage.getAttribute('src')!==image){pageImage.hidden=false;pageImage.src=image;}}
  else{pageImage.hidden=true;pageImage.removeAttribute('src');}
  if(!expanded)return;
  deleteReadingButton.hidden=!data?.summary||busy||!!data?.generating;
  // Always show the generation error independently of the short summary.
  readingNotice.textContent=busy||data?.generating?(readingPhase||'正在產生精讀摘要…'):lastError||data?.error||'';
  readingNotice.style.color=lastError&&!busy?'#c43d32':'CanvasText';
  if(!data?.tracked){
   meta.textContent=pageItem?.title_zh||pageItem?.title||'';
   if(pageItem?.summary)renderReadingMarkdown(body,pageItem.summary);else body.textContent='加入後可直接公開、推薦、寫隨筆或留待處理。';
   retry.hidden=!pageItem||busy||!!data?.generating;return;
  }
  const reading=data?.reading_summary;
  if(reading){
   const reduction=Number.isFinite(reading.reduction_percent)?reading.reduction_percent:null;
   const labels=document.createElement('div');labels.className='reading-labels';
   const fmt=n=>Number.isFinite(n)&&n>=0?(n.toLocaleString('zh-TW')+' 字'):'未知 字';
   const remaining=reduction===null?null:Math.max(0,100-reduction);
   for(const text of ['原文 '+fmt(reading.original?.chars),remaining===null?'剩餘未知':'剩餘 '+remaining+'%','摘要 '+fmt(reading.summary_metrics?.chars)]){
    const el=document.createElement('span');el.textContent=text;labels.append(el);
   }
   meta.replaceChildren();
   if(reduction!==null){
    const bar=document.createElement('div');bar.className='reading-bar';bar.setAttribute('aria-hidden','true');
    const green=document.createElement('span');green.style.width=Math.min(100,remaining)+'%';bar.append(green);meta.append(bar);
   }
   meta.append(labels);
  }else meta.textContent=Number.isFinite(data?.chars)?'原文 '+(data.chars.toLocaleString('zh-TW')+' 字'+(data.english?' · '+data.english.toLocaleString('zh-TW')+' words':'')):'文章長度未知';
  const deep=data?.summary||(busy&&partialSummary?partialSummary:'');
  const markdown=pageItem?.summary||deep||'';
  if(markdown){renderReadingMarkdown(body,markdown);if(deep&&pageItem?.summary){const heading=document.createElement('h3');heading.textContent='精讀摘要';const section=document.createElement('div');renderReadingMarkdown(section,deep);body.append(heading,section);}}else body.textContent=busy||data?.generating?'正在產生精讀摘要…':lastError||data?.error||'按下按鈕產生精讀摘要。';
  retry.hidden=!!data?.summary||busy||!!data?.generating;
 }
 async function deleteReading(){
  if(busy||!data?.summary||data?.generating||!window.confirm('刪除這筆精讀摘要？普通摘要、分類與書籤將保留。'))return;
  busy=true;lastError='';partialSummary='';readingPhase='正在刪除精讀摘要';clearTimeout(pollTimer);render();
  try{accept(await request('delete',source));}
  catch(e){lastError=e.message;}
  finally{busy=false;readingPhase='';render();}
 }
 function accept(value){
  data=value;
  lastError=value?.error||'';render();
 }
 async function lookupReading(){
  if(busy||!pageItem)return;
  try{
   const value=await request('lookup',source);if(busy)return;accept(value);
   if(value.generating){attempt=0;poll();}
  }catch(e){lastError=e.message;render();}
 }
 function finishReading(){
  if(showReadingResult){expanded=true;showReadingResult=false;place();}
  render();
 }
 function poll(){
  clearTimeout(pollTimer);if(attempt++>=75){lastError='尚未確認摘要完成，請重新開啟管理面板查詢。';finishReading();return;}
  pollTimer=setTimeout(async()=>{
   try{
    const v=await request('lookup',source);accept(v);
    if(v.generating)poll();else{if(!v.summary&&!lastError)lastError='摘要尚未完成，可再次重試。';finishReading();}
   }catch(e){lastError=e.message;finishReading();}
  },4000);
 }
 async function generate(manual){
  if(busy||data?.generating||data?.summary)return;
  busy=true;lastError='';partialSummary='';readingPhase='正在擷取完整正文';expanded=false;render();place();
  try{
   await new Promise(blogBookmarksAfterPaint);
   const value=await request('lookup',source);accept(value);
   if(data?.summary)return;
   if(data?.generating){attempt=0;poll();return;}
   if(!data?.tracked)throw Error('尚未找到這筆書籤，請先加入書籤。');
   let content='';
   const captured=extract(true,500000);
   if(!data?.has_body||data.source!=='browser'||bookmarkCaptureIsBetter(captured,data.chars))content=captured;
   // If DOM extraction is incomplete, explicitly ask the same protected API
   // to fetch a semantic article root. Do not silently leave only the lookup.
   readingPhase='正在產生精讀摘要';render();
   const result=await request('manual',source,content,delta=>{partialSummary+=delta;if(expanded)render();},stage=>{readingPhase=stage;render();});
   accept(result);
   if(result.generating){attempt=0;poll();}
   else if(!result.summary&&!lastError)lastError='未取得精讀摘要，可重試。';
  }catch(e){
   lastError=e.message;
   // A lost transport response is not proof that the server failed.
   try{const value=await request('lookup',source);if(value.summary||value.generating){accept(value);if(value.generating){attempt=0;poll();}}}catch{}
  }finally{busy=false;readingPhase='';if(!data?.generating)finishReading();else render();}
 }
 async function begin(manual=false){
  if(started||starting)return;
  starting=true;
  try{
   source=currentUrl();if(!source)return;
   make();started=Boolean(host);
   if(manual&&host)restorePanel();
  }finally{starting=false;}
 }
 if(typeof GM_registerMenuCommand==='function')GM_registerMenuCommand('書籤管理：顯示／恢復',restorePanel);
 function scan(){if(!started&&!host)void begin();}
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',scan,{once:true});else scan();
 window.addEventListener('pageshow',scan);window.addEventListener('focus',()=>{
  const next=GM_getValue('blog-bookmarks-ingest-token','');
  if(next!==secret){secret=next;if(host)render();}
  scan();
 });
 // Archive verification and client-rendered canonical links can appear late.
 let scans=0;const watch=setInterval(()=>{if(started||++scans>40){clearInterval(watch);return;}scan();},1500);
})();
// END READING_INSIGHTS

// BEGIN EDGE SCROLL CONTROLS
(function installEdgeScrollControls() {
    'use strict';
    if (window.top !== window.self || typeof window.addEventListener !== 'function') return;
    const marker = 'tm-edge-scroll-controls-style';
    function install() {
        const html = document.documentElement;
        if (!html || typeof html.setAttribute !== 'function' || !document.getElementById ||
            document.getElementById(marker)) return;
        const groups = [
            ['up', '#tm-shared-floating-menu[data-floating-expanded="false"]', '#tm-reading-insights:not([data-tm-panel-open="true"]):not([data-tm-page-busy="true"])', '#tm-yt-speed-overlay:not(.tm-yt-speed-overlay--fullscreen)'],
            ['down', '#tm-webdiag-host:not([data-open="true"]) #tm-webdiag-toggle', '#auto-open-new-articles-all-toggle', '#tm-hacker-news-comments[style*="position: fixed"]']
        ];
        const style = document.createElement('style');
        style.id = marker;
        const hidden = 'html[data-tm-edge-scroll-hidden="true"]';
        style.textContent = groups.map(([direction, ...selectors]) => {
            const base = selectors.join(', ');
            const targets = selectors.map(s => hidden + ' ' + s);
            const distance = 'var(--tm-edge-scroll-distance, 100dvh)';
            const shift = direction === 'up' ? '0 calc(-1 * ' + distance + ')' :
                '0 ' + distance;
            return base + ' { transition: translate 220ms ease, visibility 0s, color 160ms ease !important; }\n' +
                targets.join(', ') + ' { translate: ' + shift + ' !important; visibility: hidden !important; transition: translate 220ms ease, visibility 0s 220ms !important; pointer-events: none !important; }\n' +
                targets.map(s => s + ' *').join(', ') + ' { pointer-events: none !important; }';
        }).join('\n') + '\n@media (prefers-reduced-motion: reduce) { ' +
            groups.flatMap(g => g.slice(1)).flatMap(s => [s, hidden + ' ' + s]).join(', ') +
            ' { transition: none !important; } }' + ' ' +
            groups.flatMap(g => g.slice(1)).flatMap(s => [
                'html.tm-fullscreen-game-view-active ' + s,
                'html:has(#tm-webdiag-host[data-open="true"]) ' + s
            ]).join(', ') + ' { transition: none !important; }';
        html.appendChild(style);
        const viewport = window.visualViewport;
        // A zoomed reader can pan vertically without moving the layout
        // scroller. Track that motion for visibility only; docking is
        // still handled independently in layout viewport coordinates.
        const rootY = () => Math.max(0, window.scrollY || 0,
            document.scrollingElement?.scrollTop || 0, viewport?.pageTop || 0);
        const scale = () => viewport?.scale || 1;
        let lastY = rootY(), direction = 0, travel = 0, isHidden = false;
        let lastScale = scale(), touchingMultiple = false, activeScroller = null;
        const nested = new WeakMap();
        const rootTarget = t => !t || t === window || t === viewport || t === document || t === html ||
            t === document.body || t === document.scrollingElement;
        const mainScroller = t => t && !rootTarget(t) &&
            t.clientHeight >= (window.innerHeight || html.clientHeight || 1) * .65 &&
            t.scrollHeight > t.clientHeight + 8 &&
            !t.closest?.('#tm-shared-floating-menu, #tm-webdiag-host, #tm-reading-insights');
        const setHidden = value => {
            if (value === isHidden) return;
            isHidden = value;
            if (value && document.querySelectorAll) {
                for (const [edge, ...selectors] of groups) {
                    for (const el of document.querySelectorAll(selectors.join(', '))) {
                        const rect = el.getBoundingClientRect?.();
                        if (!rect) continue;
                        const height = Math.max(window.innerHeight || 0, html.clientHeight || 0);
                        const distance = Math.max(12, edge === 'up' ? rect.bottom + 12 : height - rect.top + 12);
                        el.style?.setProperty('--tm-edge-scroll-distance', distance + 'px');
                    }
                }
            }
            html.setAttribute('data-tm-edge-scroll-hidden', String(value));
        };
        const resetMotion = () => {
            lastY = rootY();
            lastScale = scale();
            activeScroller = null;
            direction = travel = 0;
        };
        const scroll = event => {
            const target = event?.target;
            let y, previous;
            if (rootTarget(target)) { y = rootY(); previous = lastY; lastY = y; }
            else if (mainScroller(target)) {
                y = Math.max(0, target.scrollTop || 0);
                previous = nested.get(target);
                nested.set(target, y);
                if (previous === undefined) return;
            } else return;
            // Ignore the pinch itself and the final scale change. A
            // one-finger scroll must work again at the resulting zoom.
            if (touchingMultiple || Math.abs(scale() - lastScale) > 0.001) {
                resetMotion();
                return;
            }
            if (y <= 1) { direction = travel = 0; setHidden(false); return; }
            const delta = (y - previous) * scale();
            if (!delta) return;
            const scroller = rootTarget(target) ? document : target;
            const sign = Math.sign(delta);
            if (activeScroller !== scroller || direction !== sign) {
                activeScroller = scroller;
                direction = sign;
                travel = 0;
            }
            travel += Math.abs(delta);
            // A short intentional reversal should reveal the controls
            // without needing to scroll back to the top of the article.
            if (travel >= (sign > 0 ? 12 : 6)) { setHidden(sign > 0); travel = 0; }
        };
        function seedScroller(event) {
            for (let t = event.target; t && !rootTarget(t); t = t.parentElement) {
                if (mainScroller(t)) { nested.set(t, Math.max(0, t.scrollTop || 0)); break; }
            }
        }
        document.addEventListener('scroll', scroll, { capture: true, passive: true });
        window.addEventListener('scroll', scroll, { passive: true });
        viewport?.addEventListener?.('scroll', scroll, { passive: true });
        document.addEventListener('wheel', seedScroller, { capture: true, passive: true });
        document.addEventListener('touchstart', event => {
            seedScroller(event);
            if (event.touches?.length >= 2) {
                touchingMultiple = true; resetMotion();
            }
        }, { capture: true, passive: true });
        const endTouch = event => {
            if (touchingMultiple && (!event.touches || event.touches.length < 2)) {
                touchingMultiple = false; resetMotion();
            }
        };
        document.addEventListener('touchend', endTouch, { capture: true, passive: true });
        document.addEventListener('touchcancel', endTouch, { capture: true, passive: true });
        window.addEventListener('pageshow', () => { resetMotion(); setHidden(false); });
    }
    if (document.documentElement) install();
    else document.addEventListener('DOMContentLoaded', install, { once: true });
})();
// END EDGE SCROLL CONTROLS

})();
// END TM SCRIPT EXECUTION GATE
