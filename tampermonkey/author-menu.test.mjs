import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import assert from 'node:assert/strict';
import test from 'node:test';

const source=readFileSync(new URL('./BlogBookmarks.user.js',import.meta.url),'utf8');
const moduleSource=source.split('// BEGIN BETACAT_READING')[0]+'\n})();';
const entries=[
  ['Blog 後台總覽','/bookmarks/admin/hub/'],['開啟書籤管理','/bookmarks/admin/'],
  ['快速處理','/bookmarks/admin/quick/'],['摘要修復','/bookmarks/admin/repair/'],
  ['分流','/bookmarks/admin/triage/'],['隨筆編輯','/notes/editor/'],
  ['文章郵件管理','/notes/editor/newsletter/'],['草稿預覽','/drafts/']
];

function install(href,{frame=false}={}){
  const commands=new Map(), opened=[], fetches=[];
  const window={open:(...values)=>opened.push(values)};
  window.top=frame ? {} : window;
  const document={readyState:'loading',querySelectorAll:()=>[],addEventListener() {}};
  runInNewContext(moduleSource,{
    document,window,location:{href},URL,
    GM_getValue:()=>'',GM_setValue(){},
    GM_registerMenuCommand(label,command){
      assert.ok(!commands.has(label),'Each menu command registers only once');
      commands.set(label,command);
    },
    GM_xmlhttpRequest(){assert.fail('An admin shortcut must not probe authentication')},
    MutationObserver:class {observe() {}},
    fetch:async (url)=>{fetches.push(url);return {ok:false};},
    console:{debug(){},warn(){}}
  });
  return {commands,opened,fetches};
}

test('BetaCat menu opens only the known protected pages, without changing bookmark settings',()=>{
  const {commands,opened,fetches}=install('https://hackernews.betacat.io/');
  assert.deepEqual([...commands.keys()],['Blog Bookmarks 設定',...entries.map(([label])=>label)]);
  assert.deepEqual(opened,[],'Install does not navigate to an admin link');
  const before=[...fetches];
  for(const [label] of entries)commands.get(label)();
  assert.deepEqual(opened,entries.map(([,path])=>['https://christorng.idv.tw'+path,'_blank','noopener,noreferrer']));
  assert.deepEqual(fetches,before,'Opening a shortcut performs no separate authorization fetch');
  assert.equal(new Set(opened.map(([target])=>target)).size,8);
});

test('the BetaCat menu scope is top-level on the exact supported host only',()=>{
  assert.equal(install('https://hackernews.betacat.io/',{frame:true}).commands.size,0);
  for (const url of ['https://christorng.idv.tw/','https://hackernews.betacat.io.example.net/']) {
    assert.equal(install(url).commands.size,0);
  }
});
