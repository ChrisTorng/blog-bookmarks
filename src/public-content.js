import { formatReadingCount } from './reading-format.js';
import MarkdownIt from 'markdown-it';
import { mathMarkdown, renderMathTitle } from './math-content.js';
import { esc } from './data.js';
import { archiveTodayHost, primaryUrl } from './redirect.js';

// Mirrors the public site's SafeMarkdown: untrusted inline HTML is inert,
// CommonMark/GFM tables and autolinks work, and soft line breaks stay legible.
const md = mathMarkdown(new MarkdownIt({html:false,linkify:true,breaks:true,typographer:false}));

// Same public link policy as the site shell. Render at the source so private
// preview and RSS do not depend on any client-side script to add the cue.
const siteOrigins=new Set(['https://christorng.idv.tw','https://blog-staging.christorng.idv.tw']);
function externalHttp(value){
  try {
    const url=new URL(value);
    return /^https?:$/.test(url.protocol)&&!siteOrigins.has(url.origin);
  }catch{return false;}
}
const externalAttributes=' target="_blank" rel="noopener noreferrer" data-external-link="true"';
function externalMark(mode){
  if(mode==='rss')return '<span aria-hidden="true" data-external-link-icon="true"> ↗</span>';
  return '<svg xmlns="http://www.w3.org/2000/svg" class="bookmark-external-link-icon" data-external-link-icon="true" aria-hidden="true" focusable="false" width="14" height="14" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" style="display:inline-block;vertical-align:-.1em;margin-inline-start:.18em;flex:none"><path d="M11 4h5v5m0-5-7 7m4-3v7H5V7h7"/></svg>';
}
const outsideAttrs=url=>externalHttp(url)?externalAttributes:'';
const outsideMark=(url,mode)=>externalHttp(url)?externalMark(mode):'';

md.renderer.rules.link_open=(tokens,i,options,env,self)=>{
  const token=tokens[i];
  const value=token.attrGet('href');
  try{
    const url=new URL(value,env.baseUrl);
    token.attrSet('href',['http:','https:','mailto:'].includes(url.protocol)?url.href:'#');
    if(externalHttp(url)){
      token.attrSet('target','_blank');
      token.attrSet('rel','noopener noreferrer');
      token.attrSet('data-external-link','true');
    }
  }catch{token.attrSet('href','#');}
  return self.renderToken(tokens,i,options);
};
md.renderer.rules.link_close=(tokens,i,options,env,self)=>{
  let j=i-1;
  while(j>=0&&tokens[j].type!=='link_open')j--;
  // The image itself can already be a link; don't decorate image-only links.
  const label=tokens.slice(j+1,i);
  const mark=j>=0&&tokens[j].attrGet('data-external-link')==='true'&&
    label.some(t=>t.type==='text'&&t.content.trim()||t.type==='code_inline'||t.type==='math_inline')?
    externalMark(env.mathMode):'';
  return mark+self.renderToken(tokens,i,options);
};

export const bookmarkPermalink = item => item.slug
  ? '/bookmarks/' + encodeURIComponent(item.slug) + '/'
  : '/bookmarks/view/?id=' + encodeURIComponent(item.id);
export const bookmarkDate = item => (item.published_at || item.status_at || item.created_at || '').slice(0,10);

