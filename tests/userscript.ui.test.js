import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('../tampermonkey/BlogBookmarks.user.js', import.meta.url), 'utf8');
const bookmarkModule = source.split('// BEGIN BETACAT_READING')[0].trimEnd();
const instrumented = bookmarkModule.replace(/\n\}\)\(\);\s*$/, `
    globalThis.__test = { controls, saved, checked, errors, positionControl,
        toggleArticle, showError, clearError, retryAll, render, scoreAppearance, previewScores };
})();`);

function element(tag = 'div') {
  const el = {
    tag, children: [], parentNode: null, attrs: {}, styles: {},
    isConnected: true, offsetWidth: 300, offsetHeight: 60,
    style: {
      setProperty(key, value) { el.styles[key] = value; },
      removeProperty(key) { delete el.styles[key]; }
    },
    setAttribute(key, value) { el.attrs[key] = value; },
    removeAttribute(key) { delete el.attrs[key]; },
    listeners: {},
    addEventListener(type, handler) { el.listeners[type] = handler; },
    getBoundingClientRect() { return el.rect || { left: 0, right: 0, top: 0, bottom: 0 }; },
    appendChild(child) {
      if (child.parentNode) child.parentNode.children = child.parentNode.children.filter(x => x !== child);
      child.parentNode = el;
      el.children.push(child);
    },
    append(...children) { children.forEach(child => el.appendChild(child)); },
    remove() {
      if (el.parentNode) el.parentNode.children = el.parentNode.children.filter(x => x !== el);
      el.parentNode = null;
    },
    scrollIntoView() { el.scrolledIntoView = true; }
  };
  return el;
}

function harness({ deferFrames = false } = {}) {
  const frames = [];
  const flushFrame = () => frames.splice(0).forEach(callback => callback());
  const document = {
    readyState: 'loading',
    documentElement: { clientWidth: 390, clientHeight: 760 },
    body: element('body'),
    querySelectorAll: () => [],
    listeners: {},
    addEventListener(type, handler) { document.listeners[type] = handler; },
    createElement: element
  };
  const replies = [];
  const requests = [];
  const writes = [];
  const sandbox = {
    document,
    window: { innerHeight: 760, innerWidth: 390 },
    location: { href: 'https://hackernews.betacat.io/' },
    URL,
    fetch: async () => ({ ok: true, text: async () => '<html></html>' }),
    DOMParser: class { parseFromString() { return { querySelectorAll: () => [] }; } },
    GM_getValue: () => 'mock-bookmark-token',
    GM_setValue(key,value) { writes.push({key,value}); },
    sessionStorage: {getItem:()=>null,setItem(){}},
    GM_registerMenuCommand() {},
    GM_xmlhttpRequest(request) {
      const response = replies.shift();
      assert.ok(response, 'Unexpected GM_xmlhttpRequest: ' + request.url);
      requests.push(request.url);
      queueMicrotask(() => request.onload({
        status: response.status,
        responseText: JSON.stringify(response.body),
        finalUrl: request.url
      }));
      return { abort() {} };
    },
    MutationObserver: class { observe() {} },
    setTimeout: (fn, delay) => {if(delay>=1000&&delay<5000)queueMicrotask(fn);return 1;},
    clearTimeout() {},
    requestAnimationFrame(callback) { if (deferFrames) frames.push(callback); else callback(); },
    console: { debug() {}, warn() {} }
  };
  assert.notEqual(instrumented, source);
  runInNewContext(instrumented + "\n})();", sandbox, { filename: 'BlogBookmarks.user.js' });
  const api = sandbox.__test;
  assert.ok(api);
  let nextId = 0;
  function addArticle(url, { y = 150, image = true } = {}) {
    const article = element('article');
    article.clientWidth = 400;
    article.rect = { left: 100, right: 500, top: 300, bottom: 650, width: 400, height: 350 };
    const title = element('title');
    title.rect = { left: 100, right: 460, top: 300, bottom: 340, width: 360, height: 40 };
    const summary = element('summary');
    summary.rect = { left: 100, right: 500, top: 420, bottom: 745, width: 400, height: 325 };
    const summaryText = element('summary-text');
    summaryText.rect = { left: 100, right: 500, top: 640, bottom: 740, width: 400, height: 100 };
    const meta = element('post-meta');
    meta.rect = { left: 100, right: 500, top: 350, bottom: 405, width: 400, height: 55 };
    summary.querySelector = selector => selector === '.summary-text' ? summaryText :
      selector === 'a.feature-image img' ? img : null;
    article.collapsed = false;
    article.classList = { contains: name => name === 'auto-open-new-articles-collapsed' && article.collapsed };
    const img = image ? element('img') : null;
    if (img) {
      img.rect = { left: 120, right: 480, top: 435, bottom: 630, width: 360, height: 195 };
      img.complete = true;
      img.naturalWidth = 220;
    }
    article.querySelector = selector => selector === '.post-summary' ? summary :
      selector === '.post-meta' ? meta :
      selector.includes('feature-image') ? img :
      selector === '.post-title' ? title :
      selector === '.summary-text' ? { textContent: 'Original summary' } : null;
    const link = {
      href: url, textContent: 'Example ' + ++nextId, isConnected: true,
      getAttribute: () => null,
      closest: () => article
    };
    const button = element('button');
    button.offsetWidth = 38;
    button.offsetHeight = 52;
    button.rect = { left: 200, right: 238, top: y, bottom: y + 52, width: 38, height: 52 };
    const rail = element('div');
    article.appendChild(rail); rail.appendChild(button);
    const control = { link, article, title, summary, rail, button, url };
    api.controls.set(link, control);
    return { article, title, meta, summary, summaryText, img, link, rail, button, control };
  }
  return { api, document, window: sandbox.window, replies, requests, writes, addArticle, flushFrame };
}

