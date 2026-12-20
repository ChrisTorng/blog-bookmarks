import MarkdownIt from 'markdown-it';
import { mathMarkdown, renderMathTitle } from './math-content.js';
import { esc } from './data.js';
import { archiveTodayHost } from './redirect.js';

// Mirrors the public site's SafeMarkdown: untrusted inline HTML is inert,
// CommonMark/GFM tables and autolinks work, and soft line breaks stay legible.
const md = mathMarkdown(new MarkdownIt({html:false,linkify:true,breaks:true,typographer:false}));

export const bookmarkPermalink = item => item.slug
  ? '/bookmarks/' + encodeURIComponent(item.slug) + '/'
  : '/bookmarks/view/?id=' + encodeURIComponent(item.id);
export const bookmarkDate = item => (item.status_at || item.published_at || item.created_at || '').slice(0,10);

export function bookmarkTags(item,categories=[]) {
  const byName = new Map(categories.map(t=>[t.name.toLowerCase(),t]));
  return (item.tags||[]).map(name=>{
    const category=byName.get(String(name).toLowerCase());
    return {id:category?.id||String(name).toLowerCase(),name:category?.name_zh||category?.name||name};
  });
}
// Publisher-origin JPEG, verified to be the same artwork as the stored WebP.
const rssPublisherImages=new Map([
  ['https://hackernews.betacat.io/image/deec1e22c7e942723b3c2d709d2d212c.webp',
   'https://scottjg.com/posts/2026-11-11-reverse-engineering-my-coway-air-purifier-to-ditch-the-cloud/coway-airmega-icons-cover.jpg'],
]);

