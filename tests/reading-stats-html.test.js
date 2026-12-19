import test from 'node:test';
import assert from 'node:assert/strict';
import {readingStatsHtml} from '../src/public-content.js';
test('inline bar reserves grey for original and paints the surviving summary in green at right',()=>{
 const html=readingStatsHtml({original:{chars:9230},summary_metrics:{chars:724},reduction_percent:92});
 assert.match(html,/width="92%" bgcolor="#64748b".*width="8%" bgcolor="#22a06b"/);
 assert.match(html,/原文 9230 字.*剩餘 8%.*摘要 724 字/);
 assert.doesNotMatch(html,/分鐘|英文單字|中文字/);
});
test('zero, full, negative and unknown reductions remain accurate',()=>{
 for(const r of [0,-20]){
  const html=readingStatsHtml({original:{chars:100},summary_metrics:{chars:r===0?100:120},reduction_percent:r});
  assert.match(html,/width="100%" bgcolor="#22a06b"/);
  assert.match(html,new RegExp('剩餘 '+(100-r)+'%'));
 }
 assert.doesNotMatch(readingStatsHtml({original:{chars:0},reduction_percent:null}),/#22a06b|#64748b/);
 assert.match(readingStatsHtml({original:{chars:100},summary_metrics:{chars:0},reduction_percent:100}),/width="100%" bgcolor="#64748b"/);
});