test('expanded star stays in one article-owned sticky rail through both scroll directions', () => {
  const { api, addArticle } = harness();
  const row = addArticle('https://example.org/long-article');
  for (const top of [600, 300, 100, -350, 100, 300, 600]) {
    row.article.rect.top = top; row.article.rect.bottom = top + 650;
    row.title.rect.top = top; row.title.rect.bottom = top + 40;
    api.positionControl(row.control);
    assert.equal(row.button.parentNode, row.rail);
    assert.equal(row.rail.parentNode, row.article);
    assert.equal(row.rail.attrs['data-bookmarks-docked'], 'false');
    assert.equal(row.rail.styles.top, '0px');
    assert.equal(row.rail.styles.left, '260px');
    assert.equal(row.button.styles.top, undefined);
  }
});

test('adjacent articles own separate rails even at the same viewport anchor', () => {
  const { api, addArticle } = harness();
  const current = addArticle('https://example.org/first');
  const following = addArticle('https://example.org/next', { image: false });
  current.article.rect.top = -300; current.article.rect.bottom = 430;
  current.title.rect.top = -300;
  following.article.rect.top = 430; following.article.rect.bottom = 1200;
  following.title.rect.top = 430;
  api.positionControl(current.control);api.positionControl(following.control);
  assert.equal(current.rail.parentNode, current.article);
  assert.equal(following.rail.parentNode, following.article);
});

test('collapsed or visually hidden summaries dock the star to the title without moving its DOM', () => {
  const { api, addArticle } = harness();
  const row = addArticle('https://example.org/toggle');
  api.positionControl(row.control);
  assert.equal(row.rail.attrs['data-bookmarks-docked'], 'false');
  row.article.collapsed = true;
  row.article.rect.bottom = row.article.rect.top + 40;
  api.positionControl(row.control);
  assert.equal(row.rail.attrs['data-bookmarks-docked'], 'true');
  assert.equal(row.button.attrs['data-bookmarks-compact'], 'true');
  assert.equal(row.rail.styles.left, '260px');
  assert.equal(row.rail.styles.top, '0px');
  assert.equal(row.button.parentNode, row.rail);
  row.article.collapsed = false;
  row.article.rect.bottom = 650;
  api.positionControl(row.control);
  assert.equal(row.rail.attrs['data-bookmarks-docked'], 'false');
  assert.equal(row.button.attrs['data-bookmarks-compact'], 'false');
  row.summary.rect.width = 0;
  api.positionControl(row.control);
  assert.equal(row.rail.attrs['data-bookmarks-docked'], 'true');
  row.article.rect.bottom = row.article.rect.top;
  api.positionControl(row.control);
  assert.equal(row.rail.hidden, true);
});