export function bookmarkSource(url,mathMode='web') {
  try {
    const u=new URL(url);
    if(u.protocol!=='https:' && u.protocol!=='http:')return '';
    const first=u.pathname.split('/').filter(Boolean)[0]||'';
    let decoded=first;
    try{decoded=decodeURIComponent(first)}catch{}
    const label=u.hostname+(decoded?'/'+decoded:'');
    return '<span class="inline-flex max-w-full min-w-0 items-center gap-1.5" title="'+esc(label)+'">'+
      // These source hosts currently publish no favicon; avoid a known 404 in feeds.
      (mathMode==='rss'&&(u.hostname==='www.beren.io'||u.hostname==='beren.io')
       ? '<span aria-hidden="true" style="display:inline-block;width:16px;text-align:center">◇</span>'
       : '<img src="https://www.google.com/s2/favicons?domain='+encodeURIComponent(u.hostname)+
         '&amp;sz=32" alt="" width="16" height="16" loading="lazy" decoding="async" referrerpolicy="no-referrer" class="h-4 w-4 shrink-0 rounded-sm">')+
      '&nbsp;<span class="min-w-0 truncate">'+esc(label).replace(/[./]/g,c=>c+'&#8203;')+'</span></span>';
  }catch{return ''}
}
function alternateSource(item) {
  try {
    const url=new URL(item.redirect_url || item.preferred_url);
    const original=new URL(item.url);
    original.hash='';
    url.hash='';
    if(!['http:','https:'].includes(url.protocol)||url.username||url.password||url.href===original.href)return '';
    // Keep the visible service names in sync with the main site's BookmarkPublicItem.
    const host=url.hostname.replace(/\.$/,'');
    let label=host;
    if(host==='web.archive.org')label='Web Archive';
    else if(archiveTodayHost.test(host))label='Archive.today';
    return '<p class="mt-1 text-xs text-gray-600 dark:text-gray-300">替代網址 <a href="'+esc(url.href)+
      '" target="_blank" rel="noopener noreferrer" class="text-primary-500 hover:text-primary-600 underline" style="overflow-wrap:anywhere">'+esc(label)+'</a></p>';
  }catch{return ''}
}
export function bookmarkReferences(item) {
  const links=(item.references||[]).filter(ref=>{
    try{return ['http:','https:'].includes(new URL(ref.url).protocol)}catch{return false}
  });
  if(!links.length)return '';
  return '<div class="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-sm" aria-label="延伸參考網址">'+
    links.map(ref=>{
      const hn=ref.kind==='hacker-news';
      const label=hn?'Hacker News 留言':ref.title||new URL(ref.url).hostname;
      const icon=hn
        ?'<img src="https://news.ycombinator.com/favicon.ico" width="16" height="16" alt="" loading="lazy" class="h-4 w-4 shrink-0">'
        :'<span aria-hidden="true">↗</span>';
      return '<a href="'+esc(ref.url)+'" target="_blank" rel="noopener noreferrer" title="'+esc(hn?ref.title||label:label)+
        '" class="inline-flex max-w-full min-w-0 items-center gap-1.5 text-primary-500 hover:text-primary-600">'+
        icon+'<span class="min-w-0 break-words">'+esc(label)+'</span></a>';
    }).join('')+'</div>';
}
export function renderSummary(markdown,baseUrl,mathMode='web') {
  return md.render(String(markdown||''),{mathMode}).replace(/\b(href|src)="([^"]*)"/gi,(full,attr,encoded)=>{
    const value=encoded.replaceAll('&amp;','&');
    try {
      const u=new URL(value,baseUrl);
      if(!['http:','https:','mailto:'].includes(u.protocol))return attr+'="#"';
      return attr+'="'+esc(u.href)+'"';
    }catch{return attr+'="#"'}
  });
}
// Use inline styles and table cells so the same compact bar works in RSS/email clients.
export function readingStatsHtml(reading) {
  const fmt=n=>Number.isFinite(n)&&n>=0?String(n):'未知';
  const original=reading.original?.chars, summary=reading.summary_metrics?.chars;
  const reduction=Number.isFinite(reading.reduction_percent)?reading.reduction_percent:null;
  const remaining=reduction===null?null:Math.max(0,100-reduction);
  const green=Math.min(100,remaining??0);
  const gray=100-green;
  const label=remaining===null?'剩餘未知':'剩餘 '+remaining+'%';
  const cell=(width,color)=>width>0?'<td width="'+width+'%" bgcolor="'+color+'" style="width:'+width+'%;height:8px;line-height:8px;font-size:1px;padding:0;border:0;background-color:'+color+'">&nbsp;</td>':'';
  return '<div class="mb-2 text-xs text-gray-600 dark:text-gray-300" style="margin:4px 0 8px;font-size:.8em;line-height:1.5">'+
    (reduction===null?'':'<table role="presentation" aria-hidden="true" width="100%" cellspacing="0" cellpadding="0" style="width:100%;table-layout:fixed;border:0;border-spacing:0;border-collapse:collapse;border-radius:4px;overflow:hidden;margin:0 0 4px"><tr>'+cell(gray,'#64748b')+cell(green,'#22a06b')+'</tr></table>')+
    '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="width:100%;table-layout:fixed;border:0;border-spacing:0;border-collapse:collapse;margin:0"><tr>'+
    '<td align="left" style="border:0;padding:0;text-align:left;white-space:nowrap">原文 '+fmt(original)+' 字</td>'+
    '<td align="center" style="border:0;padding:0;text-align:center;white-space:nowrap">'+label+'</td>'+
    '<td align="right" style="border:0;padding:0;text-align:right;white-space:nowrap">摘要 '+fmt(summary)+' 字</td></tr></table></div>';
}
// Keep a shared card renderer while only the permalink/preview exposes the long summary.
export function bookmarkArticleHtml(item,categories=[],relatedNotesHtml='',permalink='',showAdminLink=false,{showReading=true,showRecommendation=true,mathMode='web',layout=showReading&&mathMode==='web'?'detail':'list'}={}) {
  const target=item.url,date=bookmarkDate(item);
  const destination=permalink||bookmarkPermalink(item);
  const hasReading=item.reading_summary?.summary;
  const remaining=Number.isFinite(item.reading_summary?.reduction_percent)?Math.max(0,100-item.reading_summary.reduction_percent):null;
  const readingLabel=remaining!==null&&remaining<=100?'原文縮減至 '+remaining+'% 精讀摘要':'精讀摘要';
  const english='<p class="mt-1 text-sm leading-snug"><a class="text-primary-500 hover:text-primary-600" href="'+esc(target)+'" target="_blank" rel="noopener noreferrer">'+renderMathTitle(item.title_original && item.title_original!==item.title ? item.title_original : '開啟原文',mathMode)+'</a></p>';
  let image=null;
  try {
    const uri=new URL(item.image_url||'');
    if(uri.protocol==='https:' && !uri.username && !uri.password)
      image=mathMode==='rss'?(rssPublisherImages.get(uri.href)||uri.href):uri.href;
  }catch{}
  const thumbnail=image
    ? '<a href="'+esc(target)+'" target="_blank" rel="noopener noreferrer" '+
      'class="bookmark-image mt-2 block w-full max-w-56 md:max-w-none" aria-label="開啟原始文章">'+
      '<img src="'+esc(image)+'" alt="" width="176" loading="lazy" decoding="async" referrerpolicy="no-referrer" '+
      'class="max-h-40 w-full rounded-md object-contain" style="max-width:100%;height:auto;max-height:160px;object-fit:contain"></a>'
    : '';
  const imageFallback=mathMode==='rss'&&image&&/\.webp$/i.test(new URL(image).pathname)
    ? '<p class="bookmark-rss-image-fallback" style="margin:3px 0 8px;font-size:small"><a href="'+esc(destination)+'">在網站看圖片</a></p>'
    : '';
  const shortSummary=item.summary?renderSummary(item.summary,item.url,mathMode):'';
  const readingLink=layout==='list'&&hasReading
    ? '<a class="bookmark-reading-link text-primary-500" href="'+esc(destination+'#reading-summary')+'">'+readingLabel+'</a>' : '';
  const shortWithLink=shortSummary+(readingLink?'<p class="bookmark-reading-line">'+readingLink+'</p>':'');
  const summary=shortWithLink?'<div class="bookmark-summary text-gray-700 dark:text-gray-200"><div class="prose max-w-none text-sm dark:prose-invert">'+shortWithLink+'</div></div>':'';
  const reading=layout==='detail' && showReading && hasReading
    ? '<section id="reading-summary" class="my-3 min-w-0" aria-label="精讀摘要"><p class="font-bold">精讀摘要</p>'+readingStatsHtml(item.reading_summary)+'<div class="prose max-w-none text-sm dark:prose-invert">'+renderSummary(item.reading_summary.summary,item.url,mathMode)+'</div></section>' : '';
  const tags=bookmarkTags(item,categories).map(t=>
    '<a class="text-primary-500" href="/bookmarks/tags/'+encodeURIComponent(t.id)+'/">#'+esc(t.name)+'</a>').join(' ');
  const tagLine=tags?'<div class="bookmark-tags flex flex-wrap items-center gap-3 text-sm">'+tags+'</div>':'';
  const star=showRecommendation&&item.status===4?'<span class="bookmark-recommended-star" aria-hidden="true" style="color:#eab308">★</span> ':'';
  const status=item.status!==3&&item.status!==4?'<span class="text-gray-500">未公開</span>':'';
  const adminLink=showAdminLink && item.id
    ? '<a class="text-gray-500 hover:text-primary-500" href="/bookmarks/admin/?edit='+encodeURIComponent(item.id)+'" target="_blank" rel="noopener noreferrer">後台管理 ↗</a>' : '';
  const relatedNotes=relatedNotesHtml
    ? '<aside aria-label="引用隨筆" class="mt-3 min-w-0 rounded-r-lg border-l-4 border-primary-500 bg-gray-50/60 px-3 py-2 dark:bg-gray-800/40">'+
      '<hr><p><strong>引用隨筆</strong></p>'+relatedNotesHtml+'</aside>' : '';
  const html='<article class="border-b border-gray-300/40 py-4 dark:border-gray-700">'+
    '<div class="mb-2 flex items-center justify-between gap-3 text-xs">'+
    '<time class="text-gray-500" datetime="'+esc(date)+'">'+esc(date)+'</time>'+status+adminLink+'</div>'+
    '<div class="bookmark-layout bookmark-layout-'+(layout==='detail'?'detail':'list')+(image?' bookmark-layout-with-image':'')+'">'+
    '<h1 class="bookmark-heading text-xl leading-snug font-bold">'+star+'<a class="text-primary-500 hover:text-primary-600 dark:hover:text-primary-400" href="'+
    esc(destination)+'">'+renderMathTitle(item.title,mathMode)+'</a></h1>'+
    '<div class="bookmark-origin min-w-0">'+english+
    '<div class="mt-1 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs text-gray-600 dark:text-gray-300">'+
    bookmarkSource(item.url,mathMode)+'</div>'+alternateSource(item)+'</div>'+thumbnail+imageFallback+summary+tagLine+'</div>'+reading+
    bookmarkReferences(item)+relatedNotes+'</article>';
  // RSS viewers may not implement viewport-based loading or async decoding.
  // Keep ordinary HTTPS img sources and privacy attributes; only remove those hints.
  return mathMode==='rss' ? html.replace(/<img\b[^>]*>/gi,tag=>tag.replace(/\s+(?:loading|decoding)=("[^"]*"|'[^']*')/gi,'')) : html;
}
