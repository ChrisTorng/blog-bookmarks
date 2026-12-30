// Shared semantic root selection for server-side article extraction.
// Work on bounded HTML, discard known page chrome before ranking candidates.
const bodyNames=new Set('article-body article-content entry-content post-content publication-content publication-body publication-abstract nova-legacy-e-text markdown-body post-body story-body article-text article__body article__content'.split(' '));
const noiseNames=new Set('ads comments comment comment-list comment-thread comment-section comment-replies comment-respond wp-block-comments article-comments post-comments disqus_thread comment-body comment-content comments-area comments-section comments-list comments-container discussion-thread related related-posts related-articles recommended-articles recommendations sidebar table-of-contents toc'.split(' '));
const voidTags=new Set('area base br col embed hr img input link meta param source track wbr'.split(' '));
const noiseTags=new Set('script style noscript nav aside footer header form iframe svg button template'.split(' '));
function attr(attrs,name){
 const match=attrs.match(new RegExp('(?:^|\\s)'+name+'\\s*=\\s*(?:"([^"]*)"|\'([^\']*)\'|([^\\s>]+))','i'));
 return match?.[1]??match?.[2]??match?.[3]??'';
}
const words=value=>value.toLowerCase().split(/\s+/).filter(Boolean);
function isNoise(tag,attrs){
 const names=words(attr(attrs,'class')).concat(words(attr(attrs,'id')));
 return noiseTags.has(tag)||names.some(n=>noiseNames.has(n)||/^comments[-_]/.test(n)||/commentslist|commentitem/.test(n))||
  /(?:^|\s)hidden(?:[\s=>]|$)/i.test(attrs)||attr(attrs,'aria-hidden')==='true'||['navigation','complementary','contentinfo'].includes(attr(attrs,'role'));
}
function priority(tag,attrs){
 const cls=words(attr(attrs,'class')),id=attr(attrs,'id').toLowerCase();
 if(cls.some(c=>bodyNames.has(c))||['article-body','article'].includes(id)||attr(attrs,'itemprop').toLowerCase()==='articlebody'||attr(attrs,'data-testid')==='article-body')return 3;
 if(tag==='article')return 2;
 if(tag==='main'||attr(attrs,'role')==='main')return 1;
 return tag==='body'?0:-1;
}
function textLength(html){return html.replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim().length;}
function choose(items){
 const longest=a=>a.sort((a,b)=>b.length-a.length)[0];
 const best=longest(items.slice());
 if(!best)return null;
 const preferred=longest(items.filter(x=>x.priority===3))||longest(items.filter(x=>x.priority===2));
 if(!preferred)return best;
 return best.length>Math.max(preferred.length*3,preferred.length+1000)&&best.prose>=4?best:preferred;
}
export function selectArticleRoot(html,{allowBody=false}={}){
 const raw=String(html||'').replace(/<!--[\s\S]*?-->|<(script|style|noscript)\b[^>]*>[\s\S]*?<\/\1>/gi,' ');
 const tokens=/<(\/?)([a-z][\w:-]*)\b((?:"[^"]*"|'[^']*'|[^'">])*)>/gi;
 const stack=[],ranges=[],candidates=[];
 let match;
 while((match=tokens.exec(raw))){
  const [,close,name,attrs]=match,tag=name.toLowerCase();
  if(close){
   let index=stack.length-1;
   while(index>=0&&stack[index].tag!==tag)index--;
   if(index<0)continue;
   const closed=stack[index];
   stack.length=index;
   if(closed.noise&&!closed.inNoise)ranges.push([closed.start,tokens.lastIndex]);
   if(!closed.noise&&!closed.inNoise&&closed.priority>=0)candidates.push({...closed,end:match.index});
   continue;
  }
  const inNoise=stack.at(-1)?.inNoise||stack.at(-1)?.noise||false;
  const noise=isNoise(tag,attrs);
  if(voidTags.has(tag)||/\/\s*$/.test(attrs)){
   if(noise&&!inNoise)ranges.push([match.index,tokens.lastIndex]);
   continue;
  }
  stack.push({tag,start:match.index,content:tokens.lastIndex,noise,inNoise,priority:priority(tag,attrs)});
 }
 ranges.sort((a,b)=>a[0]-b[0]);
 const ranked=[];
 for(const c of candidates){
  if(c.priority===0&&!allowBody)continue;
  // Body is a very last fallback; it never outranks semantic page roots.
  let cursor=c.content,body='';
  for(const [a,b] of ranges){
   if(b<=cursor||a>=c.end)continue;
   body+=raw.slice(cursor,Math.max(cursor,a))+' ';
   cursor=Math.min(c.end,b);
  }
  body+=raw.slice(cursor,c.end);
  const paragraphs=[...body.matchAll(/<(p|pre|blockquote)\b[^>]*>([\s\S]*?)<\/\1>/gi)];
  if(!paragraphs.length&&c.priority!==0)continue;
  ranked.push({body,priority:c.priority,length:textLength(body),prose:paragraphs.filter(p=>textLength(p[2])>=65).length});
 }
 const semantic=ranked.filter(c=>c.priority>0);
 return choose(semantic.length?semantic:ranked)?.body||null;
}
