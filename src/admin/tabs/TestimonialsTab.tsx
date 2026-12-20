import { RecordPager, pageLength } from "../ui/RecordPager";
import { SearchTarget } from "../editorContext";
import React, { useState } from "react";
import { PageHeader } from "../shell/PageHeader";
import { Button } from "../ui/Button";
import { Drawer } from "../ui/Drawer";
import { Field } from "../ui/Field";
import { TextInput, TextArea } from "../ui/TextInput";
import { MediaField } from "../ui/MediaField";
import { Toggle } from "../ui/Toggle";
import { Testimonial, MediaAsset } from "../../context/SiteDataContext";
import { ChevronRight, Edit2, Ellipsis, Plus, Search, Star, User } from "lucide-react";
import "./content-collection.css";

export interface TestimonialsTabProps {
  testimonials: Testimonial[];
  settingsPanel?: React.ReactNode;
  onAddTestimonial: (t: Partial<Testimonial>) => Promise<any>;
  onUpdateTestimonial: (id: string, updates: Partial<Testimonial>) => Promise<any>;
  onDeleteTestimonial: (id: string) => Promise<boolean>;
  mediaAssets: MediaAsset[];
  onOpenUpload: () => void;
}

// These review notes are private to this browser. The public testimonials
// table and site settings must never receive internal permission references.
const SourceNotes: React.FC<{id:string}> = ({id}) => {
  const key="tcs_quote_source:"+id;
  const [note,setNote]=useState<{source:string;date:string}>(() => {
    try {
      const saved=JSON.parse(localStorage.getItem(key)||"{}");
      return {source:String(saved.source||""),date:String(saved.date||"")};
    } catch { return {source:"",date:""}; }
  });
  const [status,setStatus]=useState("");
  return <details>
    <summary className="cursor-pointer">Source & consent date · This device</summary>
    <div className="space-y-2 py-2">
      <label>Original source<TextInput placeholder="e.g. Written review" maxLength={120} value={note.source}
        onChange={e=>{setStatus("Unsaved");setNote({...note,source:e.target.value});}}/></label>
      <label>Consent date<TextInput type="date" value={note.date}
        onChange={e=>{setStatus("Unsaved");setNote({...note,date:e.target.value});}}/></label>
      <Button type="button" variant="secondary" size="sm" onClick={()=>{
        try {localStorage.setItem(key,JSON.stringify(note));setStatus("Saved on this device");}
        catch {setStatus("Storage unavailable");}
      }}>Save notes</Button> <span role="status">{status}</span>
    </div>
  </details>;
}

