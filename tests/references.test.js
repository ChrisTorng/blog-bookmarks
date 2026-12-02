import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeReferences,validate} from '../src/data.js';
import {findHnDiscussion,lookupReference,previewReferenceSummary} from '../src/references.js';
import {bookmarkArticleHtml} from '../src/public-content.js';
import {rss} from '../src/feeds.js';

test('empty references are the default; several URLs dedupe and normalize',()=>{
  assert.deepEqual(validate({url:'https://example.org'}).references,[]);
  assert.deepEqual(normalizeReferences([
    {url:'https://example.org/a#top',title:'測試'},
    {url:'https://example.org/a',title:'duplicate'},
    {url:'https://news.ycombinator.com/item?id=123',title:'HN',kind:'hacker-news'}
  ]),[
    {url:'https://example.org/a',title:'測試',kind:'link'},
    {url:'https://news.ycombinator.com/item?id=123',title:'HN',kind:'hacker-news'}
  ]);
  assert.throws(()=>normalizeReferences([{url:'javascript:alert(1)'}]),/HTTP/);
  assert.equal(normalizeReferences([{url:'https://example.org',kind:'hacker-news'}])[0].kind,'link');
});
test('HN lookup chooses most discussed EXACT matching article, not nearby URLs',async()=>{
  const transport=async()=>new Response(JSON.stringify({hits:[
    {url:'https://example.org/post/other',title:'Wrong',objectID:'45',num_comments:500},
    {url:'https://example.org/post?id=1',title:'Same original',objectID:'46',num_comments:12},
    {url:'https://example.org/post?id=1',title:'More comments',objectID:'47',num_comments:100},
    {url:'https://example.org/post?id=2',title:'Wrong query',objectID:'48',num_comments:900}
  ]}),{headers:{'Content-Type':'application/json'}});
  assert.deepEqual(await findHnDiscussion(['https://example.org/post?id=1'],transport),
    {url:'https://news.ycombinator.com/item?id=47',title:'More comments',kind:'hacker-news'});
  assert.equal((await findHnDiscussion(['https://example.org/post?id=3'],transport)),null);
});
test('manual link fetches a real page title; unavailable fetch keeps an editable host fallback',async()=>{
  const transport=async()=>new Response('<title>Some public reference</title>',{headers:{'Content-Type':'text/html'}});
  assert.deepEqual(await lookupReference({type:'title',url:'https://example.org/reference'},transport),
    {found:true,reference:{url:'https://example.org/reference',title:'Some public reference',kind:'link'}});
  const blocked=async()=>new Response('forbidden',{status:403});
  assert.deepEqual(await lookupReference({type:'title',url:'https://example.org/restricted'},blocked),
    {found:false,reference:{url:'https://example.org/restricted',title:'example.org',kind:'link'}});
});

test('summarizes the GitHub README as a preview without including repository navigation',async()=>{
  const url='https://github.com/AlexITC/piano-practice-app';
  const prose='Load MIDI files to practise each passage with a piano keyboard. '.repeat(3).trim();
  const summary='這個網頁工具可以讀取 MIDI 檔案，並依使用者在鋼琴上實際彈奏的音符練習各個段落。';
  const env={AI:{run:async(_model,{messages})=>{
    assert.deepEqual(JSON.parse(messages[1].content),{title:'Piano Practice',url,article:prose});
    return {response:summary};
  }}};
  const transport=async(address,{redirect})=>{
    assert.equal(address,url);
    assert.equal(redirect,'manual');
    return new Response(`<main><nav>Files</nav><article class="markdown-body entry-content"><p>${prose}</p></article></main>`,
      {headers:{'Content-Type':'text/html'}});
  };
  assert.deepEqual(await previewReferenceSummary(env,{url,title:'Piano Practice'},transport),{summary,saved:false});
});