test('viewport width recomputes the rail edge without moving the star', () => {
  const { api, document, addArticle } = harness();
  const row = addArticle('https://example.org/narrow');
  api.positionControl(row.control);
  assert.equal(row.rail.styles.left, '260px');
  document.documentElement.clientWidth = 420;
  api.positionControl(row.control);
  assert.equal(row.rail.styles.left, '290px');
  assert.equal(row.button.parentNode, row.rail);
});

test('failed operations share one fixed bulk retry button without scrolling', async () => {
  const {api,document,replies,addArticle}=harness();
  const a=addArticle('https://example.org/a'),b=addArticle('https://example.org/b');
  replies.push({status:400,body:{error:'failed'}},{status:400,body:{error:'failed'}});
  await Promise.all([api.toggleArticle(a.link),api.toggleArticle(b.link)]);
  assert.equal(api.errors.size,2);
  assert.equal(document.body.children.length,1);
  const retry=document.body.children[0];
  assert.equal(retry.id,'tm-bookmarks-retry-all');
  assert.equal(retry.textContent,'↻ 重試 2 筆');
  replies.push({status:201,body:{item:{id:'a',status:0}}},{status:201,body:{item:{id:'b',status:0}}},{status:200,body:{}},{status:200,body:{}});
  await api.retryAll();
  assert.equal(api.errors.size,0);
  assert.equal(retry.hidden,true);
  assert.equal(api.saved.size,2);
  assert.ok(!a.article.scrolledIntoView&&!b.article.scrolledIntoView);
});

test('opening a title adds a private unread bookmark and never toggles it off', async () => {
  const { api, document, replies, requests, addArticle } = harness();
  const row = addArticle('https://example.org/click-title');
  const click = () => document.listeners.click({ target: { closest: () => row.link }, button: 0 });
  replies.push(
    { status: 201, body: { item: { id: 'opened-bookmark', status: 0, tags: [] } } },
    { status: 200, body: {} }
  );
  click();
  click();
  await new Promise(resolve => setImmediate(resolve));
  click();
  assert.equal(api.saved.get(row.link.href)?.status, 0);
  assert.equal(row.button.textContent, '★');
  assert.equal(requests.length, 2);
  assert.ok(requests[0].endsWith('/bookmarks/api/ingest'));
  assert.ok(requests[1].endsWith('/bookmarks/api/ingest/preview'));
});

test('first removal failure restores server-known filled star and later success clears error', async () => {
  const { api, replies, addArticle } = harness();
  const row = addArticle('https://example.org/remove');
  api.saved.set(row.link.href,{id:'already-saved',status:1,tags:[]});api.checked.add(row.link.href);
  replies.push({status:400,body:{error:'Removal rejected'}});
  await api.toggleArticle(row.link);
  assert.equal(api.saved.get(row.link.href)?.id, 'already-saved');
  assert.equal(row.button.textContent, '★');
  assert.equal(row.button.attrs['data-bookmarks-error'], 'true');
  assert.ok(api.errors.has(row.link.href));
  replies.push({ status: 200, body: { ok: true } });
  await api.toggleArticle(row.link);
  assert.equal(api.saved.has(row.link.href), false);
  assert.equal(api.errors.has(row.link.href), false);
  assert.equal(row.button.textContent, '☆');
  assert.equal(row.button.attrs['data-bookmarks-error'], undefined);
});

test('failed addition keeps empty red star until retry successfully saves', async () => {
  const { api, replies, addArticle } = harness();
  const row = addArticle('https://example.org/add');
  api.checked.add(row.link.href);
  replies.push({ status: 400, body: { error: 'Insert rejected' } });
  await api.toggleArticle(row.link);
  assert.equal(api.saved.has(row.link.href), false);
  assert.equal(row.button.textContent, '☆');
  assert.equal(row.button.attrs['data-bookmarks-error'], 'true');
  replies.push({ status: 200, body: { item: { id: 'new-entry', status: 0, tags: [] } } });
  await api.toggleArticle(row.link);
  assert.equal(api.saved.get(row.link.href)?.id, 'new-entry');
  assert.equal(api.errors.has(row.link.href), false);
  assert.equal(row.button.textContent, '★');
  assert.equal(row.button.attrs['data-bookmarks-error'], undefined);
});


