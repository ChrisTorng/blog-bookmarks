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
      globalThis.fetch=mock;
      const r=await publicBookmarkPage(req,item,[],'',{}, {preview:true});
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
