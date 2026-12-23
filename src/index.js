import { list, tagsList, get, getBySlug, getByOldSlug, esc, publicFeedItems, publicSitemapEntries, adjacentBookmarks, publicTagsList, publicCanonicalSlug } from './data.js';
import { publicBookmarkPage } from './public-page.js';
import { isAdmin } from './auth.js';
import { isReadingAdmin, readingAdminPage } from './admin-reading.js';
import { bookmarkAdminHub, isBookmarkAdminHub } from './admin-hub.js';
import { attachPublicReading } from './reading-format.js';
import { api, opts, retryDeferredClassifications } from './api.js';
import { recommendedFeedPath, rss } from './feeds.js';
import { relatedNoteHtml } from './note-references.js';
import { backfillMissingImages } from './auto-image.js';
import { publicBookmarksList } from './public-list.js';
import { pruneReadingBodies } from './reading.js';
import { backfillRedirectTitles } from './redirect-title.js';

// The HTML, JS and CSS live exclusively on GitHub Pages.
// This Worker serves the API and the dynamic RSS feed only.
const reply = (body, type='text/plain; charset=utf-8', status=200) =>
  new Response(body,{status,headers:{
    'Content-Type':type,
    'X-Content-Type-Options':'nosniff',
    'Cache-Control':'no-store'
  }});

// Legacy per-PoP Cache API is intentionally disabled; public XML is now
// cached exclusively by the globally-purgeable PublicCache entrypoint.
function cachedXml(_req,_env,_ctx,_ttl,produce) { return produce(); }

const previewPath = '/bookmarks/api/admin/preview/';
const validId = id => typeof id === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id);
const previewRedirect = (url,id) => new Response(null,{status:302,headers:{Location:url.origin+previewPath+'?id='+encodeURIComponent(id),'Cache-Control':'private, no-store','X-Robots-Tag':'noindex, nofollow'}});

const isPublicPage = (path) =>
  path === '/bookmarks/' || path === '/bookmarks' ||
  path === '/bookmarks/feed.xml' || path === recommendedFeedPath || path === '/bookmarks/sitemap.xml' ||
  /^\/bookmarks\/[a-z0-9-]{1,100}\/?$/.test(path) &&
  !['view','admin','api'].includes(path.split('/')[2]);

