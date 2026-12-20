import {test} from 'node:test';
import assert from 'node:assert/strict';
import {bookmarkAdminHub,hubPath,isBookmarkAdminHub} from '../src/admin-hub.js';
const origin='https://christorng.idv.tw';
const req=(p=hubPath,method='GET')=>new Request(origin+p,{method});
const ok={authenticate:async()=>true};

test('protected directory is narrow, never available anonymously or in the cached entrypoint',async()=>{
  assert.equal(isBookmarkAdminHub(hubPath),true);
  assert.equal(isBookmarkAdminHub(hubPath.slice(0,-1)),true);
  for(const path of ['/admin/','/bookmarks/admin/','/bookmarks/admin/hub/public','/bookmarks/','/bookmarks/feed.xml'])
    assert.equal(isBookmarkAdminHub(path),false);
  for(const auth of [{},{authenticate:async()=>false},{...ok,cached:true}]){
    const out=await bookmarkAdminHub(req(),{},auth);
    assert.equal(out.status,401);
    assert.doesNotMatch(await out.text(),/newsletter|drafts|Kit/);
    assert.equal(out.headers.get('cache-control'),'private, no-store');
  }
});

test('owner-only directory lists verified endpoints and cannot frame, script, post or redirect outside the hub',async()=>{
  const response=await bookmarkAdminHub(req(),{},ok);
  const doc=await response.text();
  assert.equal(response.status,200);
  assert.equal(response.headers.get('content-type'),'text/html; charset=utf-8');
  assert.match(response.headers.get('content-security-policy'),/default-src 'none'.*frame-ancestors 'none'/);
  assert.match(response.headers.get('x-robots-tag'),/noindex/);
  assert.match(response.headers.get('cache-control'),/no-store/);
  assert.doesNotMatch(doc,/<(?:script|form|iframe)\b/i);
  const paths=[...doc.matchAll(/href="([^"]+)"/g)].map(m=>m[1]);
  assert.deepEqual(paths,['/notes/editor/','/notes/editor/newsletter/','/bookmarks/admin/','/bookmarks/admin/quick/','/bookmarks/admin/triage/','/bookmarks/admin/repair/','/drafts/','https://app.kit.com/campaigns']);
  assert.equal((await bookmarkAdminHub(req(hubPath,'HEAD'),{},ok)).body,null);
  assert.equal((await bookmarkAdminHub(req(hubPath,'POST'),{},ok)).status,405);
  const redirect=await bookmarkAdminHub(req(hubPath.slice(0,-1)+'?next=https://example.com'),{},ok);
  assert.equal(redirect.status,308);
  assert.equal(redirect.headers.get('location'),hubPath);
});
