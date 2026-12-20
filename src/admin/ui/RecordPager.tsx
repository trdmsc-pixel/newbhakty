import React from "react";

export const pageLength = 40;

export function RecordPager({total,offset,select}:{
  total:number; offset:number; select:(index:number)=>void;
}) {
  if(total<=pageLength) return null;
  return <div className="a-work-pager">
    <button type="button" disabled={!offset} onClick={()=>select(offset-pageLength)}>Previous</button>
    <span aria-live="polite">{offset+1}–{Math.min(total,offset+pageLength)} of {total}</span>
    <button type="button" disabled={offset+pageLength>=total} onClick={()=>select(offset+pageLength)}>Next</button>
  </div>;
}
