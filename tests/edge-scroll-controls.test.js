import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
const source = readFileSync(new URL('../tampermonkey/BlogBookmarks.user.js', import.meta.url),'utf8');
test('bookmarks edge-scroll direction and one shared controller per document', () => {
    const block=source.split('// BEGIN EDGE SCROLL CONTROLS')[1].split('// END EDGE SCROLL CONTROLS')[0];
    const attrs={}, styles={}, handlers={};
    const html={clientHeight:760, setAttribute(k,v){attrs[k]=v;},appendChild(el){styles[el.id]=el;}};
    const doc={documentElement:html,scrollingElement:{scrollTop:0},getElementById:id=>styles[id],
        createElement:()=>({}),querySelectorAll:()=>[],addEventListener(k,f){handlers[k]=f;}};
    const win={innerHeight:760,visualViewport:{scale:1},addEventListener(){}};
    win.top=win.self=win;
    runInNewContext(block,{document:doc,window:win});
    const scroll=y=>{doc.scrollingElement.scrollTop=y;handlers.scroll({target:doc});};
    scroll(20);assert.equal(attrs['data-tm-edge-scroll-hidden'],'true');
    scroll(3);assert.equal(attrs['data-tm-edge-scroll-hidden'],'false');
    runInNewContext(block,{document:doc,window:win});
    assert.equal(Object.keys(styles).length,1);
    const css=Object.values(styles)[0].textContent;
    assert.match(css, /#tm-reading-insights:not\(\[data-tm-panel-open="true"\]\):not\(\[data-tm-page-busy="true"\]\)/);
    assert.match(css, /#auto-open-new-articles-all-toggle/);
    assert.doesNotMatch(css, /tm-blog-bookmarks-save/, 'Article stars are excluded from the global scroll controller');
});
test('BetaCats reserves report slot and only collapsed bookmark host is transient', () => {
    assert.match(source,/Math\.ceil\(72 \/ Math\.min\(1, window\.visualViewport\?\.scale \|\| 1\)\)/);
    assert.match(source,/host\.setAttribute\('data-tm-panel-open',String\(expanded\)\)/);
});
