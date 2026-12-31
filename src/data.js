import { bookmarkWindow } from './bookmark-window.js';
import { effectiveRedirect, isManagedRedirect, preferredRedirect, xPost, REDIRECT_TITLE_KEY } from './redirect.js';
import { ensureSlug, translatedBookmarkSlug } from './slug.js';
import { needsSummaryRepair } from './metadata.js';
import {needsLocalizedTitle,localizeMissingTitle} from './title-translation.js';
import { attachPublicReading } from './reading-format.js';
// Recommendation and edit times must never move an already published entry.
const publicStamp = `CASE WHEN b.stage>=3 THEN COALESCE(b.published_at,b.created_at) ELSE b.created_at END`;
const fields = `b.id,b.slug,b.rss_guid,b.url,b.normalized_url,b.redirect_url,b.title,b.title_original,b.title_zh,b.summary,b.image_url,b.source,b.reference_links,CASE WHEN b.stage=1 AND b.deferred=1 THEN 5 ELSE b.stage END AS status,b.created_at,b.updated_at,b.read_at,b.published_at,b.starred_at, ${publicStamp} AS status_at,COALESCE((SELECT json_group_array(t.name) FROM bookmark_tags bt JOIN tags t ON t.id=bt.tag_id WHERE bt.bookmark_id=b.id),'[]') AS tags,
  NULLIF((SELECT value FROM bookmark_settings WHERE key='${REDIRECT_TITLE_KEY}'||b.redirect_url),'') AS redirect_title`;
