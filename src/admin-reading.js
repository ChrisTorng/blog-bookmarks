// The same owner-only Cloudflare Access boundary as the other bookmark admin pages.
export const readingAdminPath='/bookmarks/admin/reading/';
export const isReadingAdmin=path=>path===readingAdminPath||path===readingAdminPath.slice(0,-1);
const headers={
 'Cache-Control':'private, no-store',
 'X-Content-Type-Options':'nosniff',
 'X-Robots-Tag':'noindex, nofollow, noarchive',
 'Referrer-Policy':'no-referrer',
 'Content-Security-Policy':"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' https: data:; font-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"
};
const html=`<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>書籤精讀摘要</title>
<style>
:root{color-scheme:light dark;font:16px/1.6 system-ui,sans-serif;color:CanvasText;background:Canvas}
body{max-width:760px;margin:0 auto;padding:12px 12px 48px}h1{font-size:1.3rem;margin:0 0 10px}nav{display:flex;flex-wrap:wrap;gap:8px 16px}a{color:LinkText;overflow-wrap:anywhere}
button,textarea{font:inherit;color:inherit;box-sizing:border-box}button{min-height:40px;padding:5px 12px;border:1px solid GrayText;border-radius:6px;background:ButtonFace;cursor:pointer}button:disabled{opacity:.6;cursor:wait}
#generate[data-busy=true]{outline:2px dotted currentColor;animation:busy 1s linear infinite}@keyframes busy{50%{outline-color:transparent}}@media(prefers-reduced-motion:reduce){#generate[data-busy=true]{animation:none}}
#status{white-space:pre-wrap;overflow-wrap:anywhere;margin:.6em 0}#status.error{color:#d23f31}#result{white-space:pre-wrap;overflow-wrap:anywhere}
textarea{width:100%;min-height:160px;background:Field;border:1px solid GrayText;border-radius:6px;padding:7px}details{margin:12px 0}section[hidden]{display:none!important}
</style></head><body><h1>書籤精讀摘要</h1><nav><a id="full" href="/bookmarks/admin/">完整管理</a><a id="quick" href="/bookmarks/admin/quick/">快速處理</a><a id="original" target="_blank" rel="noopener noreferrer" hidden>開啟原文 ↗</a></nav>
<p id="title"></p><button type="button" id="generate" disabled>產生精讀摘要</button> <button type="button" id="refresh">查詢狀態</button> <button type="button" id="delete" hidden style="color:#c43d32">刪除精讀摘要</button>
<p id="status" role="status" aria-live="polite"></p><section id="resultBox" hidden><div id="result"></div></section>
<details id="paste"><summary>網站無法擷取時，貼入完整正文</summary><p>請貼入完整正文，不含導覽及留言；最多 50 萬字元、1.2 MB。</p><textarea id="content" aria-label="完整正文" maxlength="500000"></textarea></details>
<script type="module">
const $=id=>document.getElementById(id);
const id=new URLSearchParams(location.search).get('id')||'';
const valid=/^[a-f0-9-]{36}$/i.test(id);
const local=['localhost','127.0.0.1'].includes(location.hostname);
let busy=false,timer=0,polls=0,current=null;
if(valid){$('full').href='/bookmarks/admin/?edit='+encodeURIComponent(id);$('quick').href='/bookmarks/admin/quick/?id='+encodeURIComponent(id);}
function status(message,error=false){$('status').textContent=message;$('status').classList.toggle('error',error);}
function controls(){const pending=busy||!!current?.generating;$('generate').disabled=!valid||pending||!!current?.summary;$('generate').dataset.busy=String(pending);$('generate').textContent=pending?'產生中…':current?.summary?'已產生精讀摘要':'產生精讀摘要';$('refresh').disabled=busy;$('delete').hidden=!current?.summary;$('delete').disabled=pending;}
function show(value){current=value;if(value.url){$('original').href=value.url;$('original').hidden=false;}if(value.title)$('title').textContent=value.title;
 $('resultBox').hidden=!value.summary;$('result').textContent=value.summary||'';
 const metadata=value.chars!=null?'原文 '+(value.chars>=10000?Math.floor(value.chars/10000)+' 萬字':value.chars+' 字')+'。':'';
 status(value.error|| (value.generating?'正在產生精讀摘要…':value.summary?metadata+' 精讀摘要已儲存。':metadata+' 尚未產生精讀摘要。'),!!value.error);
 controls();if(value.generating){clearTimeout(timer);if(polls++<75)timer=setTimeout(lookup,4000);else status('仍未確認摘要完成；可再查詢狀態。',true);}
}
async function api(mode,content){
 const token=local&&sessionStorage.getItem('blog-bookmarks-admin-token');
 const r=await fetch('/bookmarks/api/admin/reading',{method:'POST',credentials:'same-origin',cache:'no-store',headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:JSON.stringify({id,mode,...(content?{content,complete:true}:{}),...(mode==='manual'?{stream:true}:{})})});
 if(!r.ok){const data=await r.json().catch(()=>null);throw Error(data?.error||'HTTP '+r.status);}
 if(!r.headers.get('Content-Type')?.includes('text/event-stream'))return r.json();
 const reader=r.body.getReader(),decoder=new TextDecoder();let buffer='',result,partial='';
 function event(raw){if(!raw.startsWith('data:'))return;const e=JSON.parse(raw.slice(5));if(e.type==='stage')status(e.text);if(e.type==='chunk'){partial+=e.text;$('resultBox').hidden=false;$('result').textContent=partial;}if(e.type==='result')result=e.result;if(e.type==='error')throw Error(e.error);}
 try{while(true){const {done,value}=await reader.read();if(done)break;buffer+=decoder.decode(value,{stream:true});const frames=buffer.split('\\n\\n');buffer=frames.pop();for(const frame of frames)event(frame);}buffer+=decoder.decode();if(buffer.trim())event(buffer);}
 finally{try{await reader.cancel()}catch{}}
 if(!result)throw Error('摘要串流中斷，請查詢狀態。');return result;
}
async function lookup(){if(!valid||busy)return;try{show(await api('lookup'));}catch(e){status(e.message,true);controls();}}
$('refresh').onclick=()=>{polls=0;void lookup();};
$('generate').onclick=async()=>{if(busy||current?.generating||current?.summary)return;busy=true;controls();status('正在擷取正文並產生精讀摘要…');try{show(await api('manual',$('content').value.trim()));if(current?.summary){$('content').value='';$('paste').open=false;}}catch(e){status(e.message,true);}finally{busy=false;controls();if(current?.generating){clearTimeout(timer);polls=0;timer=setTimeout(lookup,4000);}}};
$('delete').onclick=async()=>{if(busy||current?.generating||!current?.summary||!confirm('刪除這筆精讀摘要？普通摘要、分類與書籤將保留。'))return;busy=true;clearTimeout(timer);controls();status('正在刪除精讀摘要…');try{show(await api('delete'));status('已刪除精讀摘要；需要時可重新產生。');}catch(e){status(e.message,true);}finally{busy=false;controls();}};
if(valid)void lookup();else{status('請由完整或快速書籤管理選擇要處理的書籤。',true);$('refresh').disabled=true;}
</script></body></html>`;
export async function readingAdminPage(req,env,{authenticate,cached=false}={}){
 if(cached||!authenticate||!await authenticate(req,env))return new Response('未經管理員驗證',{status:401,headers});
 if(!['GET','HEAD'].includes(req.method))return new Response(null,{status:405,headers:{...headers,Allow:'GET, HEAD'}});
 if(new URL(req.url).pathname!==readingAdminPath)return new Response(null,{status:308,headers:{...headers,Location:readingAdminPath+new URL(req.url).search}});
 return new Response(req.method==='HEAD'?null:html,{headers:{...headers,'Content-Type':'text/html; charset=utf-8'}});
}
