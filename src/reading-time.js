// Estimated silent reading, not personal measured time or comprehension time.
// English: Brysbaert 2019 nonfiction meta-analysis; CJK is a provisional baseline.
export const READING_ESTIMATE_VERSION='reading-time-2026-11-30-v2';
export function estimateMinutes(cjk,english,chars=1){
 if(!chars)return 0;
 return Math.max(1,Math.round(Number(cjk||0)/400+Number(english||0)/238));
}
export function displayedMinutes(row){
 if(row?.minutes==null)return null;
 return row.cjk==null||row.english==null?row.minutes:estimateMinutes(row.cjk,row.english,row.chars??1);
}
// Automatic summarization eligibility stays independent of display calibration.
export function legacyMinutes(row){
 if(row?.minutes==null)return null;
 return row.cjk==null||row.english==null?row.minutes:Math.max(1,Math.round((row.cjk/280+row.english/180)*1.1));
}