const decode = row => {
  if(!row)return row;
  const {reference_links,...rest}=row;
  const redirect=effectiveRedirect(row);
  // Keep API clients on the resolved destination even if they still read
  // redirect_url. The raw value is retained only internally/admin-side for edits.
  return {...rest,automatic_url:preferredRedirect(row.url)||row.url,redirect_is_automatic:isManagedRedirect(row.url,row.redirect_url),stored_redirect_url:row.redirect_url,redirect_url:redirect,preferred_url:redirect||row.url,
    redirect_title:redirect===row.redirect_url?row.redirect_title:null,
    tags:JSON.parse(row.tags||'[]'),references:JSON.parse(reference_links||'[]')};
};
// Public feeds, markup and API must not expose the visitor's precise collection/reading times.
const taipeiDay = date => date ? new Intl.DateTimeFormat('sv-SE',{
  timeZone:'Asia/Taipei',year:'numeric',month:'2-digit',day:'2-digit'
}).format(new Date(date)) : null;
const publicEntry = row => row && (({stored_redirect_url,...publicRow})=>({
  ...publicRow,
  read_at:null,
  ...Object.fromEntries(['created_at','updated_at','published_at','starred_at','status_at']
   .map(key=>[key,taipeiDay(row[key])]))
}))(row);
export const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function normalUrl(input) {
  const u = new URL(input);
  if (!['https:', 'http:'].includes(u.protocol) || u.username || u.password) throw new Error('僅接受 HTTP(S) 網址');
  u.hash = '';
  return u.href;
}
// Keep only the remote image URL; no image bytes are stored in D1 or R2.
export function normalizeImageUrl(input) {
  if (input == null || String(input).trim() === '') return null;
  const url = new URL(String(input).trim());
  if (url.protocol !== 'https:' || url.username || url.password || url.href.length > 4096)
    throw new Error('圖片網址必須是有效 HTTPS 網址且長度不超過 4096');
  url.hash = '';
  return url.href;
}
export function normalizeReferences(input) {
  if (!Array.isArray(input)) throw new Error('參考網址格式無效');
  if (input.length > 12) throw new Error('參考網址最多 12 筆');
  const seen=new Set(),result=[];
  for (const item of input) {
    if (!item || typeof item !== 'object') throw new Error('參考網址格式無效');
    const url=normalUrl(String(item.url||'').trim());
    if (url.length > 4096) throw new Error('參考網址過長');
    if (seen.has(url)) continue;
    seen.add(url);
    const parsed=new URL(url);
    const isHn=parsed.hostname==='news.ycombinator.com' && parsed.pathname==='/item'
      && /^[0-9]+$/.test(parsed.searchParams.get('id')||'');
    const kind=isHn?'hacker-news':'link';
    const title=String(item.title||'').trim() || parsed.hostname;
    if (title.length>500) throw new Error('參考標題過長');
    const label=String(item.label??'').trim();
    if(label.length>100)throw new Error('參考網址 Label 過長');
    result.push({url,title,kind,...(label?{label}:{})});
  }
  return result;
}
export function validate(raw) {
  if (!raw || typeof raw !== 'object') throw new Error('書籤格式無效');
  const url=String(raw.url || '').trim(), normalized_url=normalUrl(url);
  if (url.length > 4096) throw new Error('網址過長');
  const visible=String(raw.title||'').trim();
  const title_zh=String(raw.title_zh ?? (/[\u3400-\u9fff]/.test(visible)?visible:'')).trim();
  const title_original=String(raw.title_original||'').trim();
  const title=String(title_zh || visible || title_original || url).trim();
  const redirect_url=Object.prototype.hasOwnProperty.call(raw,'redirect_url')
    ? (String(raw.redirect_url ?? '').trim() || null)
    : null;
  const normalizedRedirect=redirect_url ? normalUrl(redirect_url) : null;
  if (normalizedRedirect && (normalizedRedirect.length>4096 || normalizedRedirect===normalized_url))
    throw new Error('重導向網址無效');
  const redirect_title=typeof raw.redirect_title==='string'?raw.redirect_title.trim():'';
  if(redirect_title.length>500)throw new Error('替代網址標題過長');
  if (title_original.length>500 || title_zh.length>500) throw new Error('標題過長');
  const summary=raw.summary == null ? null : String(raw.summary).trim()||null;
  const image_url=normalizeImageUrl(raw.image_url);
  if (title.length > 500 || (summary && summary.length > 5000)) throw new Error('標題或摘要過長');
  const tagNames=Array.isArray(raw.tags) ? raw.tags.map(x=>String(x).trim()).filter(Boolean) : [];
  const tagMap=new Map();for(const name of tagNames)if(!tagMap.has(name.toLowerCase()))tagMap.set(name.toLowerCase(),name);
  const tags=[...tagMap.values()];
  if(tags.length>30 || tags.some(x=>x.length>80)) throw new Error('標籤過多或過長');
  return {url,normalized_url,redirect_url:isManagedRedirect(url,normalizedRedirect)?null:normalizedRedirect,title,redirect_title:redirect_title||null,title_original:title_original||null,title_zh:title_zh||null,summary,image_url,tags,references:normalizeReferences(raw.references||[])};
}
export async function get(db,id,includePrivate=false,includeReading=true) {
  const row=await db.prepare(`SELECT ${fields} FROM bookmarks b WHERE b.id=?${includePrivate?'':' AND b.stage>=3'}`).bind(id).first();
  return includePrivate?decode(row):includeReading?(await attachPublicReading(db,[publicEntry(decode(row))]))[0]:publicEntry(decode(row));
}
export async function getBySlug(db,slug) {
  const row=await db.prepare(`SELECT ${fields} FROM bookmarks b WHERE b.slug=? AND b.stage>=3 LIMIT 1`).bind(slug).first();
  return (await attachPublicReading(db,[publicEntry(decode(row))]))[0];
}
export async function getByOldSlug(db,slug) {
  const row=await db.prepare(`SELECT ${fields} FROM bookmark_slug_redirects r JOIN bookmarks b ON b.id=r.bookmark_id
    WHERE r.slug=? AND b.stage>=3 LIMIT 1`).bind(slug).first();
  return (await attachPublicReading(db,[publicEntry(decode(row))]))[0];
}
export async function byUrl(db,url) {
  const canonical=normalUrl(url);
  let row=await db.prepare(`SELECT ${fields} FROM bookmarks b WHERE b.normalized_url=? OR b.redirect_url=? LIMIT 1`).bind(canonical,canonical).first();
  if(row)return decode(row);
  // New reader domains and X tracking query strings map to the same post.
  // Indexed URL ranges, not a table scan. Do not merge ambiguous duplicate posts.
  const post=xPost(canonical);
  if(!post)return undefined;
  const bases=['https://x.com','https://twitter.com'].map(host=>host+post.path);
  const conditions=bases.map(()=>'(b.normalized_url=? OR (b.normalized_url>=? AND b.normalized_url<?) OR (b.normalized_url>=? AND b.normalized_url<?))').join(' OR ');
  const candidates=await db.prepare(`SELECT ${fields} FROM bookmarks b WHERE ${conditions} LIMIT 2`)
    .bind(...bases.flatMap(base=>[base,base+'?',base+'@',base+'/',base+'0'])).all();
  return candidates.results.length===1?decode(candidates.results[0]):undefined;
}
export async function list(db, {privateList=false,filter='pending',page=1,tag='',sort='new',q='',from='',to='',recommended=false,includeReading=true}={}) {
  const n=Math.max(1,Math.min(100000,Number(page)||1)), params=[], conditions=[];
  if(!privateList) {
    conditions.push('b.stage>=3','b.published_at IS NOT NULL');
    // Use the publication index for all date ranges and for the recommended edition.
    if(recommended)conditions.push('+b.stage=4');
  }
  else if(filter==='pending') conditions.push('b.stage IN (0,1) AND b.deferred=0');
  else if(filter==='unread') conditions.push('b.stage=0');
  else if(filter==='readPending') conditions.push('b.stage=1 AND b.deferred=0');
  else if(filter==='deferred') conditions.push('b.stage=1 AND b.deferred=1');
  else if(filter==='private') conditions.push('b.stage=2');
  else if(filter==='decided') conditions.push('b.stage>=2');
  else if(filter==='read') conditions.push('b.stage>=1');
  else if(filter==='published') conditions.push('b.stage>=3');
  else if(filter==='starred') conditions.push('b.stage=4');
  if(tag){conditions.push("EXISTS(SELECT 1 FROM bookmark_tags t WHERE t.bookmark_id=b.id AND t.tag_id=?)");params.push(tag.toLowerCase());}
  if(q){
    // D1/SQLite can reject long Unicode LIKE patterns with "LIKE or GLOB pattern too complex".
    // INSTR has no pattern-complexity limit, and LOWER preserves LIKE's ASCII-insensitive matching.
    // It also treats % and _ as literal search characters rather than wildcard operators.
    const searchable=['title','title_original','title_zh','url','redirect_url','summary'];
    conditions.push('('+searchable.map(col=>`INSTR(LOWER(COALESCE(b.${col},'')),LOWER(?))>0`).join(' OR ')+')');
    params.push(...Array(searchable.length).fill(q.slice(0,100)));
  }
  const {start,end,invalid}=bookmarkWindow(from,to);
  if(invalid)return {items:[],page:n,pages:1,total:0};
  const dateCol=privateList?'b.created_at':'b.published_at';
  if(start){conditions.push(`${dateCol} >= ?`);params.push(start);}
  if(end){conditions.push(`${dateCol} < ?`);params.push(end);}
  const where=conditions.length?' WHERE '+conditions.join(' AND '):'';
  const publicCountOnly=!privateList&&!q&&!start&&!end&&!recommended;
  let total;
  if(publicCountOnly){
    if(tag) total=(await db.prepare('SELECT public_count AS n FROM bookmark_tag_counts WHERE tag_id=?').bind(tag.toLowerCase()).first())?.n ?? 0;
    else {
      try { total=(await db.prepare('SELECT n FROM bookmark_public_total WHERE singleton=1').first())?.n; }
      catch(error) {
        // Safe deployment order and fallback during a rollback window.
        if(!/no such table: (?:main\.)?bookmark_public_total/i.test(String(error?.message??error)))throw error;
      }
    }
  }
  if(total===undefined)total=(await db.prepare('SELECT COUNT(*) n FROM bookmarks b'+where).bind(...params).first()).n;
  const order=sort==='old'?`${dateCol} ASC,b.id ASC`:sort==='title'?'b.title COLLATE NOCASE ASC,b.id DESC':sort==='recommended'?`b.stage DESC,${dateCol} DESC,b.id DESC`:`${dateCol} DESC,b.id DESC`;
  // Get IDs first, so sorting and offset never evaluate the projection's
  // correlated tag and redirect-title subqueries for skipped candidates.
  const pageSql=privateList?`SELECT ${fields} FROM bookmarks b${where} ORDER BY ${order} LIMIT 20 OFFSET ?`
    :`WITH selected AS MATERIALIZED (SELECT b.id FROM bookmarks b${where} ORDER BY ${order} LIMIT 20 OFFSET ?)
       SELECT ${fields} FROM selected s CROSS JOIN bookmarks b ON b.id=s.id ORDER BY ${order}`;
  const rows=await db.prepare(pageSql).bind(...params,(n-1)*20).all();
  const items=rows.results.map(decode).map(row=>privateList?row:publicEntry(row));
  return {items:privateList||!includeReading?items:await attachPublicReading(db,items),page:n,pages:Math.max(1,Math.ceil(total/20)),total};
}
// Fast review: show newest decisions above the oldest undecided bookmarks.
// Reading an item must not alter its chronological position in the queue.
// Overfetch pending items to allow immediate advancement without a new request.
// Three chronological groups: deferred (collapsed), recently decided, oldest actionable.
// Deferred entries never block the pending queue and never leak into the public feed.
export async function reviewWindow(db,requested=3) {
  const size=[3,6,10].includes(Number(requested))?Number(requested):3;
  const [recent,deferred,pending,pendingCount,deferredCount]=await Promise.all([
    db.prepare(`SELECT ${fields} FROM bookmarks b WHERE b.stage IN (2,3,4)
      ORDER BY b.updated_at DESC,b.id DESC LIMIT ?`).bind(size).all(),
    db.prepare(`SELECT ${fields} FROM bookmarks b WHERE b.stage=1 AND b.deferred=1
      ORDER BY b.created_at ASC,b.id ASC LIMIT ?`).bind(size).all(),
    db.prepare(`SELECT ${fields} FROM bookmarks b WHERE b.stage IN (0,1) AND b.deferred=0
      ORDER BY b.created_at ASC,b.id ASC LIMIT ?`).bind(size+Math.max(12,size)).all(),
    db.prepare('SELECT COUNT(*) n FROM bookmarks WHERE stage IN (0,1) AND deferred=0').first(),
    db.prepare('SELECT COUNT(*) n FROM bookmarks WHERE stage=1 AND deferred=1').first()
  ]);
  // Only clear invalid summaries for undecided records in this bounded window.
  // Compare-and-set protects a summary saved by another tab or the AI meanwhile.
  const candidates=[...deferred.results,...pending.results].filter(b=>String(b.summary||'').trim()&&needsSummaryRepair(b.summary));
  if(candidates.length){
    const results=await db.batch(candidates.map(b=>db.prepare(
      "UPDATE bookmarks SET summary=NULL,updated_at=? WHERE id=? AND stage IN (0,1) AND summary IS ?"
    ).bind(new Date().toISOString(),b.id,b.summary)));
    for(let i=0;i<candidates.length;i++){
      const b=candidates[i];
      if(results[i].meta.changes)b.summary=null;
      else {const latest=await get(db,b.id,true);if(latest)b.summary=latest.summary;}
    }
  }
  return {recent:recent.results.map(decode).reverse(),deferred:deferred.results.map(decode),
    pending:pending.results.map(decode),remaining:Number(pendingCount.n),
    deferredRemaining:Number(deferredCount.n),size,pending_order:'oldest'};
}
export async function tagsList(db,includePrivate=false) {
  // Updated transactionally by migration 0012 triggers for publication and tag edits.
  // Read only one small counter row per tag, not thousands of bookmark relationships.
  const counter=includePrivate?'all_count':'public_count';
  const rows=await db.prepare(`SELECT t.id,t.name,t.name_zh,c.${counter} AS count
    FROM bookmark_tag_counts c JOIN tags t ON t.id=c.tag_id
    WHERE c.${counter}>0 ORDER BY count DESC,t.name`).all();
  return rows.results;
}
// A single public tag catalog is shared by every public page. The same
// PublicCache entrypoint is purged after publication/tag changes.
export const publicTagsCachePath = '/__bookmark_internal/public-tags';
export async function publicTagsList(env,ctx) {
  if (env.AUTH_MODE !== 'local' && ctx?.exports?.PublicCache?.fetch) {
    try {
      const response = await ctx.exports.PublicCache.fetch(new Request(
        (env.SITE_URL || 'https://christorng.idv.tw').replace(/\/$/,'') + publicTagsCachePath));
      if (response.ok) {
        const tags = await response.json();
        if (Array.isArray(tags)) return tags;
      }
    } catch (error) { console.warn('Public tags cache unavailable', String(error)); }
  }
  return tagsList(env.DB);
}
// Resolve only the canonical slug for redirects; do not load tags, reading
// summaries or other fields until the client requests the actual detail page.
export async function publicCanonicalSlug(db,key,byId=false) {
  const current=await db.prepare(`SELECT slug FROM bookmarks WHERE ${byId?'id':'slug'}=? AND stage>=3 LIMIT 1`).bind(key).first();
  if(current?.slug || byId) return current?.slug || null;
  const old=await db.prepare('SELECT b.slug FROM bookmark_slug_redirects r JOIN bookmarks b ON b.id=r.bookmark_id WHERE r.slug=? AND b.stage>=3 LIMIT 1').bind(key).first();
  return old?.slug || null;
}
async function replaceTags(db,id,tags) {
  const statements=[db.prepare('DELETE FROM bookmark_tags WHERE bookmark_id=?').bind(id)];
  for(const name of tags) {
    const existing=await db.prepare('SELECT id FROM tags WHERE name=? COLLATE NOCASE OR id=? LIMIT 1').bind(name,name.toLowerCase()).first();
    const key=existing?.id||name.toLowerCase();
    if(!existing)statements.push(db.prepare('INSERT OR IGNORE INTO tags(id,name) VALUES(?,?)').bind(key,name));
    statements.push(db.prepare('INSERT INTO bookmark_tags(bookmark_id,tag_id) VALUES(?,?)').bind(id,key));
  }
  await db.batch(statements);
}
// The title belongs to the exact reading URL, never a dynamic viewer or obsolete destination.
function redirectTitleStatement(db,id,url,title,now) {
  return db.prepare(`INSERT INTO bookmark_settings(key,value,updated_at)
    SELECT ?,?,? WHERE EXISTS(SELECT 1 FROM bookmarks WHERE id=? AND redirect_url=?)
    ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at`)
    .bind(REDIRECT_TITLE_KEY+url,title,now,id,url);
}
export const deferredClassifierPrefix='classifier-pending:';
export async function create(db,raw,{deferredClassification=false,pending=false}={}) {
  const x=validate(raw);
  const exists=await byUrl(db,x.url);
  if(exists) return {item:exists,alreadyExists:true};
  const now=new Date().toISOString(), id=crypto.randomUUID();
  const source=String(raw.source||'manual').slice(0,80);
  // A retry after a lost response, or concurrent clicks, must create at most
  // one record. Initial tags and the optional classification job commit together.
  const statements=[db.prepare('INSERT INTO bookmarks(id,url,normalized_url,redirect_url,title,title_original,title_zh,summary,image_url,source,reference_links,status,stage,read_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(normalized_url) DO NOTHING').bind(id,x.url,x.normalized_url,x.redirect_url,x.title,x.title_original,x.title_zh,x.summary,x.image_url,source,JSON.stringify(x.references),pending?1:0,pending?1:0,pending?now:null,now,now)];
  for(const name of x.tags){
    const existing=await db.prepare('SELECT id FROM tags WHERE name=? COLLATE NOCASE OR id=? LIMIT 1').bind(name,name.toLowerCase()).first();
    const key=existing?.id||name.toLowerCase();
    if(!existing)statements.push(db.prepare('INSERT OR IGNORE INTO tags(id,name) SELECT ?,? WHERE EXISTS(SELECT 1 FROM bookmarks WHERE id=?)').bind(key,name,id));
    statements.push(db.prepare('INSERT OR IGNORE INTO bookmark_tags(bookmark_id,tag_id) SELECT ?,? WHERE EXISTS(SELECT 1 FROM bookmarks WHERE id=?)').bind(id,key,id));
  }
  if(deferredClassification)statements.push(db.prepare('INSERT OR IGNORE INTO bookmark_settings(key,value,updated_at) SELECT ?,?,? WHERE EXISTS(SELECT 1 FROM bookmarks WHERE id=?)')
    .bind(deferredClassifierPrefix+id,JSON.stringify({initialTags:x.tags,attempts:0,leaseUntil:0}),now,id));
  if(x.redirect_url&&x.redirect_title)statements.push(redirectTitleStatement(db,id,x.redirect_url,x.redirect_title,now));
  const results=await db.batch(statements);
  if(!results[0].meta.changes){
    const item=await byUrl(db,x.url);
    if(!item)throw new Error('書籤狀態暫時無法確認');
    return {item,alreadyExists:true};
  }
  return {item:await get(db,id,true),alreadyExists:false};
}