test('falls back to the public GitHub README API when the repository page lacks a README',async()=>{
  const requestUrls=[];
  const transport=async(url,init)=>{
    requestUrls.push(url);
    if(requestUrls.length===1)return new Response('<main><p>'+('Repository file listing. '.repeat(10))+'</p></main>',
      {headers:{'Content-Type':'text/html'}});
    assert.equal(init.redirect,'error');
    assert.equal(init.headers.Accept,'application/vnd.github.raw+json');
    return new Response('This project reads and visualizes MIDI events for practice. '.repeat(3),
      {headers:{'Content-Type':'application/vnd.github.raw+json; charset=utf-8'}});
  };
  const env={AI:{run:async(_model,{messages})=>{
    assert.match(JSON.parse(messages[1].content).article,/visualizes MIDI/);
    return {response:'這個專案會讀取 MIDI 音符並加以視覺化，讓使用者可依照畫面練習鋼琴曲目。'};
  }}};
  await previewReferenceSummary(env,{url:'https://github.com/AlexITC/piano-practice-app?tab=readme-ov-file'},transport);
  assert.deepEqual(requestUrls,[
    'https://github.com/AlexITC/piano-practice-app?tab=readme-ov-file',
    'https://api.github.com/repos/AlexITC/piano-practice-app/readme'
  ]);
});

test('an ordinary reference uses its own article, while blocked and invalid sources do not call AI',async()=>{
  const url='https://example.org/reference';
  const prose='A separate reference explains the evidence and describes the research in detail. '.repeat(3).trim();
  const page=content=>new Response(`<main><p>${content}</p></main>`,{headers:{'Content-Type':'text/html'}});
  let calls=0;
  const env={AI:{run:async(_model,{messages})=>{
    calls++;
    assert.equal(JSON.parse(messages[1].content).article,prose);
    return {response:'這份參考資料說明了研究取得的證據，也詳細記錄了方法與後續可以驗證的問題。'};
  }}};
  assert.equal((await previewReferenceSummary(env,{url},()=>page(prose))).saved,false);
  await assert.rejects(previewReferenceSummary(env,{url},()=>page('This trainer needs a screen at least 1024 px wide')),/找不到足夠/);
  await assert.rejects(previewReferenceSummary(env,{url:'https://127.0.0.1'},()=>assert.fail()),/公開 HTTPS/);
  assert.equal(calls,1);
});

test('a linked Hacker News post summarizes the author text without fetching comments',async()=>{
  const article='The author explains a concrete project and how it works. '.repeat(3).trim();
  const transport=async url=>{
    assert.equal(url,'https://hacker-news.firebaseio.com/v0/item/123.json');
    return Response.json({type:'story',kids:[456],text:`<p>${article}</p>`});
  };
  const env={AI:{run:async(_model,{messages})=>{
    assert.equal(JSON.parse(messages[1].content).article,article);
    return {response:'作者介紹了這個工具的實作方式，並透過專案中的具體範例展示功能如何運作。'};
  }}};
  assert.equal((await previewReferenceSummary(env,{url:'https://news.ycombinator.com/item?id=123'},transport)).saved,false);
});

test('public HTML and RSS show optional reference labels and Hacker News icon',()=>{
  const item={id:'1',slug:'story',title:'文章',url:'https://example.org',status:3,
    status_at:'2026-11-12',tags:[],references:[
      {url:'https://news.ycombinator.com/item?id=123',title:'Discussion topic',kind:'hacker-news'},
      {url:'https://example.net/extended',title:'延伸閱讀',kind:'link'}
    ]};
  const html=bookmarkArticleHtml(item);
  assert.match(html,/Hacker News 留言/);
  assert.match(html,/news.ycombinator.com\/favicon.ico/);
  assert.match(html,/延伸閱讀/);
  assert.match(html,/noopener noreferrer/);
  assert.ok(!bookmarkArticleHtml({...item,references:[]}).includes('延伸參考網址'));
  assert.match(rss([item],'https://christorng.idv.tw'),/Hacker News 留言/);
});
