import React, { useContext, useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Plus } from "lucide-react";
import { SearchTarget, readFaq } from "../editorContext";
import { askConfirm } from "../../components/ConfirmDialog";
import { TextInput, TextArea } from "../ui/TextInput";
import { Field } from "../ui/Field";

export function FaqEditor({value, set}:{value:string; set:(next:string)=>void}) {
  const rows = readFaq(value);
  const target = useContext(SearchTarget);
  const [index, select] = useState(0);
  const drag = useRef<number|null>(null);
  const current = Math.min(index, rows.length-1);
  const row = rows[current];
  const save = (next:typeof rows) => set(JSON.stringify(next));
  function reorder(from:number, to:number) {
    if (from===to || !rows[from] || !rows[to]) return;
    const next = [...rows];
    next.splice(to,0,...next.splice(from,1));
    select(to); save(next);
  }
  useEffect(()=>{
    if(target?.type==="faq"){
      select(Number(target.id));
      document.getElementById("question")?.focus();
    }
  },[target]);
  const update = (patch:Partial<typeof row>) => save(rows.map((item,i)=>current===i?{...item,...patch}:item));
  const schema = rows.filter(r=>r.q.trim() && r.a.trim()).map(r=>({"@type":"Question",name:r.q,acceptedAnswer:{"@type":"Answer",text:r.a}}));
  return <div className="a-faq">
    <nav aria-label="Questions">
      {rows.map((item,i)=><button type="button" key={i} draggable aria-current={current===i}
        onDragStart={()=>{drag.current=i;}} onDragEnd={()=>{drag.current=null;}}
        onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();if(drag.current!==null) reorder(drag.current,i);}}
        onClick={()=>select(i)}>{i+1}. {item.q || "New question"}</button>)}
      <button type="button" onClick={()=>{select(rows.length);save([...rows,{q:"",a:""}]);}}><Plus size={14}/> Add question</button>
    </nav>
    {row && <section>
      <div className="a-publish-actions">
        <button type="button" className="a-admin-icon" disabled={current===0} aria-label="Move question up" onClick={()=>reorder(current,current-1)}><ArrowUp size={16}/></button>
        <button type="button" className="a-admin-icon" disabled={current===rows.length-1} aria-label="Move question down" onClick={()=>reorder(current,current+1)}><ArrowDown size={16}/></button>
        <details className="admin-editor-overflow"><summary aria-label="Question actions">•••</summary><div>
          <button type="button" onClick={e=>{e.currentTarget.closest("details")!.open=false; save([...rows.slice(0,current+1),{...row},...rows.slice(current+1)]);select(current+1);}}>Duplicate</button>
          <button type="button" className="admin-editor-danger" onClick={async e=>{e.currentTarget.closest("details")!.open=false; if(await askConfirm("Remove this question from the draft? You can undo this change."))save(rows.filter((_,i)=>i!==current));}}>Remove</button>
        </div></details>
      </div>
      <Field htmlFor="question" label="Question"><TextInput id="question" value={row.q} onChange={e=>update({q:e.target.value})}/></Field>
      <Field htmlFor="answer" label="Answer" ai={{field:"FAQ answer",value:row.a,context:row.q,mode:"faq",onApply:a=>update({a})}}>
        <TextArea id="answer" rows={4} value={row.a} onChange={e=>update({a:e.target.value})}/>
      </Field>
      <details><summary>Schema preview · {schema.length} complete</summary><pre>{JSON.stringify({"@context":"https://schema.org","@type":"FAQPage",mainEntity:schema},null,2)}</pre></details>
    </section>}
  </div>;
}