const worker = {
 async scheduled(event,env,ctx){
  ctx.waitUntil(retryDeferredClassifications(env).catch(error=>console.warn('Deferred classification retry failed',String(error).slice(0,180))));
  ctx.waitUntil(pruneReadingBodies(env.DB).catch(error=>console.warn('Article body pruning failed',String(error))));
  ctx.waitUntil(Promise.allSettled([backfillMissingImages(env,6),backfillRedirectTitles(env.DB)]).then(async ([images,titles]) => {
    for(const result of [images,titles])
      if(result.status==='rejected')console.error('Bookmark scheduled enrichment failed',String(result.reason));
    if ((images.value?.saved > 0 || titles.value) && env.AUTH_MODE !== 'local' && ctx?.exports?.PublicCache?.purgePublic) {
      await ctx.exports.PublicCache.purgePublic();
      await env.NOTE_REFERENCES.invalidatePublic();
    }
  }).catch(error=>console.error('Bookmark scheduled cache purge failed',String(error))));
 },
 async fetch(req, env, ctx, inner = false) {
  if (req.method === 'HEAD') {
   const response = await worker.fetch(new Request(req,{method:'GET'}),env,ctx,inner);
   return new Response(null,{status:response.status,headers:response.headers});
  }
  const url=new URL(req.url), path=url.pathname;
  if (isReadingAdmin(path)) return readingAdminPage(req,env,{authenticate:isAdmin,cached:inner});
  if (isBookmarkAdminHub(path)) return bookmarkAdminHub(req,env,{authenticate:isAdmin,cached:inner});
  // Canonicalize before selecting the public-cache entrypoint.
  if(req.method==='GET'&&path===recommendedFeedPath&&url.search)
    return Response.redirect(url.origin+recommendedFeedPath,301);
  // The default entrypoint always runs. Only anonymous public HTML/XML can
  // reach the separate cacheable entrypoint. Never cache admin or JSON APIs.
  if (!inner && req.method === 'GET' && env.AUTH_MODE !== 'local' &&
      isPublicPage(path) && ctx?.exports?.PublicCache?.fetch) {
    const publicRequest = new Request(req);
    publicRequest.headers.delete('Authorization');
    publicRequest.headers.delete('Cookie');
    return ctx.exports.PublicCache.fetch(publicRequest);
  }
  if (path === '/bookmarks/' || path === '/bookmarks') {
    if (req.method === 'GET') return publicBookmarksList(req,env,ctx);
  }
  if ((path === previewPath || path === previewPath.slice(0,-1)) && req.method === 'GET') {
    if (inner || !await isAdmin(req,env)) return reply('未經管理員驗證','text/plain; charset=utf-8',401);
    const id = url.searchParams.get('id');
    if (!validId(id)) return reply('找不到書籤','text/plain; charset=utf-8',404);
    const item = await get(env.DB,id,true);
    if (!item) return reply('找不到書籤','text/plain; charset=utf-8',404);
    if ([3,4].includes(item.status) && item.slug) return Response.redirect(url.origin+'/bookmarks/'+encodeURIComponent(item.slug)+'/',302);
    const [tags,items] = await Promise.all([tagsList(env.DB,true),attachPublicReading(env.DB,[item])]);
    return publicBookmarkPage(req,items[0],tags,'',{}, {preview:true});
  }
  if (path==='/bookmarks/api' || path==='/bookmarks/api/' || path.startsWith('/bookmarks/api/')) return api(req,env,url,ctx);
  if ((path==='/bookmarks/feed.xml'||path===recommendedFeedPath) && req.method==='GET') {
    const recommended=path===recommendedFeedPath;
    return cachedXml(req,env,ctx,60,async () => {
      try {
        const tag=url.searchParams.get('tag')||'';
        const [items,tags]=await Promise.all([publicFeedItems(env.DB,tag,{recommended}),publicTagsList(env,ctx)]);
        const selected=tags.find(t=>t.id===tag);
        const tagLabel=selected?.name_zh||selected?.name||tag;
        const notes=await relatedNoteHtml(env,items,'rss');
        return reply(rss(items,env.SITE_URL||'https://christorng.idv.tw',tag,tagLabel,tags,notes,{recommended}),'application/rss+xml; charset=utf-8');
      }catch(error){
        console.error('Bookmark RSS failed',String(error));
        return reply('RSS 暫時無法取得','text/plain; charset=utf-8',500);
      }
    });
  }
  if (path === '/bookmarks/sitemap.xml' && req.method === 'GET') {
    return cachedXml(req,env,ctx,300,async () => {
      const records = await publicSitemapEntries(env.DB);
      const base = (env.SITE_URL || 'https://christorng.idv.tw').replace(/\/$/,'');
      const xml = '<?xml version="1.0" encoding="UTF-8"?>' +
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
        records.map(b=>'<url><loc>'+esc(base+'/bookmarks/'+encodeURIComponent(b.slug)+'/')+
          '</loc><lastmod>'+esc(b.status_at)+'</lastmod></url>').join('') + '</urlset>';
      return reply(xml,'application/xml; charset=utf-8');
    });
  }
  // The catch-all Worker route forwards existing static GitHub Pages content
  // to the origin. Only single-segment public slugs are handled dynamically.
  if (req.method === 'GET') {
    const legacy = path === '/bookmarks/view/' || path === '/bookmarks/view';
    const oldId = legacy ? url.searchParams.get('id') : null;
    if (validId(oldId)) {
      const slug = await publicCanonicalSlug(env.DB,oldId,true);
      if (slug)
        return Response.redirect(url.origin + '/bookmarks/' + encodeURIComponent(slug) + '/', 308);
      // Every non-public or missing UUID follows the same protected route.
      // Do not query private records or cache the response before authorization.
      if (!inner) return previewRedirect(url,oldId);
      return reply('找不到書籤','text/plain; charset=utf-8',404);
    }
    const match = path.match(/^\/bookmarks\/([a-z0-9-]{1,100})\/?$/);
    if (match && !['view','admin','api'].includes(match[1])) {
      const key = match[1];
      // The canonical slash URL is preserved for SEO and old inbound links.
      // For an obvious alias, avoid loading the full bookmark merely to redirect.
      const byId = /^[0-9a-f-]{36}$/.test(key);
      if (!path.endsWith('/')) {
        const slug = await publicCanonicalSlug(env.DB,key,byId);
        return slug ? Response.redirect(url.origin + '/bookmarks/' + encodeURIComponent(slug) + '/',308)
          : reply('找不到書籤','text/plain; charset=utf-8',404);
      }
      const published = byId ? await get(env.DB,key)
        : await getBySlug(env.DB,key) || await getByOldSlug(env.DB,key);
      if (published?.slug) {
        const canonical = '/bookmarks/' + published.slug + '/';
        if (url.pathname !== canonical)
          return Response.redirect(url.origin + canonical,308);
        const [tags,notes,adjacent]=await Promise.all([publicTagsList(env,ctx),relatedNoteHtml(env,[published]),adjacentBookmarks(env.DB,published.id)]);
        return publicBookmarkPage(req,published,tags,notes[published.id],adjacent);
      }
      return reply('找不到書籤','text/plain; charset=utf-8',404);
    }
  }
  if (url.hostname === 'localhost' || url.hostname === '127.0.0.1')
    return reply('Not Found','text/plain; charset=utf-8',404);
  return fetch(req);
 }
};
export default worker;