// Add suggestions to an unchanged private category set, never replace a
// manually reviewed/published record. Guard and insertion are one statement.
export async function applyDeferredClassification(db,id,initial,inferred){
  if(!inferred.length)return false;
  const tags=JSON.stringify(initial.map(t=>String(t).toLowerCase()));
  const additions=JSON.stringify(inferred.map(t=>String(t).toLowerCase()));
  const result=await db.prepare(`INSERT OR IGNORE INTO bookmark_tags(bookmark_id,tag_id)
    SELECT b.id,t.id FROM bookmarks b JOIN tags t ON lower(t.name) IN(SELECT value FROM json_each(?))
    WHERE b.id=? AND b.stage IN(0,1) AND b.deferred=0
      AND (SELECT COUNT(*) FROM bookmark_tags bt WHERE bt.bookmark_id=b.id)=?
      AND NOT EXISTS(SELECT 1 FROM bookmark_tags bt JOIN tags prior ON prior.id=bt.tag_id
        WHERE bt.bookmark_id=b.id AND lower(prior.name) NOT IN(SELECT value FROM json_each(?)))`)
    .bind(additions,id,initial.length,tags).run();
  if(!result.meta.changes)return false;
  // The default is a placeholder, not a user category. Never remove other tags.
  await db.prepare("DELETE FROM bookmark_tags WHERE bookmark_id=? AND tag_id='default' AND EXISTS(SELECT 1 FROM bookmarks WHERE id=? AND stage IN(0,1) AND deferred=0) AND EXISTS(SELECT 1 FROM bookmark_tags WHERE bookmark_id=? AND tag_id<>'default')").bind(id,id,id).run();
  return true;
}
export async function patch(db,id,raw,hasNoteReference,ai=null) {
  let current=await get(db,id,true);if(!current)return null;
  // Internal, non-serializing marker avoids an extra D1 read just for cache invalidation.
  const markPreviousVisibility = value => {
    if (value) Object.defineProperty(value,'_wasPublic',{value:current.status>=3,enumerable:false});
    return value;
  };
  // Publication must have a persisted or concurrently submitted category.
  const desired='status' in raw?Number(raw.status):Number(current.status);
  const finalTags='tags' in raw
    ?(Array.isArray(raw.tags)?raw.tags.map(t=>String(t).trim()).filter(Boolean):[])
    :current.tags;
  const summary='summary' in raw?raw.summary:current.summary;
  if(raw.quick===true && 'status' in raw &&
      (([3,4].includes(current.status)&&![3,4].includes(desired)) ||
       ([2,3,4].includes(current.status)&&desired===5)))
    throw new Error('請至完整書籤管理退回未公開或待處理狀態');
  // Unpublish first, then clear the summary in a separate edit.
  if([3,4].includes(current.status)&&'summary' in raw&&!String(raw.summary??'').trim())
    throw new Error('公開或推薦的摘要不可清空，請先至完整書籤管理退回未公開');
  if([3,4].includes(desired) && ('status' in raw || 'summary' in raw) && needsSummaryRepair(summary))
    throw new Error('摘要空白或來源無效，請先補上或貼全文重新摘要');
  if(desired>=3 && desired<=4 && !finalTags.some(tag=>String(tag).toLowerCase()!=='default'))
    throw new Error('公開或推薦必須先選擇至少一個分類');
  // Old browser captures may have only the untranslated DOM title. Localize
  // before first publication, without altering a deliberately edited title.
  // The CAS prevents a slow inference overwriting a concurrent manual edit.
  if(ai && [3,4].includes(desired) && 'status' in raw && needsLocalizedTitle(current)
      && (!raw.title_zh || raw.title_zh===current.title)){
    await localizeMissingTitle(db,ai,current);
    current=await get(db,id,true);
    if(!current||needsLocalizedTitle(current))throw Error('中文標題尚未產生，請重試或在編輯中翻譯標題');
    if('title_zh' in raw||'title' in raw)raw={...raw,title_zh:current.title_zh,title:current.title};
  }
  if(needsLocalizedTitle(current)&&raw.title_zh===current.title)raw={...raw,title_zh:null};
  // Translate before modifying the stage, so AI failure cannot leave a public
  // record without its permalink. This runs only on first publication.
  const sourceTitle=String(raw.title_original||current.title_original||raw.title||current.title||'');
  const preferredSlug=!current.slug && [3,4].includes(desired)
    ? await translatedBookmarkSlug(sourceTitle,ai) : '';
  if('status' in raw){
    const requested=Number(raw.status);
    if(!Number.isInteger(requested)||requested<0||requested>5)throw new Error('狀態無效');
    // Keep the result of a repeated publish request while the reference exists.
    let publishAsRecommendation=false;
    if(requested===3 && current.status!==3 && hasNoteReference){
      try {
        publishAsRecommendation=Boolean(await hasNoteReference());
      } catch(error){
        const failure=new Error('隨筆引用狀態暫時無法確認；書籤尚未公開，請重試');
        failure.code='NOTE_REFERENCE_CHECK_FAILED';
        failure.httpStatus=503;
        failure.publicMessage=failure.message;
        failure.cause=error;
        throw failure;
      }
    }
    const status=publishAsRecommendation?4:requested;
    const now=new Date().toISOString();
    if(current.status!==status){
      const stage=status===5?1:status;
      const legacyStatus=status===5?1:status===2?1:status>=3?status-1:status;
      const readAt=status===5?current.read_at:status>=1?(current.read_at||now):null;
      // A private stage hides a record; it does not erase previous publication.
      const firstPublicCandidate=stage>=3?now:null;
      const starredAt=status===4?(current.status===4&&current.starred_at?current.starred_at:now):null;
      const updated=await db.prepare('UPDATE bookmarks SET stage=?,deferred=?,status=?,read_at=?,published_at=COALESCE(published_at,?),starred_at=?,updated_at=? WHERE id=? AND stage=? AND deferred=? AND ( ?=0 OR summary IS ?)')
        .bind(stage,status===5?1:0,legacyStatus,readAt,firstPublicCandidate,starredAt,now,id,current.status===5?1:current.status,current.status===5?1:0,[3,4].includes(status)?1:0,current.summary).run();
      if(!updated.meta.changes)throw new Error('書籤狀態已變更，請重新載入');
    }
  }
  if(['url','redirect_url','redirect_title','title','title_original','title_zh','summary','image_url','tags','references'].some(x=>x in raw)){
    const x=validate({...current,redirect_url:current.stored_redirect_url,...raw});
    const conflict=await db.prepare('SELECT id FROM bookmarks WHERE (normalized_url=? OR redirect_url=?) AND id<>? LIMIT 1').bind(x.normalized_url,x.normalized_url,id).first();
    if(conflict)throw new Error('網址已被其他書籤收藏');
    const imageChanged='image_url' in raw && (current.image_url||null)!==(x.image_url||null);
    const suppressImage=imageChanged&&!x.image_url?1:0;
    const updated=await db.prepare('UPDATE bookmarks SET url=?,normalized_url=?,redirect_url=?,title=?,title_original=?,title_zh=?,summary=?,image_url=?,reference_links=?,updated_at=?,image_suppressed=CASE WHEN ?=1 THEN ? ELSE image_suppressed END WHERE id=? AND (stage NOT IN (3,4) OR ?=0)').bind(x.url,x.normalized_url,x.redirect_url,x.title,x.title_original,x.title_zh,x.summary,x.image_url,JSON.stringify(x.references),new Date().toISOString(),imageChanged?1:0,suppressImage,id,!x.summary&&(![3,4].includes(current.status)||'summary' in raw)?1:0).run();
    if(!updated.meta.changes)throw new Error('書籤狀態已變更，請重新載入後再編輯摘要');
    if('redirect_title' in raw && x.redirect_url && x.redirect_title)await redirectTitleStatement(db,id,x.redirect_url,x.redirect_title,new Date().toISOString()).run();
    if('tags' in raw)await replaceTags(db,id,x.tags);
  }
  const result=await get(db,id,true);
  // Allocate only on first publication, after the original title has been saved.
  // Never change an established slug on edits, unpublication, or re-publication.
  if((result.status===3 || result.status===4) && !result.slug){
    await ensureSlug(db,'bookmarks',id,result.title_original||result.title,preferredSlug);
    return markPreviousVisibility(await get(db,id,true));
  }
  return markPreviousVisibility(result);
}
export async function remove(db,id){
  const result=await db.prepare('DELETE FROM bookmarks WHERE id=?').bind(id).run();return Boolean(result.meta.changes);
}

