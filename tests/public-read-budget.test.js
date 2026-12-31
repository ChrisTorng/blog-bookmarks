import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {adjacentBookmarks,list,publicFeedItems,publicSitemapEntries} from '../src/data.js';

function fixture(){
 const sql=new DatabaseSync(':memory:');
 const migrations=new URL('../migrations/',import.meta.url);
 for(const path of readdirSync(migrations).filter(p=>p.endsWith('.sql')&&!p.startsWith('0015')).sort())
  sql.exec(readFileSync(new URL(path,migrations),'utf8'));
 const migration=readFileSync(new URL('0015_public_total.sql',migrations),'utf8');
 const insert=sql.prepare("INSERT INTO bookmarks(id,url,normalized_url,title,created_at,updated_at,stage,slug,published_at) VALUES(?,?,?,?,?,?,?,?,?)");
 const insertRow=(id,stage,stamp)=>insert.run(id,'https://example.org/'+id,'https://example.org/'+id,id,stamp,stamp,stage,id,stage>=3?stamp:null);
 sql.exec("INSERT INTO tags(id,name) VALUES ('alpha','Alpha');");
 for(let n=0;n<250;n++){
  const id=String(n).padStart(3,'0');
  insertRow(id,n%5,'2026-11-'+String(1+n%25).padStart(2,'0')+'T12:00:00Z');
  if(n%2)sql.prepare("INSERT INTO bookmark_tags(bookmark_id,tag_id) VALUES(?,'alpha')").run(id);
 }
 const log=[];
 return {sql,migration,insertRow,log,db:{prepare(text){
  log.push(text);
  const stmt=sql.prepare(text);
  const make=(params=[])=>({bind:(...ps)=>make(ps),first:async()=>stmt.get(...params),all:async()=>({results:stmt.all(...params)})});
  return make();
 }}};
}

test('public totals stay exact across visibility changes, insertions and deletion',async()=>{
 const {sql,migration,insertRow,db,log}=fixture();
 const baseline=await list(db,{includeReading:false});
 assert.equal(baseline.total,100);
 sql.exec(migration);
 log.length=0;
 const viaCounter=await list(db,{includeReading:false});
 assert.deepEqual(viaCounter,baseline);
 assert.ok(!log.some(x=>x.includes('COUNT(*)')));
 sql.exec("UPDATE bookmarks SET stage=3 WHERE id='002'; UPDATE bookmarks SET stage=2 WHERE id='003'; UPDATE bookmarks SET stage=3 WHERE id='004'; DELETE FROM bookmarks WHERE id='008'");
 insertRow('extra',4,'2026-11-02T12:00:00Z');
 assert.equal(sql.prepare('SELECT n FROM bookmark_public_total').get().n,100);
 assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM bookmarks WHERE stage>=3').get().n,100);
});

test('selected IDs preserve pagination, categories, date filters and feed order',async()=>{
 const {sql,migration,db,log}=fixture();sql.exec(migration);
 const ord="published_at";
 const all=sql.prepare("SELECT id FROM bookmarks WHERE stage>=3 ORDER BY "+ord+" DESC,id DESC").all().map(x=>x.id);
 assert.deepEqual((await list(db,{page:2,includeReading:false})).items.map(x=>x.id),all.slice(20,40));
 assert.ok(log.some(x=>x.includes('selected AS MATERIALIZED')));
 const tag=await list(db,{tag:'ALPHA',includeReading:false,sort:'old'});
 assert.equal(tag.total,50);
 assert.deepEqual(tag.items.map(x=>x.id),[...all].reverse().filter(id=>Number(id)%2).slice(0,20));
 const date=await list(db,{from:'2026-11-25',to:'2026-11-25',includeReading:false});
 assert.equal(date.total,10);
 const feed=await publicFeedItems(db);
 assert.deepEqual(feed.map(x=>x.id),all);
});

test('recommended feed selects stage 4 before limiting and uses the public order index',async()=>{
 const {sql,migration,insertRow,db,log}=fixture();sql.exec(migration);
 for(let i=0;i<110;i++)insertRow('ordinary-'+i,3,'2026-12-19T11:00:00Z');
 const feed=await publicFeedItems(db,'',{recommended:true});
 assert.equal(feed.length,50);
 assert.ok(feed.every(item=>item.status===4));
 assert.equal(log.filter(q=>q.includes('selected AS MATERIALIZED')).length,1);
 const query=log.find(q=>q.includes('selected AS MATERIALIZED'));
 assert.ok(sql.prepare('EXPLAIN QUERY PLAN '+query).all().some(r=>r.detail.includes('idx_bookmarks_public_published_at')));
 await assert.rejects(publicFeedItems(db,'alpha',{recommended:true}),/does not accept categories/);
});

