import { validIngestToken } from './token.js';
import {xPost} from './redirect.js';
import { normalUrl,normalizeImageUrl,byUrl,patch } from './data.js';
const json=(x,status=200)=>new Response(JSON.stringify(x),{status,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'}});
export async function bulkStatus(req,env){
 if(!await validIngestToken(req,env))return json({error:'Token 無效'},401);
 const body=await req.json(),urls=Array.isArray(body.urls)?body.urls:[];
 if(urls.length>100)return json({error:'網址數量過多'},400);
 const normalized=[...new Set(urls.map(normalUrl))];
 const images=new Map();
 // Backfill thumbnails for already-saved bookmarks when the user revisits a BetaCat archive.
 // Only fill missing images; never change a manually assigned thumbnail.
 if(Array.isArray(body.images))for(const entry of body.images.slice(0,100)){
  try{
   const url=normalUrl(entry.url),image=normalizeImageUrl(entry.image_url);
   if(image)images.set(url,image);
  }catch{}
 }
 if(!normalized.length)return json([]);
 const marks=normalized.map(()=>'?').join(',');
 const rows=await env.DB.prepare('SELECT b.id,b.normalized_url,b.image_url,CASE WHEN b.stage=1 AND b.deferred=1 THEN 5 ELSE b.stage END AS status,COALESCE((SELECT json_group_array(t.name) FROM bookmark_tags bt JOIN tags t ON t.id=bt.tag_id WHERE bt.bookmark_id=b.id),\'[]\') AS tags FROM bookmarks b WHERE b.normalized_url IN ('+marks+')').bind(...normalized).all();
 // Exact bulk lookup remains the common path. For unmatched X post URLs,
 // use indexed source ranges (never scan the catalogue) to resolve new viewers
 // and tracking query changes. Return the requested URL for the UI's key.
 const known=new Set(rows.results.map(item=>item.normalized_url));
 for(const url of normalized){
  if(known.has(url)||!xPost(url))continue;
  const item=await byUrl(env.DB,url);
  if(item)rows.results.push({...item,normalized_url:url,tags:JSON.stringify(item.tags||[])});
 }
 const updates=rows.results.filter(item=>!item.image_url && images.has(item.normalized_url))
  .map(item=>env.DB.prepare('UPDATE bookmarks SET image_url=? WHERE id=? AND (image_url IS NULL OR image_url=\'\')')
   .bind(images.get(item.normalized_url),item.id));
 const publishedImageChanged=rows.results.some(item=>item.status>=3&&!item.image_url&&images.has(item.normalized_url));
 if(updates.length)await env.DB.batch(updates);
 const result=rows.results.map(item=>({url:item.normalized_url,id:item.id,status:item.status,tags:JSON.parse(item.tags||'[]')}));
 const response=json(result);
 if(publishedImageChanged)response.headers.set('X-Public-Content-Changed','1');
 return response;
}
export async function updateTags(req,env){
 if(!await validIngestToken(req,env))return json({error:'Token 無效'},401);
 const body=await req.json(),item=await byUrl(env.DB,body.url);
 if(!item)return json({error:'書籤不存在'},404);
 if(!Array.isArray(body.tags))return json({error:'缺少標籤'},400);
 const result=await patch(env.DB,item.id,{tags:body.tags});
 const response=json(result);
 if(result?.status>=3 || result?._wasPublic)response.headers.set('X-Public-Content-Changed','1');
 return response;
}
