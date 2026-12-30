import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {selectArticleRoot} from '../src/article-root.js';
const script=readFileSync(new URL('../tampermonkey/BlogBookmarks.user.js',import.meta.url),'utf8');
const paragraph='This substantial technical paragraph explains an implementation with concrete details and evidence.';
const content='<h2>Start</h2>'+Array.from({length:12},()=>'<p>'+paragraph+'</p>').join('')+'<h2>Final section</h2><p>End sentinel.</p>';
const comments='<div id="comments"><article class="comment"><div class="markdown-body"><p>'+paragraph.repeat(500)+'</p><p>COMMENT SENTINEL</p></div></article></div>';
const related='<article><p>Recommended card sentinel</p><p>'+paragraph+'</p></article>';
test('server selects actual Markdown body even when article tags only describe related cards',()=>{
 const html='<main><div class="markdown-body">'+content+'</div>'+comments+related+'</main>';
 const body=selectArticleRoot(html);
 assert.ok(body.includes('Final section')&&body.includes('End sentinel.'));
 assert.doesNotMatch(body,/COMMENT SENTINEL|Recommended card sentinel/);
});
test('server backs off from a tiny article card to multi-paragraph main, ignoring nested comments',()=>{
 const html='<main><div class="unknown-content">'+content+'</div>'+comments+related+'</main>';
 const body=selectArticleRoot(html);
 assert.ok(body.includes('End sentinel.'));
 assert.doesNotMatch(body,/COMMENT SENTINEL/);
});
test('server prefers a legitimate short article over noisy page shell',()=>{
 const html='<main><article><p>Short legitimate source.</p></article><nav><p>'+paragraph.repeat(100)+'</p></nav>'+comments+'</main>';
 assert.equal(selectArticleRoot(html),'<p>Short legitimate source.</p>');
});
test('browser ranks markdown body above recommendations and excludes a comment root',()=>{
 const helper=script.slice(script.indexOf('const BOOKMARK_BODY_ROOTS'),script.indexOf('function structuredBookmarkText'));
 const {choose,better}=new Function(helper+';return {choose:chooseBookmarkArticle,better:bookmarkCaptureIsBetter};')();
 function root(text,prose,kind,ignored=false){
  return {text,prose,closest:()=>ignored?{}:null,matches:sel=>kind==='named'?sel.includes('.markdown-body'):kind==='article'?sel==='article':false};
 }
 const main=root('main'.repeat(2400),12,'main'),body=root('body'.repeat(2200),12,'named'),card=root('card'.repeat(45),2,'article'),comment=root('x'.repeat(100000),100,'named',true);
 assert.equal(choose([main,card,comment,body],e=>e,true).text,body.text);
 assert.equal(choose([main,card,comment],e=>e,true).text,main.text);
 assert.equal(better(body.text,201),true);
 assert.equal(better('too short',8800),false);
});