export async function renameTag(db,id,value){
  const current=await db.prepare('SELECT id,name,name_zh FROM tags WHERE id=?').bind(id).first();
  if(!current)return null;
  const name=String(value.name??current.name).trim();
  const nameZh=String(value.name_zh??current.name_zh??'').trim();
  if(!name||name.length>80||nameZh.length>80)throw new Error('標籤名稱不可為空或超過 80 字');
  const conflict=await db.prepare('SELECT id FROM tags WHERE name=? COLLATE NOCASE AND id<>?').bind(name,id).first();
  if(conflict)throw new Error('英文標籤名稱已存在');
  await db.prepare('UPDATE tags SET name=?,name_zh=? WHERE id=?').bind(name,nameZh||null,id).run();
  return db.prepare('SELECT id,name,name_zh FROM tags WHERE id=?').bind(id).first();
}

/**
 * Create a bilingual tag and attach it in one D1 batch (transaction).
 * Never alter an existing tag's name or a bookmark's other manual selections.
 */
export async function createAndAttachTag(db,raw) {
 const name=String(raw?.name||'').trim(), name_zh=String(raw?.name_zh||'').trim();
 const bookmarkId=String(raw?.bookmark_id||'');
 if(!name||!name_zh||name.length>80||name_zh.length>80)
  throw Error('英文與繁體中文分類名稱都必須填寫（最多 80 字）');
 if(!/^[0-9a-f-]{36}$/i.test(bookmarkId))throw Error('書籤 ID 無效');
 if(!await get(db,bookmarkId,true))throw Error('書籤不存在');
 const existing=await db.prepare('SELECT id FROM tags WHERE name=? COLLATE NOCASE').bind(name).first();
 if(existing)throw Error('英文分類名稱已存在，請直接選取原有分類');
 let id=name.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
 if(!id||id==='default')id='tag-'+crypto.randomUUID().slice(0,12);
 if(await db.prepare('SELECT id FROM tags WHERE id=?').bind(id).first())
  id+='-'+crypto.randomUUID().slice(0,8);
 await db.batch([
  db.prepare('INSERT INTO tags(id,name,name_zh) VALUES(?,?,?)').bind(id,name,name_zh),
  db.prepare("DELETE FROM bookmark_tags WHERE bookmark_id=? AND tag_id='default'").bind(bookmarkId),
  db.prepare('INSERT INTO bookmark_tags(bookmark_id,tag_id) VALUES(?,?)').bind(bookmarkId,id)
 ]);
 return {tag:{id,name,name_zh},item:await get(db,bookmarkId,true)};
}