export function bookmarkTags(item,categories=[]) {
  const byName = new Map(categories.map(t=>[t.name.toLowerCase(),t]));
  return (item.tags||[]).map(name=>{
    const category=byName.get(String(name).toLowerCase());
    return {id:category?.id||String(name).toLowerCase(),name:category?.name_zh||category?.name||name};
  });
}
export function bookmarkSource(url) {
  try {
    const u=new URL(url);
    if(u.protocol!=='https:' && u.protocol!=='http:')return '';
    if (u.username || u.password) return '';
    return '<img class="bookmark-original-favicon" src="https://www.google.com/s2/favicons?domain='+encodeURIComponent(u.hostname)+
      '&amp;sz=32" alt="" width="16" height="16" loading="lazy" decoding="async" referrerpolicy="no-referrer" style="display:inline-block;vertical-align:text-bottom;margin-right:0.35em">';
  }catch{return ''}
}
function alternateSource(item,mathMode) {
  try {
    const url=new URL(item.preferred_url || primaryUrl(item));
    const original=new URL(item.url);
    original.hash='';
    url.hash='';
    if(!['http:','https:'].includes(url.protocol)||url.username||url.password||url.href===original.href)return '';
    // Keep the visible service names in sync with the main site's BookmarkPublicItem.
    const host=url.hostname.replace(/\.$/,'');
    let label=host;
    if(host==='web.archive.org')label='Web Archive';
    else if(archiveTodayHost.test(host))label='Archive.today';
    if(item.redirect_title?.trim())label=item.redirect_title.trim();
    return '<p class="mt-1 text-xs text-gray-600 dark:text-gray-300">替代網址 <a href="'+esc(url.href)+
      '"'+outsideAttrs(url)+' class="text-primary-500 hover:text-primary-600 underline" style="overflow-wrap:anywhere">'+esc(label)+outsideMark(url,mathMode)+'</a></p>';
  }catch{return ''}
}
export function bookmarkReferences(item,mathMode='web') {
  const seen=new Set([item.url,item.preferred_url||primaryUrl(item)]);
  const links=(item.references||[]).filter(ref=>{
    try{const u=new URL(ref.url);if(!['http:','https:'].includes(u.protocol)||u.username||u.password||seen.has(u.href))return false;seen.add(u.href);return true}catch{return false}
  });
  if(!links.length)return '';
  return '<div class="mt-1 space-y-1 text-xs" aria-label="延伸參考網址">'+
    links.map(ref=>{
      const hn=ref.kind==='hacker-news';
      const title=ref.title?.trim();
      const prefix=ref.label?.trim()||(hn?'Hacker News 留言':'');
      const actual=title&&title!==prefix&&(!hn||title!=='Hacker News 留言'&&title!==new URL(ref.url).hostname)?title:'';
      const label=prefix?(actual?prefix+'：'+actual:prefix):title||new URL(ref.url).hostname;
      const icon=hn
        ?'<img src="https://news.ycombinator.com/favicon.ico" width="16" height="16" alt="" loading="lazy" class="h-4 w-4 shrink-0">'
        :bookmarkSource(ref.url);
      return '<p class="bookmark-reference-line"><a href="'+esc(ref.url)+'"'+outsideAttrs(ref.url)+' title="'+esc(label)+
        '" class="inline-flex max-w-full min-w-0 items-center gap-1.5 text-primary-500 hover:text-primary-600">'+
        icon+'<span class="min-w-0 break-words" style="overflow-wrap:anywhere">'+esc(label)+outsideMark(ref.url,mathMode)+'</span></a></p>';
    }).join('')+'</div>';
}
export function renderSummary(markdown,baseUrl,mathMode='web') {
  return md.render(String(markdown||''),{mathMode,baseUrl}).replace(/\b(src)="([^"]*)"/gi,(full,attr,encoded)=>{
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
  const fmt=formatReadingCount;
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
    '<td align="left" style="border:0;padding:0;text-align:left;white-space:nowrap">原文 '+fmt(original)+'</td>'+
    '<td align="center" style="border:0;padding:0;text-align:center;white-space:nowrap">'+label+'</td>'+
    '<td align="right" style="border:0;padding:0;text-align:right;white-space:nowrap">摘要 '+fmt(summary)+'</td></tr></table></div>';
}
// Lists use a reading link; all single-entry renderings (including RSS) can show the full summary.
export function bookmarkArticleHtml(item,categories=[],relatedNotesHtml='',permalink='',showAdminLink=false,{showReading=true,showRecommendation=true,mathMode='web',entryMeta=false,asReference=false,layout=showReading&&mathMode==='web'?'detail':'list'}={}) {
  const target=item.url,date=bookmarkDate(item);
  const destination=permalink||bookmarkPermalink(item);
  const hasReading=item.reading_summary?.summary;
  const remaining=Number.isFinite(item.reading_summary?.reduction_percent)?Math.max(0,100-item.reading_summary.reduction_percent):null;
  const readingLabel=remaining!==null&&remaining<=100?'原文縮減至 '+remaining+'% 精讀摘要':'精讀摘要';
  const english='<p class="mt-1 text-sm leading-snug"><a class="text-primary-500 hover:text-primary-600" href="'+esc(target)+'"'+outsideAttrs(target)+'>'+bookmarkSource(target)+renderMathTitle(item.title_original && item.title_original!==item.title ? item.title_original : '開啟原文',mathMode)+outsideMark(target,mathMode)+'</a></p>';
  let image=null;
  try {
    const uri=new URL(item.image_url||'');
    if(uri.protocol==='https:' && !uri.username && !uri.password)
      image=uri.href;
  }catch{}
  const thumbnail=image
    ? '<a href="'+esc(target)+'"'+outsideAttrs(target)+' '+
      'class="bookmark-image mt-2 block w-full max-w-56 md:max-w-none" aria-label="開啟原始文章">'+
      '<img src="'+esc(image)+'" alt="" width="176" loading="lazy" decoding="async" referrerpolicy="no-referrer" '+
      'class="max-h-40 w-full rounded-md object-contain" style="max-width:100%;height:auto;max-height:160px;object-fit:contain"></a>'
    : '';
  const imageFallback=mathMode==='rss'&&image&&/\.webp$/i.test(new URL(image).pathname)
    ? '<p class="bookmark-rss-image-fallback" style="margin:3px 0 8px;font-size:small"><a href="'+esc(destination)+'">在網站看圖片</a></p>'
    : '';
  const shortSummary=item.summary?renderSummary(item.summary,item.url,mathMode):'';
  const readingLink=!showReading&&hasReading
    ? '<a class="bookmark-reading-link text-primary-500" href="'+esc(destination+'#reading-summary')+'">'+readingLabel+'</a>' : '';
  const shortWithLink=shortSummary+(readingLink?'<p class="bookmark-reading-line">'+readingLink+'</p>':'');
  const summary=shortWithLink?'<div class="bookmark-summary text-gray-700 dark:text-gray-200"><div class="prose max-w-none text-sm dark:prose-invert">'+shortWithLink+'</div></div>':'';
  const reading=showReading && hasReading
    ? '<section id="reading-summary" class="my-3 min-w-0" aria-label="精讀摘要"><p class="font-bold">精讀摘要</p>'+readingStatsHtml(item.reading_summary)+'<div class="prose max-w-none text-sm dark:prose-invert">'+renderSummary(item.reading_summary.summary,item.url,mathMode)+'</div></section>' : '';
  const tags=bookmarkTags(item,categories).map(t=>
    '<a class="text-primary-500" href="/bookmarks/tags/'+encodeURIComponent(t.id)+'/">#'+esc(t.name)+'</a>').join(' ');
  const tagLine=tags?' <span class="entry-tags">'+tags+'</span>':'';
  // This is an already-projected Taiwan calendar day. Do not recompute RSS publication times.
  const displayDate=/^\d{4}-\d\d-\d\d$/.test(date)?date.split('-').map((part,i)=>i?Number(part):part).join('/'):date;
  const topMeta=mathMode==='web'&&entryMeta;
  const headingTag=asReference||topMeta&&layout==='list'?'h2':'h1';
  const headingClass=topMeta?(layout==='list'?'entry-list-title ':'entry-title '):'';
  const star=showRecommendation&&item.status===4?'<span class="bookmark-recommended-star" aria-hidden="true" style="color:#eab308">★</span> ':'';
  const status=item.status!==3&&item.status!==4?'<span class="text-gray-500">未公開</span>':'';
  const adminLink=showAdminLink && item.id
    ? '<a class="text-gray-500 hover:text-primary-500" href="/bookmarks/admin/?edit='+encodeURIComponent(item.id)+'" target="_blank" rel="noopener noreferrer">後台管理 ↗</a>' : '';
  const relatedNotes=relatedNotesHtml
    ? '<aside aria-label="引用隨筆" class="mt-3 min-w-0 rounded-r-lg border-l-4 border-primary-500 bg-gray-50/60 px-3 py-2 dark:bg-gray-800/40">'+
      '<p class="entry-reference-label" style="margin:0 0 .35rem;font-weight:700;"><strong>引用隨筆</strong></p>'+relatedNotesHtml+'</aside>' : '';
  const html='<article class="'+(asReference?'entry-reference-item':'border-b border-gray-300/40 py-4 dark:border-gray-700')+'"'+(asReference?' style="margin:0;padding:.25rem 0;border:0;"':'')+'>'+
    '<div class="entry-meta '+(topMeta||asReference?'':'mb-2 flex flex-wrap items-center gap-3 ')+'text-xs"'+(asReference?' style="margin:0 0 .3rem;"':'')+'>'+
    '<time class="text-gray-500" datetime="'+esc(date)+'">'+esc(displayDate)+'</time>'+tagLine+status+adminLink+'</div>'+
    '<div class="bookmark-layout bookmark-layout-'+(layout==='detail'?'detail':'list')+(image?' bookmark-layout-with-image':'')+'">'+
    '<'+headingTag+' class="'+headingClass+'bookmark-heading text-xl leading-snug font-bold"'+(asReference?' style="margin:.32rem 0 .4rem;font-size:1.25rem;line-height:1.35;"':'')+'>'+star+'<a class="text-primary-500 hover:text-primary-600 dark:hover:text-primary-400" href="'+
    esc(destination)+'">'+renderMathTitle(item.title,mathMode)+'</a></'+headingTag+'>'+
    '<div class="bookmark-origin min-w-0">'+english+alternateSource(item,mathMode)+bookmarkReferences(item,mathMode)+'</div>'+thumbnail+imageFallback+summary+'</div>'+reading+
    relatedNotes+'</article>';
  // RSS viewers may not implement viewport-based loading or async decoding.
  // Keep ordinary HTTPS img sources and privacy attributes; only remove those hints.
  return mathMode==='rss' ? html.replace(/<img\b[^>]*>/gi,tag=>tag.replace(/\s+(?:loading|decoding)=("[^"]*"|'[^']*')/gi,'')) : html;
}
