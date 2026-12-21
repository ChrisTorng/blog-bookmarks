import { esc } from './data.js';
import { bookmarkArticleHtml } from './public-content.js';

const siteTitle = 'ChrisTorng 學習天地';
const pageUrl = item => '/bookmarks/' + encodeURIComponent(item.slug) + '/';

function adjacentNavigation({prev,next}={}) {
  if (!prev && !next) return '';
  const link=(item,direction)=>item ? '<a href="'+esc(pageUrl(item))+'" rel="'+direction+'" aria-label="'+(direction==='prev'?'上一篇：':'下一篇：')+esc(item.title)+'" class="min-w-0 break-words '+(direction==='next'?'text-right ':'')+'text-primary-500 hover:text-primary-600">'+(direction==='prev'?'← '+esc(item.title):esc(item.title)+' →')+'</a>' : '';
  return '<nav aria-label="上下一篇" class="entry-pager bookmark-adjacent my-2 text-sm">'+link(prev,'prev')+link(next,'next')+'</nav>';
}

// The old static origin may no longer provide notes-shell after an Astro cutover.
// A private preview must remain readable even if that unrelated origin is down.
function privatePreviewFallback(title,body) {
  const css=`html{color-scheme:light dark}body{margin:0;background:#fff;color:#1f2937;font:16px/1.65 system-ui,sans-serif}main,header{max-width:860px;margin:auto;padding:1rem 1.25rem}header{border-bottom:1px solid #9ca3af55}header a{font-weight:700}a{color:#2563eb;text-decoration:none}a:hover{text-decoration:underline}h1{font-size:1.4rem;line-height:1.4;margin:.5rem 0}p{margin:.5rem 0}img{max-width:100%;height:auto;vertical-align:middle}article{overflow-wrap:anywhere}pre,table{max-width:100%;overflow:auto}pre{white-space:pre-wrap}blockquote{border-left:3px solid #94a3b8;padding-left:1rem}.text-xs{font-size:.8rem}.text-sm{font-size:.9rem}.text-gray-500{color:#6b7280}.flex{display:flex;flex-wrap:wrap;align-items:center;gap:.5rem}.justify-between{justify-content:space-between}.inline-flex{display:inline-flex;align-items:center;gap:.35rem}.my-2,.my-3,.mt-4{margin-block:1rem}.max-w-56{max-width:14rem}.max-h-40{max-height:160px}.prose img{object-fit:contain}.min-w-0{min-width:0}@media(prefers-color-scheme:dark){body{background:#111827;color:#e5e7eb}a{color:#60a5fa}.text-gray-500{color:#9ca3af}}`;
  return new Response('<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow,noarchive"><meta name="referrer" content="no-referrer"><title>'+esc(title)+'</title><style>'+css+'</style></head><body><header><a href="/">ChrisTorng 學習天地</a></header><main>'+body+'</main></body></html>',{headers:{
    'Content-Type':'text/html; charset=utf-8','Cache-Control':'private, no-store',
    'X-Robots-Tag':'noindex, nofollow, noarchive','Referrer-Policy':'no-referrer',
    'X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; img-src https: http: data:; base-uri 'none'; frame-ancestors 'none'"
  }});
}

