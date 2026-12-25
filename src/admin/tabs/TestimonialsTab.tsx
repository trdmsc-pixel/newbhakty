import { askConfirm } from "../../components/ConfirmDialog";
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
import { Eye, EyeOff, Edit2, Ellipsis, Plus, Search, Star, User } from "lucide-react";
import "./content-collection.css";

const Stars: React.FC<{ value: number; onChange: (n: number) => void }> = ({ value, onChange }) => (
  <span className="a-stars" role="group" aria-label="Star rating">
    {[1, 2, 3, 4, 5].map((n) => <button type="button" key={n} aria-label={`${n} star${n > 1 ? "s" : ""}`} aria-pressed={n === Math.min(5, value)} data-on={n <= value || undefined} onClick={() => n !== value && onChange(n)}><Star size={19} aria-hidden /></button>)}
  </span>
);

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
            {shown.slice(offset,offset+pageLength).map((item) => <div className="a-section-row a-thumb-row" key={item.id} data-off={!item.approved || undefined}><button type="button" className="admin-collection-row" aria-current={item.id === current?.id ? "true" : undefined} onClick={() => setSelected(item.id)}>
              <span className="a-face">{(item as any).avatar_url ? <img src={(item as any).avatar_url} alt="" loading="lazy" referrerPolicy="no-referrer" /> : (item.client_name || "?").trim().slice(0, 1).toUpperCase()}</span><span className="min-w-0 flex-1 truncate">{item.client_name}</span></button>
              <button type="button" className="a-section-eye" aria-pressed={item.approved === true} title={item.approved ? "On the website" : "Not approved"} aria-label={`${item.approved ? "Hide" : "Approve and show"} the quote from ${item.client_name}`} onClick={async () => { if (item.approved || await askConfirm(`Show the quote from ${item.client_name} on the website? Only do this if they agreed.`)) void onUpdateTestimonial(item.id, { approved: !item.approved }); }}>{item.approved ? <Eye size={16} aria-hidden /> : <EyeOff size={16} aria-hidden />}</button></div>)}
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
            <div className="flex items-center gap-2"><Stars value={current.rating || 5} onChange={(rating) => void onUpdateTestimonial(current.id, { rating })} /><span className="admin-collection-meta">{current.video_url ? "With video" : "Written"}</span></div>
            <blockquote className="a-quote">“{(current as any).quote || current.text}”</blockquote>
            <div className="a-switch-row max-w-[560px]"><span>Show on the website<small>Turn on only if the client agreed.</small></span><Toggle ariaLabel="Client agreed, show on the website" checked={current.approved === true} onChange={(value) => onUpdateTestimonial(current.id, { approved: value })} /></div>
            <SourceNotes key={current.id} id={current.id}/>
            <div><Button variant="secondary" size="sm" icon={<Edit2 size={14} />} onClick={() => handleOpenEdit(current)}>Edit testimonial</Button></div>
          </div> : <p className="admin-collection-empty">Choose a testimonial to see its source, quote, and approval.</p>}
        </section>
      </div>

      {/* Drawer Editor */}
      <Drawer
        open={isDrawerOpen}
        onClose={() => setIsDrawerOpen(false)}
        title={editingItem?.id ? "Edit testimonial" : "Add testimonial"}
        description="Use real words from a client who agreed."
      >
        {editingItem && (
          <form onSubmit={handleSave} className="space-y-6">
            <Field label="Client name">
              <TextInput
                value={editingItem.client_name || ""}
                onChange={(e) =>
                  setEditingItem((prev) => ({ ...prev, client_name: e.target.value }))
                }
                placeholder="Full name"
                required
              />
            </Field>

            <Field label="Company">
              <TextInput
                value={editingItem.company || ""}
                onChange={(e) =>
                  setEditingItem((prev) => ({ ...prev, company: e.target.value }))
                }
                placeholder="Company name"
              />
            </Field>

            <Field label="Quote" ai={{ field: "Client testimonial quote (polish grammar and flow only — keep the client's meaning and claims)", value: editingItem.quote || "", onApply: (t) => setEditingItem((prev) => ({ ...prev, quote: t })), context: `${editingItem.client_name || ""}, ${editingItem.company || ""}`, maxChars: 280 }}>
              <TextArea
                value={editingItem.quote || ""}
                onChange={(e) =>
                  setEditingItem((prev) => ({ ...prev, quote: e.target.value }))
                }
                placeholder="What the client said, in their words."
                required
              />
            </Field>

            <Field label="Photo">
              <MediaField
                type="image"
                value={editingItem.avatar_url || ""}
                onChange={(url) =>
                  setEditingItem((prev) => ({ ...prev, avatar_url: url }))
                }
              />
            </Field>

            <Field label="Role">
              <TextInput
                value={editingItem.role || ""}
                onChange={(e) => setEditingItem((prev) => ({ ...prev, role: e.target.value }))}
                placeholder="e.g. Head of Marketing"
              />
            </Field>

            <Field label="Video, if there is one">
              <MediaField
                type="video"
                value={editingItem.video_url || ""}
                onChange={(url) => setEditingItem((prev) => ({ ...prev, video_url: url }))}
              />
            </Field>

            <div className="a-switch-row"><span>Show on the website<small>Turn on only if the client agreed.</small></span><Toggle ariaLabel="Client agreed, show on the website" checked={editingItem.approved === true} onChange={(checked) => setEditingItem((prev) => ({ ...prev, approved: checked }))} /></div>

            <Field label="Stars"><Stars value={editingItem.rating || 5} onChange={(rating) => setEditingItem((prev) => ({ ...prev, rating }))} /></Field>

            <div className="pt-4 flex justify-end gap-3">
              <Button
                variant="secondary"
                type="button"
                onClick={() => setIsDrawerOpen(false)}
              >
                Cancel
              </Button>
              <Button variant="accent" type="submit" loading={isSaving}>
                Save testimonial
              </Button>
            </div>
          </form>
        )}
      </Drawer>
    </div>
  );
};
