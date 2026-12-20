// Exact filters use minute-level Taiwan time without disclosing per-item clocks.
const datePattern=/^(\d{4})([-/])(\d{1,2})\2(\d{1,2})(?:[T ](\d{1,2}):(\d{2}))?$/;
export function bookmarkBound(value) {
 const m=datePattern.exec(String(value??'').trim());
 if(!m)return null;
 const day=[m[1],m[3].padStart(2,'0'),m[4].padStart(2,'0')].join('-');
 const date=new Date(day+'T00:00:00Z');
 if(!Number.isFinite(date.valueOf())||date.toISOString().slice(0,10)!==day)return null;
 if(m[5]===undefined)return {day,time:'',value:day};
 if(+m[5]>23||+m[6]>59)return null;
 const time=m[5].padStart(2,'0')+':'+m[6];
 return {day,time,value:day+'T'+time};
}
export function bookmarkWindow(from,to) {
 const a=bookmarkBound(from), b=bookmarkBound(to);
 const utc=(part,upper=false)=>{
  if(!part)return '';
  const base=Date.parse(part.day+'T'+(part.time||'00:00')+':00+08:00');
  return new Date(base+(upper&&!part.time?86400000:0)).toISOString();
 };
 const start=utc(a),end=utc(b,true);
 const explicit=[from,to].some(x=>/[T:]/.test(String(x??'')));
 return {start,end,timed:Boolean(a?.time||b?.time),invalid:explicit&&(Boolean(from&&!a||to&&!b)||Boolean(start&&end&&start>=end))};
}
