import test from 'node:test';
import assert from 'node:assert/strict';
import {needsLocalizedTitle,translateBookmarkTitle,localizeMissingTitle,isSiteNameTitle} from '../src/title-translation.js';
import {readFileSync,readdirSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
function database(){
 const sql=new DatabaseSync(':memory:');
 for(const file of readdirSync(new URL('../migrations/',import.meta.url)).sort())
   sql.exec(readFileSync(new URL('../migrations/'+file,import.meta.url),'utf8'));
 sql.exec("INSERT OR IGNORE INTO tags(id,name) VALUES('default','default'),('ai','AI'),('music','Music')");
 const db={
  prepare(query){const bind=(...args)=>{const s=sql.prepare(query);return {
   first:async()=>s.get(...args)||null,all:async()=>({results:s.all(...args)}),
   run:async()=>({meta:{changes:Number(s.run(...args).changes)}})
  }};return {...bind(),bind};},
  async batch(statements){sql.exec('BEGIN');try{const result=[];for(const s of statements)result.push(await s.run());sql.exec('COMMIT');return result;}catch(e){sql.exec('ROLLBACK');throw e;}}
 };
 return {db,sql};
}

import {create,get,patch} from '../src/data.js';
const original='Claude Opus 5.6 takes the #1 spot on the Artificial Analysis Intelligence Index';
const zh='Claude Opus 5.6 在 Artificial Analysis 智慧指數中奪得第一名';
const ai={run:async()=>({response:JSON.stringify({title:zh,name_only:false})})};
test('untranslated sentence is localized, actual product name is preserved',async()=>{
 assert.equal(await translateBookmarkTitle(ai,original),zh);
 assert.equal(await translateBookmarkTitle({run:async()=>({response:'{"title":"GPT-6.3 Astra","name_only":true}'})},'GPT-6.3 Astra'),'GPT-6.3 Astra');
 await assert.rejects(()=>translateBookmarkTitle({run:async()=>({response:JSON.stringify({title:original,name_only:true})})},original),/失敗/);
 assert.equal(needsLocalizedTitle({title:zh,title_zh:zh,title_original:original}),false);
 assert.equal(needsLocalizedTitle({title:original,title_zh:null,title_original:original}),true);
});
test('persist translation with original, preserve decisions, and reject stale concurrent write',async t=>{
 const {db,sql}=database();t.after(()=>sql.close());
 const {item}=await create(db,{url:'https://example.com/translation',title:original,title_original:original,summary:'這是一段足以描述文章的中文摘要，包含研究內容及評測重點。',tags:['AI']});
 await patch(db,item.id,{status:3},undefined,ai);
 const published=await get(db,item.id,true);
 assert.equal(published.title,zh);assert.equal(published.title_original,original);assert.equal(published.status,3);
 assert.equal(await localizeMissingTitle(db,ai,item),null);
 assert.equal((await get(db,item.id,true)).slug,published.slug);
});
test('AI failure does not publish an untranslated headline',async t=>{
 const {db,sql}=database();t.after(()=>sql.close());
 const {item}=await create(db,{url:'https://example.com/failure',title:original,title_original:original,summary:'這是一段足以描述文章的中文摘要，包含研究內容及評測重點。',tags:['AI']});
 await assert.rejects(()=>patch(db,item.id,{status:3},undefined,{run:async()=>{throw Error('unavailable')}}),/unavailable/);
 assert.equal((await get(db,item.id,true)).status,0);
});

test('domain-matched homepage proper name publishes without calling AI',async t=>{
 const {db,sql}=database();t.after(()=>sql.close());
 const summary='這是一段足以描述網頁的中文摘要，包含程式設計及歷史資訊。';
 const {item}=await create(db,{url:'https://www.qbasically.com/',title:'QBasically',title_original:'QBasically',summary,tags:['AI']});
 let calls=0;
 const result=await patch(db,item.id,{status:3},undefined,{run:async()=>{calls++;throw Error('unavailable')}});
 assert.equal(calls,0);
 assert.equal(result.status,3);
 assert.equal(result.title,'QBasically');
 assert.equal(result.title_zh,'QBasically');
 assert.equal(result.slug,'qbasically');
 assert.equal(result.summary,summary);
 assert.equal(isSiteNameTitle('Nature','https://nature.com/'),true);
 assert.equal(isSiteNameTitle('Nature','https://nature.com/article'),false);
 assert.equal(isSiteNameTitle('A new discovery','https://nature.com/'),false);
 assert.equal(isSiteNameTitle('News','https://example.com/'),false);
});
