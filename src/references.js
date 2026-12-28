import {normalUrl} from './data.js';
import {sameArticle,trustedTitle} from './metadata.js';
import {safeArticleUrl} from './auto-summary.js';
import {fetchReadingText,readLimitedText} from './reading.js';
import {summarizeSubmittedArticle} from './summary-repair.js';
import {extractArticle} from './triage.js';
import {fetchRedirectTitle} from './redirect-title.js';

// Never suggest a discussion by approximate title. Only an exact source URL match
// may create a Hacker News reference, with the most-discussed exact thread preferred.
export async function findHnDiscussion(urls,transport=fetch) {
  const sources=[...new Set(urls.filter(Boolean).map(value=>normalUrl(value)))];
  let best=null;
  for(const source of sources){
    const u=new URL(source);
    if(u.hostname==='news.ycombinator.com' && u.pathname==='/item'
      && /^[0-9]+$/.test(u.searchParams.get('id')||'')) {
      const id=u.searchParams.get('id');
      const response=await transport('https://hacker-news.firebaseio.com/v0/item/'+id+'.json',{redirect:'error',signal:AbortSignal.timeout(4500)});
      const item=response.ok?await response.json():null;
      if(item?.id===Number(id) && item.type==='story')
        return {url:'https://news.ycombinator.com/item?id='+id,
          title:String(item.title||'Hacker News 留言').slice(0,500),kind:'hacker-news'};
      continue;
    }
    const query=new URL('https://hn.algolia.com/api/v1/search');
    query.searchParams.set('query',u.hostname+u.pathname);
    query.searchParams.set('tags','story');
    query.searchParams.set('hitsPerPage','100');
    const response=await transport(query.href,{redirect:'error',signal:AbortSignal.timeout(4500)});
    if(!response.ok)continue;
    const hits=(await response.json()).hits||[];
    for(const hit of hits){
      if(!hit.url || !sameArticle(source,hit.url) || !/^[0-9]+$/.test(String(hit.objectID||'')))continue;
      const comments=Number(hit.num_comments)||0,points=Number(hit.points)||0;
      if(!best || comments>best.comments || (comments===best.comments&&points>best.points))
        best={id:String(hit.objectID),title:hit.title,comments,points};
    }
  }
  return best?{url:'https://news.ycombinator.com/item?id='+best.id,
    title:trustedTitle(String(best.title||''))?best.title:'Hacker News 留言',kind:'hacker-news'}:null;
}

export async function lookupReference(raw,transport=fetch) {
  if(!raw||typeof raw!=='object')throw Error('參考網址格式無效');
  const url=normalUrl(String(raw.url||'').trim());
  if(url.length>4096)throw Error('參考網址過長');
  if(raw.type==='hn'){
    const candidates=[url];
    if(raw.redirect_url){
      try{candidates.push(normalUrl(raw.redirect_url))}catch{}
    }
    const found=await findHnDiscussion(candidates,transport);
    return {found:!!found,reference:found};
  }
  if(raw.type!=='title')throw Error('參考網址查詢類型無效');
  const u=new URL(url);
  if(u.hostname==='news.ycombinator.com' && u.pathname==='/item'){
    let hn=null;
    try{hn=await findHnDiscussion([url],transport);}catch{}
    if(hn)return {found:true,reference:hn};
  }
  // Same bounded, public-HTTPS metadata lookup as a fixed reading target.
  // Only safe same-origin redirects are followed. Never accept a challenge title.
  let title='';
  try{title=await fetchRedirectTitle(url,url,transport);}catch{}
  return {found:!!title,reference:{url,title:title||u.hostname,kind:'link'}};
}

const githubReadme=html=>[...html.matchAll(/<article\b([^>]*)>[\s\S]*?<\/article>/gi)]
  .find(([,attributes])=>/\bclass="[^"]*\bmarkdown-body\b[^"]*"/i.test(attributes))?.[0];

async function referenceText(url,transport) {
  const source=new URL(url);
  const repo=source.hostname==='github.com'&&source.pathname.match(/^\/([\w.-]+)\/([\w.-]+)\/?$/);
  if(repo){
    const html=await fetchReadingText(url,transport,githubReadme);
    if(html)return html;
    const api='https://api.github.com/repos/'+repo.slice(1).map(encodeURIComponent).join('/')+'/readme';
    const response=await transport(api,{redirect:'error',signal:AbortSignal.timeout(4500),
      headers:{Accept:'application/vnd.github.raw+json','User-Agent':'blog-bookmarks'}});
    if(response.ok&&/^(?:text\/plain|application\/vnd\.github\.raw\+json)\b/i.test(response.headers.get('content-type')||''))
      return await readLimitedText(response,250000);
    return null;
  }
  const hnId=source.hostname==='news.ycombinator.com'&&source.pathname==='/item'&&source.searchParams.get('id');
  if(hnId&&/^\d+$/.test(hnId)){
    const response=await transport('https://hacker-news.firebaseio.com/v0/item/'+hnId+'.json',{
      redirect:'error',signal:AbortSignal.timeout(4500)
    });
    const text=response.ok&&await readLimitedText(response,250000);
    const story=text&&JSON.parse(text);
    return story?.type==='story'&&typeof story.text==='string' ? extractArticle('<article>'+story.text+'</article>') : null;
  }
  return fetchReadingText(url,transport);
}

export async function previewReferenceSummary(env,raw,transport=fetch) {
  const safe=safeArticleUrl(String(raw?.url||'').trim());
  if(!safe||safe.length>4096)throw Error('請提供有效的公開 HTTPS 參考網址');
  const url=normalUrl(safe);
  let text;
  try{text=(await referenceText(url,transport))?.trim();}catch{}
  if(!text||text.length<60)throw Error('找不到足夠的參考網頁正文。請換一個網址，或貼入文章全文。');
  const title=String(raw.title||'').trim().slice(0,500);
  return {summary:await summarizeSubmittedArticle(env,{title,url},text),saved:false};
}