export async function publicBookmarkPage(request,item,categories=[],relatedNotesHtml='',adjacent={}, {preview=false,previewShell}={}) {
  const siteUrl = new URL(request.url).origin;
  const permalink = preview ? '/bookmarks/api/admin/preview/?id=' + encodeURIComponent(item.id) : pageUrl(item);
  const canonical = siteUrl + permalink;
  const title = (preview ? '預覽：' : '') + item.title + ' | ' + siteTitle;
  const description = String(item.summary || item.title).replace(/\[([^\]]+)\]\([^)]+\)/g,'$1')
    .replace(/[*_~#]/g,'').slice(0,180);
  const body = '<section class="w-full py-5 pb-12">'+
    '<a class="text-primary-500 text-sm" href="/bookmarks/"><svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true" class="inline-block align-text-bottom"><path d="M9 6h11M9 12h11M9 18h11"/><circle cx="4" cy="6" r="1" fill="currentColor"/><circle cx="4" cy="12" r="1" fill="currentColor"/><circle cx="4" cy="18" r="1" fill="currentColor"/></svg> 書籤列表</a>'+
    (preview ? '<p class="my-2 text-sm text-gray-500">管理員預覽（未公開）</p>' : adjacentNavigation(adjacent))+'<div class="mt-4" data-blog-entry data-kind="bookmarks" data-id="'+esc(item.id)+'" data-slug="'+esc(item.slug)+'" data-staged="true">'+bookmarkArticleHtml(item,categories,relatedNotesHtml,preview ? permalink : '',false,{entryMeta:true,showPrivateStatus:!preview})+'</div>'+(preview ? '' : adjacentNavigation(adjacent))+'</section>';
  const meta = preview ? '<meta name="robots" content="noindex,nofollow,noarchive"><meta name="referrer" content="no-referrer">' : '<meta name="description" content="'+esc(description)+'">'+
    '<meta name="robots" content="index,follow">'+
    '<link rel="canonical" href="'+esc(canonical)+'">'+
    '<meta property="og:type" content="article"><meta property="og:title" content="'+esc(item.title)+'">'+
    '<meta property="og:url" content="'+esc(canonical)+'">'+
    '<meta property="og:description" content="'+esc(description)+'">'+
    (item.image_url && /^https:\/\/[^/]+/i.test(item.image_url)
      ? '<meta property="og:image" content="'+esc(item.image_url)+'">' : '')+
    '<link rel="alternate" type="application/rss+xml" title="所有書籤 RSS | '+siteTitle+'" href="/bookmarks/feed.xml">';
  // Private previews use the current Astro shell, never the migration-era shell.
  // The legacy shell remains the upstream fragment envelope for public detail.
  let response;
  try {
    const headers={Accept:'text/html'};
    if(preview){
      if(!previewShell?.fetch)return privatePreviewFallback(title,body);
      response=await previewShell.fetch(new Request(siteUrl+'/bookmarks/bookmark-preview-shell-v1/',{headers,redirect:'manual'}));
    }else{
      response=await fetch(siteUrl+'/notes-shell/',{headers,signal:AbortSignal.timeout(5000)});
    }
    if(preview){
      if(!response.ok || !(response.headers.get('Content-Type')||'').includes('text/html')) return privatePreviewFallback(title,body);
      const html=await response.text();
      if(!/<article\b(?=[^>]*\bid=["']notes-content["'])(?=[^>]*\bdata-bookmark-preview-shell=["']v1["'])[^>]*>/i.test(html)) return privatePreviewFallback(title,body);
      response=new Response(html,{status:200,headers:response.headers});
    }
  } catch(error) {
    if(preview)return privatePreviewFallback(title,body);
    throw error;
  }
  if(!response.ok)return new Response('網站版型暫時無法取得',{status:503});
  let rewrite=new HTMLRewriter()
    .on('#notes-content',{element(el){el.setInnerContent(body,{html:true});}})
    .on('title',{element(el){el.setInnerContent(title);}})
    .on('head',{element(el){el.append(meta,{html:true});}});
  for(const selector of ['meta[name="description"]','meta[name="robots"]',
    'link[rel="canonical"]','meta[property^="og:"]']) {
    rewrite=rewrite.on(selector,{element(el){el.remove();}});
  }
  const headers=new Headers(response.headers);
  headers.set('Cache-Control',preview ? 'private, no-store' : 'no-store');
  if(preview){
    headers.set('X-Robots-Tag','noindex, nofollow, noarchive');
    headers.set('Referrer-Policy','no-referrer');
    headers.delete('Cache-Tag');
    headers.delete('CDN-Cache-Control');
    headers.delete('Cloudflare-CDN-Cache-Control');
    headers.delete('Surrogate-Control');
    headers.delete('ETag');
    headers.delete('Last-Modified');
  }
  headers.delete('content-length');
  return rewrite.transform(new Response(response.body,{status:200,headers}));
}
