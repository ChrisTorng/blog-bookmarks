// This static directory is reachable only through the existing owner-only bookmark Access app.
export const hubPath = '/bookmarks/admin/hub/';
export const isBookmarkAdminHub = pathname => pathname === hubPath || pathname === hubPath.slice(0,-1);
const headers={
  'Cache-Control':'private, no-store',
  'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
  'Referrer-Policy':'no-referrer',
  'X-Content-Type-Options':'nosniff',
  'X-Robots-Tag':'noindex, nofollow, noarchive',
};
const groups=[
  {title:'文章與隨筆', links:[
    ['/notes/editor/','隨筆編輯','新增、編輯或發佈隨筆'],
    ['/notes/editor/newsletter/','文章郵件管理','預覽、寄送與查詢 Kit 紀錄'],
  ]},
  {title:'書籤', links:[
    ['/bookmarks/admin/','書籤管理','搜尋、編輯、公開或推薦'],
    ['/bookmarks/admin/quick/','書籤快速處理','處理待公開的書籤'],
    ['/bookmarks/admin/triage/','書籤閱讀預篩','先整理待處理項目'],
    ['/bookmarks/admin/repair/','書籤摘要修復','檢查原文和重新整理摘要'],
  ]},
  {title:'使用其他登入的服務', links:[
    ['/drafts/','文章草稿預覽','使用 Vercel 登入'],
    ['https://app.kit.com/campaigns','Kit 廣播','使用 Kit 登入，查詢完整歷史紀錄'],
  ]},
];
const top=`<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow,noarchive"><title>後台總覽｜ChrisTorng 學習天地</title>
<style>
:root{color-scheme:light dark}
body{margin:0;font:1rem/1.55 system-ui,sans-serif;background:Canvas;color:CanvasText}
main{max-inline-size:62rem;margin-inline:auto;padding:clamp(1rem,4vw,3rem);box-sizing:border-box}
h1{font-size:clamp(1.65rem,4vw,2.4rem);margin:0 0 .4rem}h2{font-size:1.15rem;margin:1.6rem 0 .55rem}
p{margin:.25rem 0 1rem}
ul{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(15rem,100%),1fr));gap:.65rem;padding:0;margin:0;list-style:none}
a{display:block;min-block-size:44px;box-sizing:border-box;border:1px solid GrayText;border-radius:.55rem;padding:.6rem .75rem;color:LinkText}
a:focus-visible{outline:2px solid Highlight;outline-offset:3px}a:hover{border-color:LinkText}
small{display:block;color:CanvasText;margin-top:.2rem}
</style></head><body><main><h1>Blog 後台總覽</h1><p>文章、隨筆、書籤的管理入口。各工具仍使用原來的登入保護。</p>`;
function html(){
  return top+groups.map(g=>'<section><h2>'+g.title+'</h2><ul>'+g.links.map(([href,title,description])=>
    '<li><a href="'+href+'" '+' rel="noreferrer">'+title+'<small>'+description+'</small></a></li>').join('')+
    '</ul></section>').join('')+'</main></body></html>';
}
export async function bookmarkAdminHub(request,env,{authenticate,cached=false}={}){
  if(cached||typeof authenticate!=='function'||!await authenticate(request,env))
    return new Response('未經管理員驗證',{status:401,headers:{...headers,'Content-Type':'text/plain; charset=utf-8'}});
  if(request.method!=='GET'&&request.method!=='HEAD')
    return new Response(null,{status:405,headers:{...headers,'Allow':'GET, HEAD'}});
  if(new URL(request.url).pathname!==hubPath)
    return new Response(null,{status:308,headers:{...headers,Location:hubPath}});
  return new Response(request.method==='HEAD'?null:html(),{headers:{...headers,'Content-Type':'text/html; charset=utf-8'}});
}