export const TestimonialsTab: React.FC<TestimonialsTabProps> = ({
  testimonials, settingsPanel,
  onAddTestimonial,
  onUpdateTestimonial,
  onDeleteTestimonial,
  mediaAssets,
  onOpenUpload,
}) => {
  const target = React.useContext(SearchTarget);
  React.useEffect(()=>{
    if(target?.type==="testimonials") { setQuery(""); setStatus("all"); setSelected(target.id); }
  },[target]);
  const [editingItem, setEditingItem] = useState<Partial<Testimonial> | null>(null);
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("all");
  const shown = testimonials.filter((t) => (status === "all" || (t.approved === true) === (status === "approved"))
    && [t.client_name, t.company, t.role, t.text, (t as any).quote].some((x) => x?.toLowerCase().includes(query.trim().toLowerCase())));
  const current = shown.find((t) => t.id === selected) || shown[0];
  const offset = current ? Math.floor(shown.indexOf(current)/pageLength)*pageLength : 0;
  const approved = testimonials.filter((t) => t.approved === true && t.text?.trim() && t.client_name?.trim()).length;

  const handleOpenAdd = () => {
    setEditingItem({
      client_name: "",
      company: "",
      quote: "",
      avatar_url: "",
      rating: 5,
      approved: false,
    } as any);
    setIsDrawerOpen(true);
  };

  const handleOpenEdit = (t: Testimonial) => {
    setEditingItem({ ...t, quote: (t as any).quote || t.text } as any);
    setIsDrawerOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingItem?.client_name || !(editingItem as any)?.quote) return;

    setIsSaving(true);
    // The database column is `text`; keep both in step.
    (editingItem as any).text = (editingItem as any).quote;
    if (editingItem.id) {
      await onUpdateTestimonial(editingItem.id, editingItem);
    } else {
      await onAddTestimonial(editingItem);
    }
    setIsSaving(false);
    setIsDrawerOpen(false);
    setEditingItem(null);
  };

  return (
    <div className="admin-collection">
      <PageHeader eyebrow="WEBSITE · SOCIAL PROOF" title="Testimonials"
        actions={<Button variant="accent" size="sm" onClick={handleOpenAdd} icon={<Plus size={16} />}>Add testimonial</Button>} />
      {settingsPanel}
      <div className="admin-collection-grid">
        <section className="admin-collection-box" aria-label="Find testimonials">
          <p className="admin-collection-meta pb-2">{approved} approved for the homepage · {testimonials.length} total</p>
          <div className="admin-collection-filters">
            <TextInput aria-label="Find testimonials" icon={<Search size={15} />} placeholder="Search names or quotes…" value={query} onChange={(event) => setQuery(event.target.value)} className="!h-9" />
            <select aria-label="Testimonial approval filter" value={status} onChange={(event) => setStatus(event.target.value)}>
              <option value="all">All approvals</option><option value="approved">Approved</option><option value="pending">Not approved</option>
            </select>
          </div>
          <RecordPager total={shown.length} offset={offset} select={index=>setSelected(shown[index].id)} />
          <nav key={offset} className="admin-collection-list" aria-label="Choose testimonial">
            {shown.slice(offset,offset+pageLength).map((item) => <button key={item.id} type="button" className="admin-collection-row" aria-current={item.id === current?.id ? "true" : undefined} onClick={() => setSelected(item.id)}>
              <span className="min-w-0 flex-1 truncate">{item.client_name}</span><span className="admin-collection-status">{item.approved === true ? "Approved" : "Pending"}</span><ChevronRight size={14} aria-hidden />
            </button>)}
            {!shown.length && <p className="admin-collection-empty">{testimonials.length ? "No matches. Try clearing the search or filter." : "No testimonials yet. Add a client quote you have permission to publish."}</p>}
          </nav>
        </section>
        <section className="admin-collection-box" aria-label="Testimonial details">
          {current ? <div className="admin-collection-detail">
            <div className="admin-collection-toolbar">
              <span className="w-10 h-10 rounded-lg overflow-hidden bg-[var(--a-surface-2)] grid place-items-center shrink-0">
                {(current as any).avatar_url ? <img src={(current as any).avatar_url} alt="" className="w-full h-full object-cover" referrerPolicy="no-referrer" /> : <User size={19} aria-hidden />}
              </span>
              <div className="min-w-0">
                <h2 className="admin-collection-title">{current.client_name}</h2>
                <p className="admin-collection-meta">{[current.role, current.company].filter(Boolean).join(" · ")}</p>
              </div>
              <details className="admin-collection-actions"><summary aria-label="Testimonial actions"><Ellipsis size={17} aria-hidden /></summary>
                <div><button type="button" onClick={async (event) => { event.currentTarget.closest("details")?.removeAttribute("open"); if (await onDeleteTestimonial(current.id)) setSelected(null); }}>Delete testimonial…</button></div>
              </details>
            </div>
            <p className="admin-collection-meta flex items-center gap-1.5"><Star size={14} aria-hidden /> {current.rating || 5}/5 · {current.video_url ? "Video + written quote" : "Written quote"}</p>
            <blockquote className="text-admin-body leading-relaxed text-[var(--a-text)] border-l-2 border-[var(--a-line)] pl-3">“{(current as any).quote || current.text}”</blockquote>
            <Toggle checked={current.approved === true} onChange={(value) => onUpdateTestimonial(current.id, { approved: value })} label="Consent confirmed for homepage display" />
            <SourceNotes key={current.id} id={current.id}/>
            <div><Button variant="secondary" size="sm" icon={<Edit2 size={14} />} onClick={() => handleOpenEdit(current)}>Edit testimonial</Button></div>
          </div> : <p className="admin-collection-empty">Choose a testimonial to see its source, quote, and approval.</p>}
        </section>
      </div>

      {/* Drawer Editor */}
      <Drawer
        open={isDrawerOpen}
        onClose={() => setIsDrawerOpen(false)}
        title={editingItem?.id ? "Edit Testimonial" : "Add Testimonial"}
        description="Share executive endorsement quotes from client partners"
      >
        {editingItem && (
          <form onSubmit={handleSave} className="space-y-6">
            <Field label="Client / Executive Name">
              <TextInput
                value={editingItem.client_name || ""}
                onChange={(e) =>
                  setEditingItem((prev) => ({ ...prev, client_name: e.target.value }))
                }
                placeholder="e.g. Elena Rostova"
                required
              />
            </Field>

            <Field label="Company / Role Title">
              <TextInput
                value={editingItem.company || ""}
                onChange={(e) =>
                  setEditingItem((prev) => ({ ...prev, company: e.target.value }))
                }
                placeholder="e.g. Chief Marketing Officer, Prestige"
              />
            </Field>

            <Field label="Endorsement Quote" ai={{ field: "Client testimonial quote (polish grammar and flow only — keep the client's meaning and claims)", value: editingItem.quote || "", onApply: (t) => setEditingItem((prev) => ({ ...prev, quote: t })), context: `${editingItem.client_name || ""}, ${editingItem.company || ""}`, maxChars: 280 }}>
              <TextArea
                value={editingItem.quote || ""}
                onChange={(e) =>
                  setEditingItem((prev) => ({ ...prev, quote: e.target.value }))
                }
                placeholder="The synthetic precision and world-building calibre achieved by The Chanting Studio exceeded our expectations..."
                required
              />
            </Field>

            <Field label="Avatar Photo URL">
              <MediaField
                type="image"
                value={editingItem.avatar_url || ""}
                onChange={(url) =>
                  setEditingItem((prev) => ({ ...prev, avatar_url: url }))
                }
                placeholder="Direct headshot image URL"
              />
            </Field>

            <Field label="Role">
              <TextInput
                value={editingItem.role || ""}
                onChange={(e) => setEditingItem((prev) => ({ ...prev, role: e.target.value }))}
                placeholder="e.g. Head of Marketing"
              />
            </Field>

            <Field label="Video testimonial (optional)">
              <MediaField
                type="video"
                value={editingItem.video_url || ""}
                onChange={(url) => setEditingItem((prev) => ({ ...prev, video_url: url }))}
                placeholder="/api/media/… short video quote"
              />
            </Field>

            <Field label="Consent confirmed for homepage display" help="Only real quotes you have permission to publish. Nothing shows until at least one is approved.">
              <Toggle
                checked={editingItem.approved === true}
                onChange={(checked) => setEditingItem((prev) => ({ ...prev, approved: checked }))}
                label={editingItem.approved ? "Approved" : "Not approved"}
              />
            </Field>

            <Field label="Star Rating (1-5)">
              <TextInput
                type="number"
                min="1"
                max="5"
                value={editingItem.rating || 5}
                onChange={(e) =>
                  setEditingItem((prev) => ({
                    ...prev,
                    rating: parseInt(e.target.value, 10) || 5,
                  }))
                }
              />
            </Field>

            <div className="pt-4 flex justify-end gap-3">
              <Button
                variant="secondary"
                type="button"
                onClick={() => setIsDrawerOpen(false)}
              >
                Cancel
              </Button>
              <Button variant="accent" type="submit" loading={isSaving}>
                Save endorsement
              </Button>
            </div>
          </form>
        )}
      </Drawer>
    </div>
  );
};