// Feeds need the first 100 public records, not a COUNT plus five full 20-item
// page queries. Use the same ordering and date-only conversion as list(),
// plus the permanent synthetic RSS clock, which never exposes the real time.
export async function publicFeedItems(db, tag = '', { recommended = false } = {}) {
  if (recommended && tag) throw Error('Recommended RSS does not accept categories');
  // Keep the publication index eligible and disqualify the stage-only index:
  // a unary + prevents SQLite from scanning all recommended rows and sorting.
  const filter = recommended ? ' AND +b.stage=4' : tag ? ' AND EXISTS (SELECT 1 FROM bookmark_tags bt WHERE bt.bookmark_id=b.id AND bt.tag_id=?)' : '';
  const order='b.published_at DESC,b.id DESC';
  const statement = db.prepare(`WITH selected AS MATERIALIZED (SELECT b.id FROM bookmarks b WHERE b.stage>=3 AND b.published_at IS NOT NULL${filter} ORDER BY ${order} LIMIT 100)
    SELECT ${fields},
      strftime('%Y-%m-%dT%H:%M:%SZ',p.day,'-8 hours',
        '+'||(CASE WHEN p.ordinal<1380 THEN p.ordinal*60 ELSE 82800+p.ordinal-1380 END)||' seconds') AS rss_published_at
    FROM selected s CROSS JOIN bookmarks b ON b.id=s.id
    LEFT JOIN bookmark_rss_publications p ON p.bookmark_id=b.id
    ORDER BY ${order}`);
  const rows = await (tag ? statement.bind(tag.toLowerCase()) : statement).all();
  return attachPublicReading(db,rows.results.map(decode).map(publicEntry));
}