test('Taipei timed edition uses genuine publication, includes start, excludes end, and never exposes clocks',async()=>{
 const {sql,insertRow,db,log}=fixture();
 for(const [id,stage,stamp] of [
  ['before',3,'2026-12-18T23:59:59.999Z'], ['start',4,'2026-12-19T00:00:00.000Z'],
  ['later',3,'2026-12-19T23:59:59.999Z'], ['end',4,'2026-12-20T00:00:00.000Z'],
  ['private',2,'2026-12-19T01:00:00.000Z']]){
  insertRow(id,stage,stamp);sql.prepare('UPDATE bookmarks SET published_at=? WHERE id=?').run(stamp,id);
 }
 sql.prepare("UPDATE bookmarks SET starred_at='2026-12-21T00:00:00.000Z' WHERE id='start'").run();
 const options={from:'2026-12-19T08:00',to:'2026-12-20T08:00',includeReading:false};
 const all=await list(db,options);
 assert.deepEqual(all.items.map(row=>row.id),['later','start']);
 assert.equal(all.total,2);
 const stars=await list(db,{...options,recommended:true});
 assert.deepEqual(stars.items.map(row=>row.id),['start']);
 assert.equal(stars.total,1);
 for(const row of all.items) {
  assert.match(row.published_at,/^\d{4}-\d{2}-\d{2}$/);
  assert.equal(row.read_at,null);
 }
 const planned=log.filter(q=>q.includes('COUNT(*)')||q.includes('selected AS MATERIALIZED'));
 for(const q of planned){
  const parameters=q.includes('selected AS MATERIALIZED') ? ['2026-12-19T00:00:00.000Z','2026-12-20T00:00:00.000Z',0] : ['2026-12-19T00:00:00.000Z','2026-12-20T00:00:00.000Z'];
  const plan=sql.prepare('EXPLAIN QUERY PLAN '+q).all(...parameters);
  assert.ok(plan.some(r=>/SEARCH b USING INDEX idx_bookmarks_public_published_at/.test(r.detail)),JSON.stringify(plan));
 }
});

test('repair or later recommendation does not move older bookmarks in any public surface',async()=>{
 const {sql,insertRow,db}=fixture();
 insertRow('first',4,'2026-12-17T16:01:00Z');
 insertRow('next',4,'2026-12-18T16:01:00Z');
 sql.exec("UPDATE bookmarks SET summary='Corrected summary',updated_at='2026-12-21T00:00:00Z',starred_at='2026-12-21T00:00:00Z' WHERE id='first'");
 assert.deepEqual((await list(db,{includeReading:false})).items.slice(0,2).map(b=>[b.id,b.status_at]),[['next','2026-12-19'],['first','2026-12-18']]);
 assert.equal((await list(db,{from:'2026-12-21',to:'2026-12-21',includeReading:false})).total,0);
 assert.equal((await list(db,{from:'2026-12-18',to:'2026-12-18',includeReading:false})).items[0].id,'first');
 for(const recommended of [false,true]){
   const feed=await publicFeedItems(db,'',{recommended});
   assert.deepEqual(feed.slice(0,2).map(b=>[b.id,b.status_at]),[['next','2026-12-19'],['first','2026-12-18']]);
 }
 assert.equal((await adjacentBookmarks(db,'first')).next.id,'next');
 assert.equal((await publicSitemapEntries(db)).find(row=>row.slug==='first').status_at,'2026-12-18');
});

test('RSS has one permanent clock for all, category and recommendation feeds, even after deletion',async()=>{
 const {sql,insertRow,db}=fixture();
 const first='2026-12-23T04:00:00.000Z';
 insertRow('a',3,first);
 insertRow('b',4,'2026-12-23T04:01:00.000Z');
 insertRow('c',4,'2026-12-23T04:02:00.000Z');
 sql.exec("INSERT INTO bookmark_tags(bookmark_id,tag_id) VALUES('a','alpha'),('c','alpha')");
 const full=await publicFeedItems(db);
 const clocks=Object.fromEntries(full.slice(0,3).map(b=>[b.id,b.rss_published_at]));
 assert.deepEqual(clocks,{c:'2026-12-22T16:02:00Z',b:'2026-12-22T16:01:00Z',a:'2026-12-22T16:00:00Z'});
 for(const subset of [await publicFeedItems(db,'alpha'),await publicFeedItems(db,'',{recommended:true})])
  for(const row of subset.filter(x=>x.id in clocks))assert.equal(row.rss_published_at,clocks[row.id]);
 sql.exec("UPDATE bookmarks SET stage=4,updated_at='2026-12-24T00:00:00Z',starred_at='2026-12-24T00:00:00Z',summary='edited' WHERE id='a'; UPDATE bookmarks SET stage=2 WHERE id='b'; UPDATE bookmarks SET stage=4 WHERE id='b'; DELETE FROM bookmarks WHERE id='c'");
 insertRow('d',3,'2026-12-23T04:03:00.000Z');
 const again=await publicFeedItems(db);
 assert.deepEqual(again.slice(0,3).map(b=>[b.id,b.rss_published_at]),[['d','2026-12-22T16:03:00Z'],['b',clocks.b],['a',clocks.a]]);
 const selected=await list(db,{includeReading:false});
 assert.ok(selected.items.every(x=>!('rss_published_at' in x)));
});
test('RSS migration ranks all historic first-publication events, including hidden rows, and assigns on first public transition',()=>{
 const sql=new DatabaseSync(':memory:');
 sql.exec("CREATE TABLE bookmarks(id TEXT PRIMARY KEY,stage INTEGER,published_at TEXT); INSERT INTO bookmarks VALUES('third',4,'2026-12-23T03:00:00Z'),('second',2,'2026-12-23T02:00:00Z'),('first',3,'2026-12-23T01:00:00Z'),('draft',1,NULL)");
 const migration=readFileSync(new URL('../migrations/0017_bookmark_rss_publication.sql',import.meta.url),'utf8');
 sql.exec(migration);
 sql.exec("UPDATE bookmarks SET stage=3,published_at='2026-12-23T04:00:00Z' WHERE id='draft'; UPDATE bookmarks SET stage=3 WHERE id='second'");
 assert.deepEqual(sql.prepare('SELECT bookmark_id,ordinal FROM bookmark_rss_publications ORDER BY ordinal').all().map(r=>[r.bookmark_id,r.ordinal]),[['first',0],['second',1],['third',2],['draft',3]]);
 sql.exec(migration);
 assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM bookmark_rss_publications').get().n,4);
});