test('translated glyph never duplicates stars after 100 renders and updates',()=>{
  const {api,document,addArticle}=harness();
  const row=addArticle('https://example.org/translation');
  const glyph=document.createElement('span');
  glyph.className='tm-bookmarks-glyph notranslate';
  glyph.textContent='☆';
  const scoreBadge=document.createElement('span');
  scoreBadge.className='tm-bookmarks-predict notranslate';
  scoreBadge.textContent='75';
  row.button.append(scoreBadge,glyph);
  row.control.glyph=glyph;
  row.control.scoreBadge=scoreBadge;
  // Edge translation can wrap the first text node with another HTML element.
  // Rendering must never mistake this for a missing star and insert a new node.
  row.button.firstChild={nodeType:1,tagName:'FONT'};
  for(let i=0;i<100;i++){
    if(i%2===0)api.saved.set(row.link.href,{id:'saved',status:0});
    else api.saved.delete(row.link.href);
    api.render();
    assert.equal(row.button.children.length,2);
    assert.ok(['☆','★'].includes(glyph.textContent));
    assert.equal(row.button.children[0],scoreBadge);
    assert.equal(row.button.children[1],glyph);
  }
});


test('score brightness grows linearly with percentage; score and glyph stay one click target',()=>{
  const {api,document,addArticle}=harness();
  const row=addArticle('https://example.org/score');
  const glyph=document.createElement('span');
  glyph.textContent='☆';
  const scoreBadge=document.createElement('span');
  scoreBadge.textContent='…';
  row.button.append(scoreBadge,glyph);
  row.control.glyph=glyph;
  row.control.scoreBadge=scoreBadge;
  const bg=value=>api.scoreAppearance(value).background;
  const channels=value=>{
    const match=bg(value).match(/^rgba\((\d+), (\d+), (\d+), 0\.82\)$/);
    assert.ok(match,'opaque or invalid score color: '+bg(value));
    return match.slice(1).map(Number);
  };
  assert.deepEqual(channels(0),[70,52,2]);
  assert.deepEqual(channels(50),[163,136,4]);
  assert.deepEqual(channels(100),[255,220,6]);
  assert.match(bg(null),/rgba\(63, 63, 48, 0\.82\)/);
  // The same score must be more vivid at every level, including on dark pages.
  // Composite the semitransparent color against both black and white backgrounds.
  const brightness=(value,underlay)=>{
    const rgb=channels(value).map(v=>v*.82+underlay*.18);
    return rgb[0]*.2126+rgb[1]*.7152+rgb[2]*.0722;
  };
  for(const underlay of [0,255]){
    assert.ok(brightness(0,underlay)<brightness(50,underlay));
    assert.ok(brightness(50,underlay)<brightness(80,underlay));
    assert.ok(brightness(80,underlay)<brightness(100,underlay));
  }
  assert.equal(api.scoreAppearance(0).foreground,'#ffffff');
  assert.equal(api.scoreAppearance(80).foreground,'#15190e');
  for(const value of [0,9,50,99,100]){
    const key=row.link.href;
    api.previewScores.set(key,{publish:value,recommend:95,interest:100});
    api.render();
    assert.equal(scoreBadge.textContent,String(value));
    assert.equal(row.button.styles['--tm-bookmarks-score-bg'],bg(value));
    assert.equal(row.button.children.length,2);
    assert.equal(row.button.children[0],scoreBadge);
    assert.equal(row.button.children[1],glyph);
  }
  // A recommendation score must not add a second star beside the number.
  assert.equal(scoreBadge.textContent,'100');
  assert.equal(glyph.textContent,'☆');
});