// Sitemap needs only the permanent slug and Taiwan-local publication date.
// Do not hydrate summaries, references and per-bookmark tags for every URL.
export async function publicSitemapEntries(db) {
  const { results } = await db.prepare(`SELECT b.slug,
    date(b.published_at, '+8 hours') AS status_at
    FROM bookmarks b WHERE b.stage>=3 AND b.published_at IS NOT NULL AND b.slug IS NOT NULL AND b.slug <> ''
    ORDER BY b.id`).all();
  return results;
}

// Use original timestamps (public records expose only dates) and the public list's
// indexed first-published timestamp. Fetch at most one public neighbor per direction.
export async function adjacentBookmarks(db,id) {
  const date = "published_at";
  const current = await db.prepare(`SELECT (${date}) AS stamp FROM bookmarks WHERE id=? AND stage>=3 AND published_at IS NOT NULL`).bind(id).first();
  if (!current) return {};
  // The tuple comparison alone scans the expression index in SQLite. Add an
  // inclusive timestamp bound for an index seek, retaining the ID tie-breaker.
  const lookup = (comparison, order) => db.prepare(`SELECT id,slug,title FROM bookmarks WHERE stage>=3 AND published_at IS NOT NULL AND slug IS NOT NULL AND slug<>'' AND ((${date}),id) ${comparison} (?,?) AND (${date}) ${comparison}= ? ORDER BY (${date}) ${order},id ${order} LIMIT 1`).bind(current.stamp,id,current.stamp).first();
  const [prev,next] = await Promise.all([lookup('<','DESC'),lookup('>','ASC')]);
  return {prev,next};
}
