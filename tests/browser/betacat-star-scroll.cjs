// Browser regression (no production requests): node tests/browser/betacat-star-scroll.cjs
// Requires Playwright and a Chromium browser (CHROMIUM_PATH can override).
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const source = fs.readFileSync(process.env.USERSCRIPT_PATH || path.join(__dirname,'../../tampermonkey/BlogBookmarks.user.js'),'utf8');
// Preserve the shipped bookmark and reading modules, including collapsed styling.
// The fixture is sized to the two Android Edge reports (288px visual width,
// 248px Home Assistant article height, 316px previous article height).
const rows = Array.from({length:30}, (_,i) => {
    const title = i===5?'Home Assistant，超越燈光開關':'Example article '+i;
    const url = i===5?'https://dr-knz.net/ha/':'https://example.org/'+i;
    return '<article class="post-item" style="height:'+(i===5?248:i===4?316:650)+'px"><div class="post-title"><h3><a class="post-url" href="'+url+'">'+title+'</a></h3></div><div class="post-meta">61 votes</div><div class="post-summary"><div class="summary-text">Example summary.</div></div></article>';
}).join('');
const html = '<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>html,body{margin:0;}article.post-item{box-sizing:border-box;width:calc(100% - 40px);margin:20px 0 0 20px;position:relative}.post-title{height:55px}.post-title h3{margin:0;font-size:24px}.post-summary{height:110px}.post-item.auto-open-new-articles-collapsed{height:auto!important}</style></head><body>'+rows+'</body></html>';

(async()=>{
    const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||undefined,args:['--no-sandbox']});
    try{
        const page=await browser.newPage({viewport:{width:288,height:432},screen:{width:348,height:522},isMobile:true,hasTouch:true,deviceScaleFactor:3});
        page.setDefaultTimeout(6000);
        const errors=[];page.on('pageerror',e=>errors.push(e.stack||e.message));
        await page.route('**/*',route=>route.fulfill({status:200,contentType:'text/html',body:html}));
        const mocks=()=>{
            const values=new Map();
            window.writes=[];window.addCalls=0;window.confirmAdd=null;
            window.GM_getValue=(k,d)=>k==='blog-bookmarks-ingest-token'?'fake-token':values.get(k)??d;
            window.GM_setValue=(k,v)=>{window.writes.push({key:k,sync:true});values.set(k,v);};
            window.GM_deleteValue=k=>values.delete(k);
            window.GM={setValue:async(k,v)=>{window.writes.push({key:k,sync:false});await new Promise(r=>setTimeout(r,25));values.set(k,v);},deleteValue:async(k)=>values.delete(k)};
            window.GM_registerMenuCommand=()=>{};window.GM_addValueChangeListener=()=>{};window.GM_openInTab=()=>{};
            window.GM_xmlhttpRequest=(req)=>{
                const result=body=>req.onload({status:200,responseText:JSON.stringify(body),finalUrl:req.url});
                if(req.url.endsWith('/ingest')&&req.method==='POST'){window.addCalls++;window.confirmAdd=()=>result({item:{id:'confirmed',status:0,tags:[]}});}
                else setTimeout(()=>result(req.url.endsWith('/status')?[]:{predictions:[]}),0);
                return {abort(){}};
            };
        };
        await page.addInitScript({content:'('+mocks.toString()+')();\n'+source});
        await page.goto('https://hackernews.betacat.io/');
        const article=page.locator('article.post-item').nth(5);
        await page.waitForFunction(()=>document.querySelectorAll('.tm-blog-bookmarks-save').length===30);
        await page.waitForTimeout(250);
        await article.evaluate(a=>a.classList.remove('auto-open-new-articles-collapsed'));
        await page.waitForTimeout(100);
        const star=article.locator('.tm-blog-bookmarks-save');
        const loc=await article.evaluate(a=>a.getBoundingClientRect().top+scrollY);
        const scroll=async(top)=>{
            await page.evaluate(y=>scrollTo(0,y),top);
            await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
        };
        const coordinates=()=>star.evaluate(b=>{
            const a=b.closest('article'),br=b.getBoundingClientRect(),ar=a.getBoundingClientRect();
            return {x:br.x,y:br.y,bottom:br.bottom,right:br.right,at:ar.top,ab:ar.bottom,
                position:getComputedStyle(b).position,owner:a.querySelector('.post-url').href,
                hit:document.elementFromPoint(br.x+br.width/2,br.y+br.height/2)?.closest('button')===b};
        });
        await scroll(loc-213);
        await star.evaluate(b=>window.originalStar=b);
        // The positions include both reported article top coordinates and
        // exercise rapid upward/downward crossings of both CSS sticky stops.
        for(const y of [213,155,80,-20,-90,80,155,213]){
            await scroll(loc-y);
            const b=await coordinates();
            assert.equal(b.owner,'https://dr-knz.net/ha/');
            assert.equal(b.position,'sticky');
            assert(Math.abs(b.right-288)<2, JSON.stringify(b));
            assert(b.y>=b.at-1&&b.bottom<=b.ab+1,JSON.stringify(b));
            if(b.y>=0&&b.bottom<=432)assert(b.hit,'the visible star must be clickable');
            assert(await star.evaluate(b=>window.originalStar===b),'same DOM element across scroll');
        }
        // A real Chromium touch tap; hold the API response while scrolling.
        await scroll(loc-80);
        await star.tap();
        assert.equal(await star.getAttribute('aria-busy'),'true');
        assert.equal(await star.getAttribute('aria-pressed'),'false');
        await page.waitForFunction(()=>window.addCalls===1);
        for(const y of [155,213,80,-90,-180,213]){
            await scroll(loc-y);
            const b=await coordinates();
            assert(b.y>=b.at-1&&b.bottom<=b.ab+1,JSON.stringify(b));
            assert.equal(await star.getAttribute('aria-busy'),'true');
        }
        await page.evaluate(()=>window.confirmAdd());
        await page.waitForFunction(()=>window.originalStar.getAttribute('aria-pressed')==='true');
        assert.equal(await star.getAttribute('aria-busy'),'false');
        assert.equal(await page.evaluate(()=>window.addCalls),1);
        assert(!(await page.evaluate(()=>writes.some(w=>w.sync&&w.key.includes('betacat-intents')))),'queue writes use asynchronous GM API');
        await article.evaluate(a=>a.classList.add('auto-open-new-articles-collapsed'));
        await page.waitForTimeout(100);
        await scroll(loc-170);
        assert.equal(await star.getAttribute('data-bookmarks-compact'),'true');
        assert.equal(await star.evaluate(b=>getComputedStyle(b).position),'relative');
        assert.equal(await star.evaluate(b=>Math.round(b.getBoundingClientRect().height)),36);
        assert.equal(await star.evaluate(b=>b===window.originalStar),true);
        assert(!errors.length,errors.join('\n'));
        console.log('PASS: 30 articles; both report scroll positions; forward/reverse sticky geometry; pending selection and scroll; async persistence; collapse.');
    }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
