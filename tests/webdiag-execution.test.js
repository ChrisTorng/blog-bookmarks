import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

test('Blog Bookmarks registers its version but skips all feature code on diagnostic reload', () => {
    const script = readFileSync(new URL('../tampermonkey/BlogBookmarks.user.js',import.meta.url),'utf8');
    const url = 'https://hackernews.betacat.io/';
    const id = JSON.stringify(['https://christorng.idv.tw/','Blog Bookmarks',false]);
    const sessionStorage = {getItem: () => JSON.stringify({url,all:false,overrides:[[id,false]],known:[id]})};
    const document = new EventTarget();
    class CustomEvent extends Event { constructor(type,options) { super(type); this.detail=options.detail; } }
    const window = { location:{href:url}, sessionStorage, performance:{getEntriesByType:()=>[{type:'reload'}]} };
    window.top = window;
    const reports = [];
    document.addEventListener('tm-webdiag:versions:response:v1', event => reports.push(JSON.parse(event.detail)));
    const sentinel = script.replace('// END TM SCRIPT VERSION REGISTRY','// END TM SCRIPT VERSION REGISTRY\nthrow new Error("Feature body ran");');
    runInNewContext(sentinel,{document,window,location:window.location,sessionStorage,CustomEvent});
    document.dispatchEvent(new CustomEvent('tm-webdiag:versions:request:v1',{detail:'request-1234'}));
    assert.equal(reports.length,1);
    assert.equal(reports[0].name,'Blog Bookmarks');
    assert.equal(reports[0].version,script.match(/^\/\/ @version\s+(\S+)/m)[1]);
    assert.deepEqual(reports[0].control,{protocol:1,enabled:false,scope:'top'});
});
