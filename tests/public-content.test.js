import test from 'node:test'
import assert from 'node:assert/strict'
import { bookmarkArticleHtml, renderSummary } from '../src/public-content.js'
import { rss } from '../src/feeds.js'

const categories=[{id:'tech',name:'Tech',name_zh:'科技',count:1}]
const item={
  id:'7b746260-8314-48ac-87f1-541426562c35',
  slug:'my-psychophysics-as-a-bilateral-cochlear-implant-user',
  title:'我作為雙側人工電子耳使用者的心理物理學',
  title_original:'My psychophysics as a bilateral cochlear implant user',
  url:'https://claude.ai/artifact/abc',
  status:4,status_at:'2026-11-07',rss_published_at:'2026-11-06T16:00:00Z',tags:['Tech'],
  summary:'[Hacker news 討論](https://news.ycombinator.com/item?id=50381033)\n\n**重點**與 ![小圖](https://example.org/image.png)\n\n<script>alert(1)</script>'
}

test('public permalink and RSS share safe rendered bookmark content',()=>{
  const html=bookmarkArticleHtml(item,categories)
  const feed=rss([item],'https://christorng.idv.tw','','',categories)
  assert.match(html, /<a href="https:\/\/news\.ycombinator\.com\/item\?id=50381033" target="_blank" rel="noopener noreferrer"[^>]*>Hacker news 討論<svg/)
  assert.ok(html.includes('<strong>重點</strong>'))
  assert.ok(html.includes('<img src="https://example.org/image.png" alt="小圖"'))
  assert.ok(html.includes('My psychophysics as a bilateral cochlear implant user'))
  assert.doesNotMatch(html,/claude\.&#8203;ai/);
  assert.ok(html.includes('#科技'))
  assert.match(html, /bookmark-recommended-star[^>]*aria-hidden="true"[^>]*>★<\/span>/)
  assert.match(html,/bookmark-original-favicon/)
  assert.ok(!html.includes('<script>'))
  assert.ok(!html.includes('[Hacker news 討論]('))
  assert.match(feed, /<content:encoded><!\[CDATA\[<article[^>]*>.*bookmark-layout-list/s)
  assert.ok(feed.includes('<category>科技</category>'))
  const withReference=bookmarkArticleHtml({...item,tags:['Tech','Tech']},categories,'<article><h2>隨筆內容</h2></article>','/bookmarks/'+item.slug+'/')
  assert.match(withReference, /<p class="entry-reference-label"[^>]*><strong>引用隨筆<\/strong><\/p>/)
  assert.doesNotMatch(withReference, /書籤永久連結/)
  assert.match(withReference, /<h1[^>]*>(?:<span[^>]*>★<\/span> )?<a[^>]*href="\/bookmarks\/[^"]+"[^>]*>/)
  assert.match(withReference, /#科技<\/a> <a[^>]+>#科技<\/a>/)
  assert.ok(feed.includes('/bookmarks/'+item.slug+'/'))
  assert.ok(feed.includes('&lt;article'))
})

test('unsafe Markdown cannot inject scripts or javascript links into public HTML',()=>{
  const html=renderSummary('[bad](javascript:alert(1)) <img src=x onerror=alert(1)>','https://example.org/')
  assert.doesNotMatch(html, /<img src=x|href="javascript:/)
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/)
})

test('external relative Markdown links resolve relative to bookmarked source',()=>{
  assert.ok(renderSummary('[read](/blog/post)','https://example.org/parent').includes('href="https://example.org/blog/post"'))
})

test('remote thumbnail appears once in permalink, RSS and embedded HTML; mobile follows title',()=>{
  const withImage={...item,image_url:'https://hackernews.betacat.io/image/sample.webp'};
  const html=bookmarkArticleHtml(withImage,categories);
  const rssXml=rss([withImage],'https://christorng.idv.tw','','',categories);
  assert.match(html, /src="https:\/\/hackernews\.betacat\.io\/image\/sample\.webp"/);
  assert.match(html, /bookmark-layout-detail bookmark-layout-with-image/);
  assert.ok(html.indexOf('<h1') < html.indexOf('sample.webp'));
  assert.ok(html.indexOf('sample.webp') < html.indexOf('bookmark-summary'));
  assert.match(rssXml, /bookmark-layout-list bookmark-layout-with-image/);
  assert.equal((html.match(/sample\.webp/g)||[]).length,1);
  assert.doesNotMatch(bookmarkArticleHtml({...item,image_url:null},categories),/bookmark-layout-with-image|sample.webp/);
  assert.doesNotMatch(bookmarkArticleHtml({...item,image_url:'javascript:alert(1)'},categories),/javascript:alert/);
});


test('public page admin action opens the exact bookmark; RSS and embedded defaults omit it',()=>{
  const html=bookmarkArticleHtml(item,categories,'','',true);
  assert.ok(html.includes('href="/bookmarks/admin/?edit='+item.id+'"'));
  assert.ok(html.includes('後台管理'));
  assert.ok(!bookmarkArticleHtml(item,categories).includes('/bookmarks/admin/'));
  assert.ok(!rss([item],'https://christorng.idv.tw','','',categories).includes('/bookmarks/admin/'));
});

test('list links to reading summary; RSS single entries and detail include the complete content',()=>{
  const entry={...item,reading_summary:{summary:'完整精讀內容',reduction_percent:92}};
  const list=bookmarkArticleHtml(entry,categories,'','',false,{showReading:false});
  assert.doesNotMatch(list,/完整精讀內容|書籤永久連結/);
  assert.match(list,/<h1[^>]*>(?:<span[^>]*>★<\/span> )?<a[^>]*href="\/bookmarks\/[^"]+\/"/);
  assert.match(list,/<p class="mt-1 text-sm leading-snug"><a[^>]*href="https:\/\/claude.ai\/artifact\/abc" target="_blank"/);
  assert.match(bookmarkArticleHtml(entry,categories),/完整精讀內容/);
  assert.match(bookmarkArticleHtml(entry,categories),/id="reading-summary"/);
  const feed=rss([entry],'https://christorng.idv.tw','','',categories);
  assert.match(feed,/完整精讀內容/);
  assert.match(feed,/id="reading-summary"/);
  assert.match(list,/<\/p>\s*<p class="bookmark-reading-line"><a[^>]+#reading-summary">原文縮減至 8% 精讀摘要<\/a><\/p>/);
  assert.doesNotMatch(feed,/class="bookmark-reading-line"/);
});


test('canonical short embed keeps both title destinations and never exposes long reading summary',()=>{
  const entry={...item,reading_summary:{summary:'LONG_READING_SUMMARY'}};
  const html=bookmarkArticleHtml(entry,categories,'',bookmarkPermalinkForTest(entry),false,{showReading:false});
  assert.doesNotMatch(html,/LONG_READING_SUMMARY|書籤永久連結/);
  assert.match(html,/<h1[^>]*>(?:<span[^>]*>★<\/span> )?<a[^>]*href="\/bookmarks\/[^"]+"[^>]*>/);
  assert.match(html,/<p class="mt-1 text-sm leading-snug"><a[^>]*target="_blank"/);
  assert.match(html,/#科技/);
});
function bookmarkPermalinkForTest(entry){return '/bookmarks/'+entry.slug+'/'}

test('source favicon immediately follows original title and mobile and RSS order date/category, title, source, image, summary',()=>{
  const entry={...item,image_url:'https://example.org/thumbnail.webp',reading_summary:{summary:'LONG_READING_SUMMARY'}};
  for(const options of [{},{showReading:false},{mathMode:'rss'}]){
    const html=bookmarkArticleHtml(entry,categories,'','',false,options);
    const titleEnd=html.indexOf('</a></p>',html.indexOf('My psychophysics as a bilateral cochlear implant user'));
    assert.ok(titleEnd>=0);
    assert.match(html, /<a[^>]*href="https:\/\/claude\.ai\/artifact\/abc"[^>]*><img[^>]*bookmark-original-favicon[^>]*>My psychophysics/);
    assert.ok(html.indexOf('entry-tags')<html.indexOf('bookmark-heading'));
    assert.ok(html.indexOf('bookmark-original-favicon')<html.indexOf('thumbnail.webp'));
    assert.ok(html.indexOf('thumbnail.webp')<html.indexOf('bookmark-summary'));
    assert.equal((html.match(/google\.com\/s2\/favicons/g)||[]).length,1);
  }
  const xml=rss([entry],'https://christorng.idv.tw','','',categories);
  assert.match(xml, /<a[^>]*href="https:\/\/claude\.ai\/artifact\/abc"[^>]*><img[^>]*google\.com\/s2\/favicons[^>]*>My psychophysics/);
});

test('public bookmark variants keep the original and alternative destinations independently accessible',()=>{
  const alternate='https://archive.is/submit/?url=https%3A%2F%2Fclaude.ai%2Fartifact%2Fabc&test=2';
  const entry={...item,redirect_url:alternate,preferred_url:alternate,image_url:'https://example.org/thumb.webp'};
  const url=alternate.replace('&','&amp;');
  const titled={...entry,redirect_title:'Archive view <verified>'};
  const html=bookmarkArticleHtml(titled,categories);
  assert.match(html, /href="https:\/\/claude\.ai\/artifact\/abc"[^>]+><img[^>]*bookmark-original-favicon[^>]*>My psychophysics/);
  assert.match(html, /href="https:\/\/claude\.ai\/artifact\/abc"[^>]+aria-label="開啟原始文章"/);
  const archiveLink=`替代網址 <a href="${url}" target="_blank" rel="noopener noreferrer"`;
  for(const output of [html,bookmarkArticleHtml(entry),rss([titled],'https://christorng.idv.tw')]){
    assert.ok(output.includes(archiveLink));
    assert.ok(output.includes('overflow-wrap:anywhere">Archive.today<')||output.includes('overflow-wrap:anywhere">Archive view &lt;verified&gt;<'));
  }
  assert.match(html,/Archive view &lt;verified&gt;/);
  for(const [target,label] of [
    ['https://web.archive.org/'+item.url,'Web Archive'],
    ['https://archive.ph/snapshot','Archive.today'],
    ['https://archive.today.example.org/another/article','archive.today.example.org'],
  ]){
    assert.match(bookmarkArticleHtml({...item,preferred_url:target}),new RegExp(`>${label.replaceAll('.','\\.')}<svg`));
  }
  assert.doesNotMatch(bookmarkArticleHtml({...item,preferred_url:item.url}),/替代網址/);
  assert.doesNotMatch(bookmarkArticleHtml({...item,redirect_url:'javascript:alert(1)'}),/替代網址|javascript:/);
});

test('recommendation RSS has one audience and its canonical item links and GUIDs stay unchanged',()=>{
 const ordinary=rss([item,{...item,id:'ordinary',slug:'ordinary',status:3,title:'普通書籤'}],'https://christorng.idv.tw','','',categories);
 const recommended=rss([item],'https://christorng.idv.tw','','',categories,{}, {recommended:true});
 assert.match(ordinary,/<title>所有書籤 RSS \| ChrisTorng 學習天地<\/title>/);
 assert.match(recommended,/<title>推薦書籤 RSS \| ChrisTorng 學習天地<\/title>/);
 assert.match(recommended,/<link>https:\/\/christorng\.idv\.tw\/bookmarks\/<\/link>/);
 assert.equal(recommended.match(/<guid[^>]*>.*?<\/guid>/)?.[0],ordinary.match(/<guid[^>]*>.*?<\/guid>/)?.[0]);
 assert.doesNotMatch(recommended,/<category>/);
 assert.match(recommended,/<item><title>★ 我作為雙側人工電子耳使用者的心理物理學<\/title>/);
 assert.match(ordinary,/<item><title>★ 我作為雙側人工電子耳使用者的心理物理學<\/title>/);
 assert.match(ordinary,/<item><title>普通書籤<\/title>/);
 for(const xml of [ordinary,recommended]){
   const bodies=[...xml.matchAll(/<content:encoded><!\[CDATA\[([\s\S]*?)\]\]><\/content:encoded>/g)].map(x=>x[1]);
   assert.match(bodies[0],/<h1[^>]*><span[^>]*bookmark-recommended-star[^>]*>★<\/span> <a/);
   assert.equal((bodies[0].match(/bookmark-recommended-star/g)||[]).length,1);
   if(bodies[1])assert.doesNotMatch(bodies[1],/bookmark-recommended-star/);
 }
});

test('favicon is inside the actual source link; no separate short URL is shown',()=>{
 const html=bookmarkArticleHtml({...item,title:'重讀 Vetta',title_original:'Rereading Vetta',url:'https://example.org/articles/vetta'},categories,'','',false,{showReading:false});
 assert.match(html,/<p[^>]*><a[^>]*href="https:\/\/example\.org\/articles\/vetta"[^>]*><img[^>]*bookmark-original-favicon[^>]*>Rereading Vetta<svg[^>]*>[\s\S]*?<\/svg><\/a><\/p>/);
 assert.match(html,/<a[^>]*href="https:\/\/example\.org\/articles\/vetta"[^>]*><img[^>]*bookmark-original-favicon[^>]*>Rereading Vetta/);
 assert.doesNotMatch(html,/<a[^>]*>example\.&#8203;org/);
});

test('RSS images remain plain HTTPS resources and do not rely on viewport or decoder hints',()=>{
 const entry={...item,image_url:'https://example.org/thumbnail.webp'};
 const web=bookmarkArticleHtml(entry,categories);
 const source=bookmarkArticleHtml(entry,categories,'','',false,{mathMode:'rss'});
 assert.match(web,/<img[^>]+thumbnail\.webp[^>]+loading="lazy"[^>]+decoding="async"/);
 assert.match(source,/<img[^>]+thumbnail\.webp[^>]+referrerpolicy="no-referrer"/);
 assert.doesNotMatch(source,/<img[^>]+(?:loading|decoding)=/);
 assert.match(source,/<\/a><p class="bookmark-rss-image-fallback"[^>]*><a href="\/bookmarks\/[^"/]+\/">在網站看圖片<\/a><\/p>/);
 assert.doesNotMatch(web,/在網站看圖片/);
});

test('RSS retains the saved thumbnail and applies the same HTTPS extension rule regardless of publisher',()=>{
 for(const [slug,url,image_url] of [
   ['bank-example','https://bank.example.org/story/','https://images.example.org/bank.WEBP?size=wide'],
   ['coway-example','https://scottjg.com/posts/example/','https://hackernews.betacat.io/image/deec1e22c7e942723b3c2d709d2d212c.webp'],
   ['ordinary-photo','https://www.beren.io/test/','https://images.example.org/story.jpg'],
 ]){
   const entry={...item,slug,url,image_url};
   const embedded=bookmarkArticleHtml(entry,categories,'','',false,{mathMode:'rss'});
   assert.ok(embedded.includes('src="'+image_url+'"'),slug);
   assert.ok(embedded.includes('google.com/s2/favicons?domain='+new URL(url).hostname),slug);
   assert.equal(embedded.includes('在網站看圖片'),/\.webp$/i.test(new URL(image_url).pathname),slug);
   assert.doesNotMatch(bookmarkArticleHtml(entry,categories),/在網站看圖片/);
 }
});

test('public bookmark cards and feed bodies omit the redundant media link but retain source and permalink',()=>{
 const href='/bookmarks/'+item.slug+'/';
 for(const options of [{},{showReading:false},{mathMode:'rss'}]){
  const block=bookmarkArticleHtml(item,categories,'','',false,options);
  const source=block.match(/<\/h1><div class="bookmark-origin min-w-0"><p[^>]*><a[^>]*href="([^"]+)"/);
  assert.ok(source);
  assert.equal(source[1],item.url);
  assert.ok(block.includes('href="'+href+'"'));
  assert.doesNotMatch(block,/bookmark-online-page|完整媒體及互動線上網頁/);
 }
 const feed=rss([item],'https://christorng.idv.tw','','',categories);
 assert.ok(feed.includes('<link>https://christorng.idv.tw'+href+'</link>'));
 assert.ok(feed.includes('href="'+item.url+'"'));
 assert.doesNotMatch(feed,/bookmark-online-page|完整媒體及互動線上網頁/);
});

test('web, embed and RSS share one localized date and category line without changing machine data',()=>{
 const web=bookmarkArticleHtml(item,categories,'','',false,{entryMeta:true});
 const embed=bookmarkArticleHtml(item,categories);
 const feed=rss([item],'https://christorng.idv.tw','','',categories);
 const recommended=rss([item],'https://christorng.idv.tw','','',categories,{}, {recommended:true});
 for(const html of [web,embed,feed,recommended]){
  assert.match(html,/<time[^>]*datetime="2026-11-07"[^>]*>2026\/11\/7<\/time> <span class="entry-tags"><a[^>]*href="(?:https:\/\/christorng\.idv\.tw)?\/bookmarks\/tags\/tech\/">#科技<\/a>/);
  assert.ok(html.indexOf('entry-tags')<html.indexOf('bookmark-summary'));
 }
 assert.match(web,/<h1 class="entry-title bookmark-heading /);
 assert.match(bookmarkArticleHtml(item,categories,'','',false,{entryMeta:true,layout:'list'}),/<h2 class="entry-list-title bookmark-heading /);
 assert.doesNotMatch(embed,/entry-title/);
 assert.match(feed,/<pubDate>Fri, 06 Nov 2026 16:00:00 GMT<\/pubDate>/);
 assert.match(feed,/<category>科技<\/category>/);
 assert.doesNotMatch(recommended,/<category>/);
 assert.match(recommended,/<pubDate>Fri, 06 Nov 2026 16:00:00 GMT<\/pubDate>/);
});

test('reference favicons coexist with one new-tab cue for every external text link',()=>{
 const hn='https://news.ycombinator.com/item?id=42';
 const ext={...item,url:'https://example.org/post',redirect_url:'https://archive.is/fixture',image_url:'https://example.org/image.webp',
   references:[{url:hn,title:'Discussion',kind:'hacker-news'},{url:'https://github.com/example/project',title:'Reference'},
     {url:'https://christorng.idv.tw/notes/',title:'站內隨筆'}],
   summary:'[摘要連結](https://example.org/one?x=1&y=2) [站內](https://christorng.idv.tw/about/) [信箱](mailto:contact@example.org) [![圖](https://example.org/chart.png)](https://example.org/image-only)'};
 const href=(html,url)=>[...html.matchAll(/<a\b[^>]*>.*?<\/a>/gs)].find(([a])=>a.includes('href="'+url+'"'))?.[0];
 for(const mode of ['web','rss']){
   const html=bookmarkArticleHtml(ext,categories,'','',false,{mathMode:mode});
   const hnLink=href(html,hn);
   assert.match(hnLink,/favicon\.ico/);
   assert.match(hnLink,/Hacker News 留言/);
   for(const url of [hn,'https://example.org/post','https://archive.is/fixture','https://github.com/example/project','https://example.org/one?x=1&amp;y=2']){
     const a=href(html,url);
     assert.match(a,/target="_blank" rel="noopener noreferrer"/);
     assert.equal((a.match(/data-external-link-icon=/g)||[]).length,1);
   }
   const imageOnly=href(html,'https://example.org/image-only');
   assert.match(imageOnly,/target="_blank"/);
   assert.doesNotMatch(imageOnly,/data-external-link-icon/);
   for(const url of ['/bookmarks/'+item.slug+'/','/bookmarks/tags/tech/','https://christorng.idv.tw/notes/','https://christorng.idv.tw/about/','mailto:contact@example.org']){
     const a=href(html,url);
     assert.ok(a,url);
     assert.doesNotMatch(a,/target="_blank"|data-external-link-icon/);
   }
 }
});

test('reading stats use truncated ten-thousands without changing ratio',()=>{
 const entry={...item,reading_summary:{summary:'完整精讀內容',original:{chars:225702},summary_metrics:{chars:936},reduction_percent:99}};
 const html=bookmarkArticleHtml(entry,categories);
 assert.match(html,/原文 22 萬字/);assert.match(html,/剩餘 1%/);assert.match(html,/摘要 936 字/);
 assert.doesNotMatch(html,/225702/);
});
