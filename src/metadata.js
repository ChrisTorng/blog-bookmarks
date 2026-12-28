// Admin-only inspection; never called while a bookmark is saved.
export function invalidSummary(s) {
  const text=String(s||'').trim();
  return !text||text.length<15||/^(?:抱歉|sorry)$/i.test(text)||
    (text.length<500&&/(?:請稍等.{0,100}(?:連線安全|網站連線)|checking (?:your browser|if the site connection is secure)|just a moment|enable cookies to continue|此網站正在驗證)/i.test(text))||
    /(?:請確保.{0,30}瀏覽器|啟用.{0,15}JavaScript|請啟用\s*JS|沒有權限存取|請登入.{0,30}帳號|繼續操作，請登入|協助.{0,20}help\.ft\.com|Google 系統偵測到|解開 CAPTCHA 後|access denied|verify you are human|解開 CAPTCHA|請完成 CAPTCHA|captcha required|captcha challenge|rate limit exceeded)/i.test(text);
}
const clean=s=>String(s||'').replace(/&amp;/g,'&').replace(/&quot;/g,'"').replace(/&#39;/g,"'").replace(/<[^>]*>/g,'').replace(/\s+/g,' ').trim();
export function metadata(html) {
  const tags=[...html.matchAll(/<meta\b[^>]*>/gi)].map(m=>m[0]);
  function find(name) {
    const tag=tags.find(t=>t.match(/\s(?:property|name)\s*=\s*(["'])(.*?)\1/i)?.[2]?.toLowerCase()===name);
    return tag?.match(/\scontent\s*=\s*(["'])(.*?)\1/i)?.[2]||'';
  }
  return {title:clean(find('og:title')||find('twitter:title')||html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]),
    description:clean(find('og:description')||find('description')), originalUrl:clean(find('og:url'))};
}
export function sameArticle(a,b) {
  try {const x=new URL(a),y=new URL(b);return x.hostname===y.hostname&&x.pathname.replace(/\/+$/,'')===y.pathname.replace(/\/+$/,'')&&x.search===y.search;}
  catch{return false;}
}
export function trustedTitle(title) {
  return title.length>=5&&title.length<=500&&!/^(?:home|welcome|sign in|login|access denied|403|404|just a moment|hacker news|reddit|verification required|enable javascript)/i.test(title);
}

export async function inspect(url,fetcher=fetch) {
  const parsed=new URL(url);
  if(parsed.protocol!=='https:'||!parsed.hostname.includes('.')||parsed.username||parsed.password||parsed.port||/^(?:localhost|[0-9.]+)$/.test(parsed.hostname)||/\.(?:local|internal|test|localhost)$/.test(parsed.hostname))return null;
  const res=await fetcher(url,{redirect:'manual'});
  if(!res.ok||!(res.headers.get('Content-Type')||'').includes('text/html'))return null;
  const data=metadata((await res.text()).slice(0,1000000));
  if(data.originalUrl && !sameArticle(url,new URL(data.originalUrl,url).href))return null;
  return trustedTitle(data.title)?data:null;
}

export async function hnExact(url,fetcher=fetch) {
  const u=new URL(url);
  if(u.hostname==='news.ycombinator.com'&&u.pathname==='/item'){
    const id=u.searchParams.get('id');
    if(!/^[0-9]+$/.test(id||''))return null;
    const r=await fetcher('https://hacker-news.firebaseio.com/v0/item/'+id+'.json');
    const x=r.ok?await r.json():null;
    return x?.id===Number(id)&&trustedTitle(x.title||'')?{title:x.title,source:'hn-item-id'}:null;
  }
  const q=new URL('https://hn.algolia.com/api/v1/search');
  q.searchParams.set('query',u.hostname+u.pathname);
  q.searchParams.set('tags','story');
  q.searchParams.set('hitsPerPage','50');
  const r=await fetcher(q.href);
  if(!r.ok)return null;
  const matches=((await r.json()).hits||[]).filter(x=>x.url&&sameArticle(url,x.url)&&trustedTitle(x.title||''));
  return matches.length===1?{title:matches[0].title,source:'hn-exact-url'}:null;
}

export async function review(item,transport=fetch) {
  let publisher=null,hn=null,archive=null,betaCat=null;
  try {publisher=await inspect(item.url,transport);}catch{}
  try {hn=await hnExact(item.url,transport);}catch{}
  try {
    const target=new URL(item.redirect_url);
    if(!publisher && ['archive.is','archive.ph','web.archive.org'].includes(target.hostname) &&
       !target.pathname.startsWith('/submit/')){
      const page=await inspect(target.href,transport);
      if(page && page.originalUrl && sameArticle(item.url,page.originalUrl))archive=page;
    }
  }catch{}
  if(!hn && !publisher && !archive){try{betaCat=await betaCatExact(item,transport);}catch{}}
  const title=hn?.title||publisher?.title||archive?.title||betaCat?.title||null;
  const description=publisher?.description||archive?.description||null;
  return {verified:!!title,title_original:title,
    source:hn?.source||(publisher?'publisher-exact-url':archive?'archive-exact-url':betaCat?.source||null),
    summary:description&&!invalidSummary(description)?description:null,
    invalid_existing_summary:invalidSummary(item.summary)};
}

export async function betaCatExact(item,transport=fetch) {
  if(!item.created_at)return null;
  const t=Date.parse(item.created_at);
  if(!Number.isFinite(t))return null;
  const dates=[0,-1,-2,-3].map(n=>new Date(t+n*86400000).toISOString().slice(0,10));
  for(const date of dates){
    try{
      const page=await transport('https://hackernews.betacat.io/daily/'+date+'/',{redirect:'manual'});
      if(!page.ok)continue;
      const html=(await page.text()).slice(0,1500000);
      const links=[...html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)];
      const matching=links.filter(m=>m[1].includes('post-url')).filter(m=>{
        const url=m[1].match(/href=["']([^"']+)["']/)?.[1];
        return url&&sameArticle(item.url,url.replace(/&amp;/g,'&'));
      });
      if(matching.length!==1)continue;
      const title=clean(matching[0][2]);
      if(trustedTitle(title))return {title,source:'betacat-exact-url',date};
    }catch{}
  }
  return null;
}

const commentaryOpening=/^[#*\s]*(?:根據(?:你)?(?:所)?提供的(?:文本(?:內容)?|文字(?:內容)?|內容|資料|文章)[，,。]|(?:這些|各個)段落(?:之間)?(?:存在|有|互相)|段落\s*\d+\s*(?:指出|提到|指稱|表示)|(?:based on|according to) the (?:provided|given) (?:text|passages?)[,.])/i;
export const isSummaryCommentary=summary=>commentaryOpening.test(summary);

// Narrow signals only: do not confuse articles ABOUT JavaScript, authentication,
// or CAPTCHA with their own failed page-load message.
export function needsSummaryRepair(summary) {
  const s=String(summary||'').trim();
  return invalidSummary(s) || isSummaryCommentary(s) ||
    // Require both a missing/technical input signal and an explicit failure to
    // summarize; technical articles mentioning CSS alone are not failures.
    (/^[#*\s]*(?:抱歉[，,。\s]*)?(?:由於|因為|根據|您提供|你提供|所提供|提供的|目前提供|原文|本文片段|the (?:provided|supplied)|(?:based on|due to) the)/i.test(s) &&
      /(?:僅|只|只有|皆為|沒有|並無|缺乏|未提供|不足|only|no (?:actual|article|body)|does not contain).{0,90}(?:CSS|HTML|JavaScript|樣式|代碼|程式碼|正文|內文|新聞內容|文章內容|article (?:content|text)|source code)/i.test(s) &&
      /(?:無法|不能|難以|不足以|無從).{0,24}(?:摘要|總結|概述)|(?:cannot|unable to|not possible to).{0,30}summariz/i.test(s)) ||
    /^(?:常見漏洞與暴露(?:（CVE）)?|no description|not found)$/i.test(s) ||
    /(?:Google 系統偵測到來自|解開 CAPTCHA 後|請啟用 JS 並關閉|繼續操作，請登入你的 Reddit 帳號|你沒有權限存取這個伺服器|如需協助，請造訪 help\.ft\.com|請確保您的瀏覽器支援 JavaScript 和 Cookies)/i.test(s);
}
