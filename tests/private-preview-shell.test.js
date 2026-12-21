import test from 'node:test';
import assert from 'node:assert/strict';
import {publicBookmarkPage} from '../src/public-page.js';

const item={id:'00000000-0000-4000-8000-000000000000',status:1,title:'Private test bookmark',url:'https://example.org/',summary:'Private test summary',tags:[],created_at:'2026-12-07'};
const req=new Request('https://example.test/bookmarks/api/admin/preview/?id='+item.id);

test('private preview remains readable and uncacheable without a legacy shell', async t=>{
  for(const mock of [
    async()=>new Response('missing',{status:404}),
    async()=>new Response('<html><body>No slot</body></html>',{headers:{'Content-Type':'text/html'}}),
    async()=>{throw new Error('origin unavailable')}
  ]){
    const original=globalThis.fetch;
    try{
      globalThis.fetch=()=>{throw Error('Do not use global fetch for a Workers route');};
      const r=await publicBookmarkPage(req,item,[],'',{}, {preview:true,previewShell:{fetch:mock}});
      assert.equal(r.status,200);
      assert.match(r.headers.get('Cache-Control'),/private.*no-store/);
      assert.match(r.headers.get('X-Robots-Tag'),/noindex/);
      const html=await r.text();
      assert.match(html,/Private test bookmark/);
      assert.match(html,/Private test summary/);
      assert.match(html,/管理員預覽/);
    }finally{globalThis.fetch=original;}
  }
});

test('authorized preview inserts the shared detail into a sterile Astro shell',async()=>{
 const previousFetch=globalThis.fetch, previousRewrite=globalThis.HTMLRewriter;
 const shell='<html><head><title>Empty shell</title></head><body><header class="site-header">Astro shell</header><article id="notes-content" data-bookmark-preview-shell="v1" class="reading legacy-reading live-detail"></article></body></html>';
 let requestCount=0;
 try {
   globalThis.fetch=()=>{throw Error('Unexpected global fetch');};
   const previewShell={fetch:async request=>{
     requestCount++;
     assert.equal(request.url,'https://example.test/bookmarks/bookmark-preview-shell-v1/');
     assert.equal(request.headers.get('Accept'),'text/html');
     assert.equal(request.headers.get('Authorization'),null);
     assert.equal(request.headers.get('Cookie'),null);
     assert.equal(request.redirect,'manual');
     return new Response(shell,{headers:{'Content-Type':'text/html','Cache-Control':'public','Cache-Tag':'public','ETag':'abc'}});
   }};
   globalThis.HTMLRewriter=class{
     on(selector,handler){if(selector==='#notes-content')this.slot=handler;return this;}
     transform(response){
       let fragment;
       this.slot.element({setInnerContent(value,opt){assert.equal(opt.html,true);fragment=value;}});
       return new Response(shell.replace('</article>',fragment+'</article>'),{headers:response.headers});
     }
   };
   const r=await publicBookmarkPage(req,{...item,tags:['ai'],image_url:'https://example.org/cover.jpg'},[{id:'ai',name:'AI',name_zh:'人工智慧'}],'',{}, {preview:true,previewShell});
   assert.equal(requestCount,1);
   assert.equal(r.headers.get('Cache-Control'),'private, no-store');
   assert.equal(r.headers.get('Referrer-Policy'),'no-referrer');
   assert.match(r.headers.get('X-Robots-Tag'),/noindex/);
   for(const key of ['etag','cache-tag']) assert.equal(r.headers.get(key),null);
   const html=await r.text();
   assert.match(html,/Astro shell/);
   assert.match(html,/class="entry-meta text-xs".*?<time[^>]+>2026\/12\/7<\/time>.*?entry-tags.*?#人工智慧/);
   assert.match(html,/class="entry-title bookmark-heading[^"]*"/);
   assert.match(html,/bookmark-layout-detail bookmark-layout-with-image/);
   assert.equal([...html.matchAll(/未公開/g)].length,1);
 } finally {globalThis.fetch=previousFetch;globalThis.HTMLRewriter=previousRewrite;}
});
