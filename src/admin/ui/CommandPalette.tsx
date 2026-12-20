import React, { useEffect, useId, useMemo, useRef, useState } from "react";
import { Compass, Search, X } from "lucide-react";

export interface CommandItem {
  id: string;
  title: string;
  subtitle?: string;
  icon?: React.ReactNode;
  shortcut?: string;
  action: () => void;
}

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  items: CommandItem[];
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({ open, onClose, items }) => {
  const [query,setQuery] = useState("");
  const [index,setIndex] = useState(0);
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const labelId = useId();
  const listId = useId();
  const results = useMemo(()=>{
    const q=query.trim().toLowerCase(), words=q.split(/\s+/).filter(Boolean);
    if(!q) return items.filter(item=>item.id.startsWith("route:")).slice(0,12);
    return items.filter(({title,subtitle})=>words.every(w=>`${title} ${subtitle || ""}`.toLowerCase().includes(w)))
      .map(item=>({item,score:item.title.toLowerCase()===q?0:item.title.toLowerCase().startsWith(q)?1:item.title.toLowerCase().includes(q)?2:3}))
      .sort((a,b)=>a.score-b.score).slice(0,25).map(({item})=>item);
  },[query,items]);
  useEffect(()=>{
    if(open && dialog.current && !dialog.current.open){setQuery("");setIndex(0);dialog.current.showModal();input.current?.focus();}
    else if(!open && dialog.current?.open){dialog.current.close();}
  },[open]);
  useEffect(()=>{
    if(open) dialog.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({block:"nearest"});
  },[index,open]);
  const pick = (item?: CommandItem) => {
    if (!item) return;
    dialog.current?.close();
    closeRef.current();
    item.action();
  };
  return <dialog ref={dialog} className="a-admin-palette" aria-labelledby={labelId} onClose={()=>closeRef.current()} onClick={e=>{if(e.target===e.currentTarget)closeRef.current();}}>
    <section className="a-admin-palette-body">
      <header><h2 id={labelId}>Search Admin</h2><button type="button" className="a-admin-icon" onClick={()=>closeRef.current()} aria-label="Close search"><X size={17}/></button></header>
      <div className="a-admin-palette-input">
        <Search size={17} aria-hidden="true"/>
        <input ref={input} autoComplete="off" aria-label="Search films, page fields and sections" role="combobox" aria-autocomplete="list" aria-controls={listId}
          aria-expanded={open} aria-activedescendant={results[index] ? listId+"-"+index : undefined} placeholder="Search films, page fields and sections…"
          value={query} onChange={e=>{setQuery(e.target.value);setIndex(0);}} onKeyDown={e=>{
            if(e.key==="ArrowDown" || e.key==="ArrowUp"){e.preventDefault();if(results.length)setIndex(i=>(i+(e.key==="ArrowDown"?1:-1)+results.length)%results.length);}
            if(e.key==="Enter"){e.preventDefault();pick(results[index]);}
          }}/>
      </div>
      <div className="a-admin-palette-results" id={listId} role="listbox" aria-label="Search matches">
        {results.map((item,i)=><div id={listId+"-"+i} key={item.id} aria-selected={index===i} role="option" onMouseDown={e=>e.preventDefault()} onClick={()=>pick(item)} onPointerMove={()=>setIndex(i)}>
          {item.icon || <Compass size={16}/>}<span><strong>{item.title}</strong>{item.subtitle && <small>{item.subtitle}</small>}</span>
        </div>)}
      </div>
      {!results.length && <p role="status" className="a-admin-palette-empty">No matching films, page fields or sections.</p>}
      <footer>↑ ↓ Navigate · Enter to open · Esc to close</footer>
    </section>
  </dialog>;
};
