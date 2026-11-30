import test from 'node:test';
import assert from 'node:assert/strict';
import {calibratePreview} from '../src/preview.js';
import {estimateMinutes,displayedMinutes,legacyMinutes} from '../src/reading-time.js';
import {countText} from '../src/triage.js';
import {textMetrics} from '../src/reading-format.js';

test('calibration keeps raw model scores and nested probabilities, shrinks rare recommendations',()=>{
 const raw={interest:90,publish:80,recommend:75};
 const r=calibratePreview(raw);
 assert.deepEqual(r.raw_probabilities,raw);
 assert.ok(r.recommend<=r.publish&&r.publish<=r.interest&&r.interest<90);
 assert.ok(r.recommend<=5);
 assert.ok(calibratePreview({interest:30,publish:25,recommend:20}).interest<r.interest);
 assert.equal(calibratePreview({interest:0,publish:0,recommend:0}).publish,0);
});
test('same reading time for original and summary, old rows recomputed without expanding automatic gate',()=>{
 const row={chars:1400,cjk:0,english:238,minutes:2};
 assert.equal(displayedMinutes(row),1);
 assert.equal(legacyMinutes(row),1);
 assert.equal(estimateMinutes(400,238),2);
 const mixed='中'.repeat(400)+' '+('word '.repeat(238));
 assert.equal(countText(mixed).minutes,2);
 assert.equal(textMetrics(mixed).minutes,2);
 assert.equal(displayedMinutes({minutes:8}),8);
 assert.equal(displayedMinutes({minutes:null}),null);
});
