import test from 'node:test';
import assert from 'node:assert/strict';
import {preferredRedirect,primaryUrl,isManagedRedirect,ARCHIVE_TODAY_HOSTS,INTERNET_ARCHIVE_HOSTS,useUnwall} from '../src/redirect.js';
import {validate,byUrl} from '../src/data.js';

test('current policy matches X viewer order and deterministic transformations',()=>{
 assert.equal(preferredRedirect('https://x.com/person/status/123?foo=bar'),'https://lightbrd.com/person/status/123');
 assert.equal(preferredRedirect('https://old.reddit.com/r/javascript/?sort=hot'),'https://www.reddit.com/r/javascript/?sort=hot');
 assert.equal(preferredRedirect('https://github.com/user/repo?tab=readme-ov-file'),'https://github.com/user/repo');
 assert.equal(preferredRedirect('https://arxiv.org/pdf/2411.01234.pdf'),'https://arxiv.org/html/2411.01234');
 assert.equal(preferredRedirect('https://example.com/path'),null);
});
test('all old X-viewer candidates and null destinations dynamically follow the current policy',()=>{
 const url='https://x.com/a/status/7?foo=bar';
 for(const host of ['nitter.tiekoetter.com','nitter.meowing.monster','lightbrd.com','twstalker.com','xnologin.com','shitter.thepixora.com']){
  const redirect_url='https://'+host+'/a/status/7';
  assert.equal(primaryUrl({url,redirect_url}),'https://lightbrd.com/a/status/7');
  assert.equal(validate({url,redirect_url}).redirect_url,null);
 }
 assert.equal(primaryUrl({url,redirect_url:null}),'https://lightbrd.com/a/status/7');
 assert.equal(primaryUrl({url:'https://nitter.tiekoetter.com/a/status/7',redirect_url:null}),'https://lightbrd.com/a/status/7');
 assert.equal(primaryUrl({url:'https://nitter.tiekoetter.com/i/article/123',redirect_url:null}),'https://x.com/i/article/123');
 assert.equal(preferredRedirect('https://x.com/i/article/123'),null);
 assert.equal(primaryUrl({url:'https://example.com',redirect_url:null}),'https://example.com');
 // A different post, arbitrary URL, or fixed archive is not silently rewritten.
 for(const target of ['https://nitter.tiekoetter.com/a/status/8','https://example.org/mirror','https://archive.is/ab123','https://web.archive.org/web/20261201000000/https://x.com/a/status/7']){
  assert.equal(primaryUrl({url,redirect_url:target}),target);
  assert.equal(isManagedRedirect(url,target),false);
 }
});
test('validate preserves original URL, names and pinned alternative only',()=>{
 const url='https://x.com/a/status/7?foo=bar#article';
 const b=validate({url,title:'一篇文章',title_zh:'一篇文章',title_original:'An article',tags:['AI']});
 assert.equal(b.url,url);assert.equal(b.redirect_url,null);
 assert.equal(b.title_original,'An article');assert.equal(b.title_zh,'一篇文章');assert.deepEqual(b.tags,['AI']);
 assert.throws(()=>validate({url:'https://example.com',redirect_url:'javascript:alert(1)'}));
 assert.equal(validate({url,redirect_url:'https://archive.is/permanent'}).redirect_url,'https://archive.is/permanent');
});
test('existing publisher defaults prefer Unwall when supported, then their legacy archive rules',()=>{
 assert.equal(ARCHIVE_TODAY_HOSTS.size,12);
 assert.equal(INTERNET_ARCHIVE_HOSTS.size,13);
 for(const host of [...ARCHIVE_TODAY_HOSTS,...INTERNET_ARCHIVE_HOSTS]){
  const original='https://'+host+'/story?x=1';
  const expected=useUnwall(new URL(original))?'https://unwall.app/'+original.slice(8):
   ARCHIVE_TODAY_HOSTS.has(host)?'https://archive.is/submit/?url='+encodeURIComponent(original):'https://web.archive.org/'+original;
  assert.equal(preferredRedirect(original),expected);
  for(const saved of ['https://web.archive.org/'+original,'https://archive.is/submit/?url='+encodeURIComponent(original)])
   assert.equal(primaryUrl({url:original,redirect_url:saved}),expected);
 }
 assert.equal(preferredRedirect('https://www.bbc.co.uk/a'),null);
 assert.equal(preferredRedirect('http://www.bbc.com/a'),null);
 assert.equal(preferredRedirect('https://web.archive.org/https://www.bbc.com/a'),null);
});
test('sensitive or non-article publisher routes do not redirect to a reader',()=>{
 for(const url of ['https://www.bbc.com/','https://www.bbc.com/login','https://www.bbc.com/story?token=secret','https://www.bbc.com:443@evil.com/a','https://user:pass@www.bbc.com/story'])
  assert.equal(preferredRedirect(url),null);
});
test('historical archive lookup follows policy, concrete snapshot stays pinned and original untouched',()=>{
 const url='https://nymag.com/intelligencer/article/story.html?ref=home#article';
 const source=url.split('#')[0];
 const expected='https://unwall.app/'+source.slice(8);
 for(const target of [null,'https://web.archive.org/'+source,'https://archive.is/submit/?url='+encodeURIComponent(source)]){
  const row=validate({url,redirect_url:target});
  assert.equal(row.url,url);assert.equal(row.redirect_url,null);assert.equal(primaryUrl(row),expected);
 }
 for(const target of ['https://archive.is/T0atg','https://web.archive.org/web/20261201000000/'+source]){
  assert.equal(validate({url,redirect_url:target}).redirect_url,target);
  assert.equal(primaryUrl({url,redirect_url:target}),target);
 }
 // A manually supplied generic archive for an unrecognised publisher remains available.
 const other='https://example.org/story',alt='https://archive.is/submit/?url='+encodeURIComponent(other);
 assert.equal(primaryUrl({url:other,redirect_url:alt}),alt);
});
test('English-only title stays original; Chinese title is stored only when available',()=>{
 const english=validate({url:'https://example.org/a',title:'Original English title',title_zh:null,title_original:'Original English title'});
 assert.equal(english.title,'Original English title');assert.equal(english.title_zh,null);assert.equal(english.title_original,'Original English title');
 const translated=validate({url:'https://example.org/b',title:'繁體中文標題',title_original:'English headline'});
 assert.equal(translated.title_zh,'繁體中文標題');assert.equal(translated.title_original,'English headline');
});
test('new viewer alias finds a single old tracked original without overwriting the source',async()=>{
 const row={id:'fixture',url:'https://twitter.com/a/status/7?s=20',normalized_url:'https://twitter.com/a/status/7?s=20',redirect_url:'https://nitter.tiekoetter.com/a/status/7',tags:'[]'};
 const db={prepare:sql=>({bind:(...params)=>({
  first:async()=>null,
  all:async()=>{assert.ok(sql.includes('normalized_url>=?'));assert.ok(params.includes('https://twitter.com/a/status/7?'));return {results:[row]};}
 })})};
 const result=await byUrl(db,'https://lightbrd.com/a/status/7');
 assert.equal(result.id,'fixture');assert.equal(result.url,row.url);assert.equal(result.redirect_url,'https://lightbrd.com/a/status/7');
});

test('directory-only sites stay original, including old automatic candidates',()=>{
 for(const original of ['https://www.tomshardware.com/pc-components/example','https://www.bbc.co.uk/a']){
  assert.equal(useUnwall(new URL(original)),true);
  assert.equal(preferredRedirect(original),null);
  assert.equal(primaryUrl({url:original,redirect_url:null}),original);
  assert.equal(primaryUrl({url:original,redirect_url:'https://unwall.app/'+original.slice(8)}),original);
  const manual='https://web.archive.org/'+original;
  assert.equal(primaryUrl({url:original,redirect_url:manual}),manual);
 }
});