test('saved and unsaved stars differ while score tint remains independent',()=>{
  const {api,document,addArticle}=harness();
  const row=addArticle('https://example.org/saved-color');
  const badge=document.createElement('span'),glyph=document.createElement('span');
  badge.textContent='…';glyph.textContent='☆';
  row.button.append(badge,glyph);
  row.control.scoreBadge=badge;
  row.control.glyph=glyph;
  api.previewScores.set(row.link.href,{publish:80,recommend:15,interest:90});
  api.render();
  const color=row.button.styles['--tm-bookmarks-score-bg'];
  assert.equal(row.button.attrs['aria-pressed'],'false');
  assert.equal(glyph.textContent,'☆');
  api.saved.set(row.link.href,{id:'saved',status:0});
  api.render();
  assert.equal(row.button.attrs['aria-pressed'],'true');
  assert.equal(glyph.textContent,'★');
  assert.equal(row.button.styles['--tm-bookmarks-score-bg'],color,
    'Saved state must not alter the yellow score or its brightness');
  api.saved.delete(row.link.href);
  api.render();
  assert.equal(row.button.attrs['aria-pressed'],'false');
  assert.equal(glyph.textContent,'☆');
  assert.equal(row.button.children.length,2,
    'Translation and rerenders must not create extra glyphs');
});

test('compact bookmark hides prediction while preserving full-size star glyph', () => {
  assert.match(source, /data-bookmarks-compact="true"\],[\s\S]*?height: 36px !important;/);
  assert.match(source, /data-bookmarks-compact="true"\] > \.tm-bookmarks-predict,[\s\S]*?display: none !important;/);
  assert.match(source, /\.tm-bookmarks-glyph\s*\{[^{}]*height: 34px !important;/);
});

 test('star shows pending outline before transport, updates only its own URL, and fills only on success', async () => {
  const { api, replies, requests, writes, addArticle, flushFrame } = harness({ deferFrames: true });
  const row = addArticle('https://example.org/pending-star');
  const other = addArticle('https://example.org/other-star');
  api.checked.add(row.link.href);
  api.render();
  other.button.textContent = 'untouched';
  replies.push({ status: 201, body: { item: { id: 'confirmed', status: 0, tags: [] } } },
    { status: 200, body: {} });
  const action = api.toggleArticle(row.link);
  assert.equal(row.button.attrs['aria-busy'], 'true');
  assert.equal(row.button.attrs['aria-pressed'], 'false');
  assert.equal(row.button.textContent, '☆');
  assert.equal(api.saved.has(row.link.href), false);
  assert.equal(other.button.textContent, 'untouched');
  assert.equal(requests.length, 0);
  assert.equal(writes.length, 0, 'No synchronous GM storage on the click');
  assert.equal(row.button.attrs['aria-disabled'], 'true');
  assert.notEqual(row.button.disabled, true, 'Touch scrolling remains enabled');
  await api.toggleArticle(row.link);
  flushFrame();
  assert.equal(requests.length, 0);
  flushFrame();
  await action;
  assert.equal(row.button.textContent, '★');
  assert.equal(row.button.attrs['aria-busy'], 'false');
  assert.equal(other.button.textContent, 'untouched');
  assert.equal(requests.length, 2);
  replies.push({ status: 200, body: { deleted: true } }, { status: 200, body: {} });
  const removal = api.toggleArticle(row.link);
  assert.equal(row.button.textContent, '★');
  assert.equal(row.button.attrs['aria-busy'], 'true');
  flushFrame(); flushFrame();
  await removal;
  assert.equal(row.button.textContent, '☆');
  assert.equal(row.button.attrs['aria-busy'], 'false');
});

test('timeout retries the identical add and does not remove an already committed bookmark',async()=>{
 const {api,replies,requests,addArticle}=harness();const row=addArticle('https://example.org/retry');
 replies.push({status:503,body:{error:'timeout'}},{status:200,body:{alreadyExists:true,item:{id:'existing',status:0}}},{status:200,body:{}});
 await api.toggleArticle(row.link);assert.equal(api.saved.get(row.link.href).id,'existing');assert.equal(api.errors.size,0);assert.equal(requests.filter(url=>url.endsWith('/ingest')).length,2);assert.ok(!requests.some(url=>url.endsWith('/remove')));
});
