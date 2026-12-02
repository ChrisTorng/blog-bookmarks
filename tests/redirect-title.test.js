import test from 'node:test';
import assert from 'node:assert/strict';
import { cacheRedirectTitle } from '../src/redirect-title.js';

function cache() {
  const entries = new Map();
  return {entries, db:{prepare(sql) {
    return {bind(key, value, updated_at) {
      if (sql.startsWith('SELECT')) return {first:async () => entries.get(key)};
      return {run:async () => {
        entries.set(key, {value, updated_at});
        return {meta:{changes:1}};
      }};
    }};
  }}};
}

test('a title from the alternate page is cached per URL, separately from the original', async () => {
  const {db,entries} = cache();
  const item = {url:'https://publisher.org/story',redirect_url:'https://example.org/mirror'};
  let fetched = 0;
  const transport = async (url, options) => {
    fetched++;
    assert.equal(url, item.redirect_url);
    assert.equal(options.redirect, 'manual');
    return new Response(`<meta property='og:title' content="Mirror's article &amp; transcript"><title>Generic mirror site</title>`, {headers:{'Content-Type':'text/html'}});
  };
  assert.equal(await cacheRedirectTitle(db,item,transport),true);
  assert.equal(entries.get('redirect-title:'+item.redirect_url).value,"Mirror's article & transcript");
  assert.equal(await cacheRedirectTitle(db,item,transport),false);
  assert.equal(fetched,1);
});

test('archive submission and interstitial pages fall back to their URL', async () => {
  const {db,entries} = cache();
  const original = 'https://publisher.org/story';
  const submission = 'https://archive.is/submit/?url='+encodeURIComponent(original);
  const snapshot = 'https://archive.is/sample';
  let fetched = 0;
  const transport = async () => {
    fetched++;
    return new Response('<title>Just a moment...</title>', {headers:{'Content-Type':'text/html'}});
  };
  assert.equal(await cacheRedirectTitle(db,{url:original,redirect_url:submission},transport),false);
  assert.equal(fetched,0);
  assert.equal(await cacheRedirectTitle(db,{url:original,redirect_url:snapshot},transport),false);
  assert.equal(fetched,1);
  assert.equal(entries.get('redirect-title:'+snapshot).value,'');
});
