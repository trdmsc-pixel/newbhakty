import crypto from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Express, Request, Response } from "express";
import { z } from "zod";
import { buildDoc, computeTotals, CURRENCIES } from "../../src/invoicing/engine.js";
import { extractBearerToken, getEnv, getServiceSupabase, verifyOwnerJwt } from "../studioOsRoutes.js";
import { deliverInvoiceShare, InvoiceShareError, prepareInvoiceShare } from "./mcpInvoiceDelivery.js";

const uuid = z.uuid();
const stamp = z.iso.datetime({ offset: true });
const date = z.iso.date();
const pct = z.number().min(0).max(100);
const amount = z.number().min(0).max(100_000_000);
const text = (n: number) => z.string().max(n);
const short = text(160).trim().min(1);
const line = z.object({ name: short, description: text(1600).optional(), sac_code: text(18).optional(), quantity: z.number().gt(0).max(100_000), rate: amount.gt(0), discount_pct: pct.optional() }).strict();
const draftFields = {
  client_id: uuid,
  project_id: uuid.nullable().optional(),
  issue_date: date,
  due_date: date,
  currency: z.enum(CURRENCIES),
  fx_rate: z.number().gt(0).max(100_000).optional(),
  tax_mode: z.enum(["NONE", "CGST_SGST", "IGST", "EXPORT_LUT"]),
  gst_rate: pct.optional(),
  place_of_supply: text(100).optional(),
  lines: z.array(line).min(1).max(70),
  discount_type: z.enum(["PERCENT", "FLAT"]).nullable().optional(),
  discount_value: amount.optional(),
  other_charges: amount.optional(),
  tds_pct: pct.optional(),
  round_off: z.boolean().optional(),
  notes: text(4000).nullable().optional(),
  terms: text(4000).nullable().optional(),
};
const draftSchema = z.object(draftFields).strict();
const create = draftSchema.extend({ request_id: uuid }).strict();
const edit = z.object({ id: uuid, expected_updated_at: stamp, changes: draftSchema.partial().strict() }).strict();
const editIssued = z.object({ id: uuid, expected_updated_at: stamp, internal_notes: text(4000).nullable() }).strict();
const id = z.object({ id: uuid }).strict();
const prepare = z.object({ id: uuid, expected_updated_at: stamp }).strict();
const payment = z.object({ id: uuid, expected_updated_at: stamp, request_id: uuid, currency: z.enum(CURRENCIES), amount: amount.gt(0), paid_on: date, receipt_id: uuid.optional(), reference: text(160).trim().optional(), dry_run: z.boolean().default(true) }).strict();
const actionSchema = z.enum(["issue", "send"]);
type Draft = z.infer<typeof draftSchema>;
type Action = z.infer<typeof actionSchema>;
type Grant = { clientId: string; grantId: string };
const approvalArgs = z.object({ action: actionSchema, revision: stamp, ticket: z.string().max(600), approval: z.string().max(200).optional() }).strict();
const tool = (name: string, description: string, scope: string, schema: z.ZodType, readOnlyHint = false) => ({
  name, description, scope, inputSchema: z.toJSONSchema(schema, { io: "input", target: "draft-07", unrepresentable: "any" }),
  annotations: { readOnlyHint, openWorldHint: false, destructiveHint: !readOnlyHint },
});
export const MCP_INVOICE_TOOLS = [
  tool("studio_record_invoice_payment", "Record an owner-confirmed payment on an issued invoice or link an eligible existing INR receipt. Preview first (dry_run defaults true) and execute only after the owner confirms invoice, amount and date. Get the exact invoice revision and reuse the same request UUID and input on retry. Never invent a reference or count an existing receipt again. Does not move money, send invoices, or mark payments bank-matched without a receipt.", "invoices.payments.write", payment),
  tool("studio_get_invoice", "Read one invoice and line items by exact invoice UUID. Returns a signed-in Studio OS link for the real PDF preview/download. Does not return invoice share tokens, bank details or private PDF bytes.", "invoices.read", id, true),
  tool("studio_create_invoice_draft", "Generate a draft invoice and calculate totals using Studio OS. Supply confirmed dates, tax mode, currency, client and line items; never infer amounts or tax without owner input. Use a unique request UUID and reuse it on retry. Does not issue or send.", "invoices.write", create),
  tool("studio_edit_invoice_draft", "Edit invoice draft fields including line items and recalculate totals. Requires the exact updated_at value; doesn't change issued invoices, create clients, or send anything.", "invoices.write", edit),
  tool("studio_edit_issued_invoice_internal_notes", "Change private internal notes on a non-cancelled issued invoice. Does not change the issued document, recipients, amount, or invoice number.", "invoices.write", editIssued),
  tool("studio_prepare_invoice_issue", "Prepare a draft for issue. Return the owner approval link, then wait for the owner to review and issue it in Studio OS. Does not send the invoice.", "invoices.issue", prepare),
  tool("studio_prepare_invoice_send", "Prepare sharing an issued invoice with its client: current recipients, full email and portal projects are shown to the owner. Return the approval link and wait. Does not send an email or share with the client until the owner approves in Studio OS.", "invoices.send", prepare),
];
const COLS = "id,number,kind,status,origin,client_id,project_id,issue_date,due_date,currency,fx_rate,total,amount_paid,amount_payable,shared_with_client,sent_at,updated_at,doc";
const round = (n: number) => Math.round(n * 100) / 100;
function parsed<T>(s: z.ZodType<T>, value: unknown): T {
  const check = s.safeParse(value);
  if (!check.success) throw new Error("Invalid invoice arguments: " + (check.error.issues[0]?.path.join(".") || "Check the required fields."));
  return check.data;
}
function checked<T>(q: { data: T; error: unknown }, message = "Studio OS could not complete this invoice request."): T {
  if (q.error) throw new Error(message);
  return q.data;
}
const compact = (r: any) => ({
  id:r.id, number:r.number, kind:r.kind, status:r.status, client_id:r.client_id, project_id:r.project_id,
  issue_date:r.issue_date, due_date:r.due_date, currency:r.currency, fx_rate:r.fx_rate,
  total:r.total, amount_paid:r.amount_paid, amount_payable:r.amount_payable,
  shared_with_client:r.shared_with_client, sent_at:r.sent_at, updated_at:r.updated_at,
  customer: String(r.doc?.customerSnapshot?.companyName || r.doc?.customerSnapshot?.displayName || ""),
  lines: Array.isArray(r.doc?.lines) ? r.doc.lines.slice(0,70).map((l:any)=>({name:l.name,description:l.description,quantity:l.quantity,rate:l.rate,amount:l.amount,discount_pct:l.discountPct,sac_code:l.sacCode})) : [],
  tax_mode:r.doc?.taxMode, cgst:r.doc?.cgst, sgst:r.doc?.sgst, igst:r.doc?.igst, tds:r.doc?.tdsAmount,
  notes:r.doc?.notes, terms:r.doc?.terms,
});
const origin = () => new URL(getEnv("STUDIO_MCP_ORIGIN") || "https://www.thechantingstudio.in").origin;
const review = (id: string) => origin()+"/studio-os/invoices?invoice="+encodeURIComponent(id);
const scope = (action: Action) => "invoices." + action;
const key = () => {
  const secret = getEnv("STUDIO_MCP_APPROVAL_KEY") || getEnv("SUPABASE_SERVICE_ROLE_KEY");
  if (!secret) throw new Error("Invoice approval signing is not configured.");
  return secret;
};
function mac(domain: string, body: string) {
  return crypto.createHmac("sha256",key()).update("studio-invoice-mcp-v1:"+domain+":").update(body).digest("base64url");
}
function equal(a: string,b: string) {
  return a.length===b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
}
export function makeInvoiceTicket(values: {id:string; action:Action; revision:string} & Grant, expiresAt = Date.now()+15*60_000) {
  const body = Buffer.from(JSON.stringify({...values,expiresAt})).toString("base64url");
  return body+"."+mac("request",body);
}
export function readInvoiceTicket(ticket:string, match:{id:string;action:Action;revision:string}) {
  const parts = ticket.split(".");
  if(parts.length!==2 || !/^[A-Za-z0-9_-]+$/.test(parts[0]) || !/^[A-Za-z0-9_-]{43}$/.test(parts[1]) || !equal(mac("request",parts[0]),parts[1])) return null;
  try {
    const row = JSON.parse(Buffer.from(parts[0],"base64url").toString("utf8"));
    return row.id===match.id && row.action===match.action && row.revision===match.revision && row.expiresAt>Date.now() &&
      typeof row.clientId==="string" && /^[A-Za-z0-9_-]{43}$/.test(row.clientId) && uuid.safeParse(row.grantId).success ? row as Grant : null;
  } catch { return null; }
}
export async function getInvoice(sb:SupabaseClient, id:string) {
  const row = checked(await sb.from("studio_invoices").select(COLS).eq("id",id).maybeSingle());
  if (!row) throw new InvoiceShareError("Invoice not found.",404);
  return row;
}
const issuerFields = ["legalName","tradeName","gstin","pan","cin","addressLine1","addressLine2","city","state","stateCode","country","postalCode","phone","email","website","logoUrl","logoUrlOnDark","signatureUrl"];
const bankFields = ["bankName","bankAccountName","bankAccountNumber","bankIfsc","bankBranch","bankSwift","upiId"];
const snapshot = (source: Record<string,unknown>, keys:string[]) => Object.fromEntries(keys.map((k)=>[k,source[k]??null]));
export function calculatedDraft(a:Draft, uid:string, settings:Record<string,unknown>, customer:Record<string,any>, prev?:any) {
  if (a.due_date < a.issue_date) throw new Error("Due date cannot precede the issue date.");
  if (a.currency!=="INR" && !a.fx_rate) throw new Error("Provide a verified INR exchange rate for foreign-currency invoices.");
  if (a.currency==="INR" && a.fx_rate!==undefined && a.fx_rate!==1) throw new Error("The INR exchange rate must be 1.");
  if (a.discount_type==="PERCENT" && (a.discount_value??0)>100) throw new Error("Percent discount cannot exceed 100.");
  if (!a.discount_type && a.discount_value) throw new Error("Choose a discount type to use a discount value.");
  const gst = ["CGST_SGST","IGST"].includes(a.tax_mode) ? (a.gst_rate ?? Number(settings.defaultGstRate ?? 18)) : 0;
  if (!pct.safeParse(gst).success) throw new Error("Invalid invoice GST rate.");
  const pos = a.place_of_supply || customer.placeOfSupply || "";
  const lines = a.lines.map((l,i)=>({id:crypto.randomUUID(),invoiceId:uid,position:i+1,name:l.name,description:l.description??null,sacCode:l.sac_code??null,quantity:l.quantity,rate:l.rate,discountPct:l.discount_pct??0,gstRate:gst,amount:0}));
  const totals = computeTotals({lines, taxMode:a.tax_mode,gstRate:gst,otherCharges:a.other_charges,tdsPct:a.tds_pct,roundOff:a.round_off,discountType:a.discount_type,discountValue:a.discount_value,amountPaid:0});
  if (totals.total<=0 || totals.total>1_000_000_000 || totals.amountPayable<=0) throw new Error("Invoice must have a positive permitted total and amount payable.");
  const doc = {...buildDoc({id:uid,number:"DRAFT",status:"DRAFT",customerId:a.client_id,customerSnapshot:{...customer,placeOfSupply:pos},issuerSnapshot:snapshot(settings,issuerFields),bankSnapshot:snapshot(settings,bankFields),issueDate:a.issue_date,dueDate:a.due_date,currency:a.currency,fxRate:a.fx_rate??1,fxRateSource:"owner-confirmed",taxMode:a.tax_mode,placeOfSupply:pos,notes:a.notes===undefined?String(settings.notesTemplate||""):a.notes,terms:a.terms===undefined?String(settings.termsTemplate||""):a.terms,discountType:a.discount_type,discountValue:a.discount_value,lines,createdAt:prev?.createdAt,declaration:a.tax_mode==="EXPORT_LUT"?String(settings.exportDeclaration||""):null},totals),
    internalNotes:prev?.internalNotes??null,theme:prev?.theme||settings.invoiceTheme||"classic",meta:{gstRate:gst,tdsPct:a.tds_pct??0,roundOff:a.round_off??false,taxModeAuto:false}};
  return {client_id:a.client_id,project_id:a.project_id??null,issue_date:a.issue_date,due_date:a.due_date,currency:a.currency,fx_rate:a.fx_rate??1,total:totals.total,amount_payable:totals.amountPayable,total_in_base:round(totals.total*(a.fx_rate??1)),amount_paid:0,doc};
}
function draftFrom(row:any) {
  const d=row.doc;
  return {client_id:row.client_id, project_id:row.project_id,issue_date:row.issue_date,due_date:row.due_date,currency:row.currency,fx_rate:Number(row.fx_rate),tax_mode:d?.taxMode,gst_rate:d?.meta?.gstRate,place_of_supply:d?.placeOfSupply??undefined,
    lines:compact(row).lines.map((l:any)=>({name:l.name,description:l.description??undefined,sac_code:l.sac_code??undefined,quantity:l.quantity,rate:l.rate,discount_pct:l.discount_pct})),
    discount_type:d?.discountType??null,discount_value:d?.discountValue??undefined,other_charges:d?.otherCharges,tds_pct:d?.meta?.tdsPct,round_off:d?.meta?.roundOff,notes:d?.notes,terms:d?.terms};
}
async function snapshots(sb:SupabaseClient, a:Draft, prev?:any) {
  const [cfg, c,q] = await Promise.all([
    sb.from("studio_invoice_settings").select("data").eq("id",1).maybeSingle(),
    sb.from("studio_clients").select("id,name,organisation,billing").eq("id",a.client_id).is("archived_at",null).maybeSingle(),
    sb.from("studio_client_contacts").select("name,email,phone").eq("client_id",a.client_id).is("archived_at",null).order("created_at").limit(1),
  ]);
  const settings = checked(cfg)?.data;
  const client = checked(c);
  const contact = checked(q)?.[0];
  if (!settings?.legalName || !client) throw new Error("Configure invoice issuer billing and select an active Studio OS client first.");
  if (a.project_id) {
    const p = checked(await sb.from("studio_projects").select("id,client_id").eq("id",a.project_id).is("archived_at",null).maybeSingle());
    if (!p || p.client_id!==a.client_id) throw new Error("The linked project does not belong to the invoiced client.");
  }
  const billing = typeof client.billing==="object" && client.billing ? client.billing : {};
  const customer = prev?.client_id===a.client_id && prev.doc?.customerSnapshot ? prev.doc.customerSnapshot :
    {...snapshot(billing,["gstin","pan","billingAddress","shippingAddress","placeOfSupply","stateCode"]),displayName:contact?.name || client.name,companyName:billing.companyName||client.organisation||"",email:contact?.email||"",phone:contact?.phone||"",country:billing.country||"India"};
  return {settings,customer};
}
function nextRevision(prior:string) {
  return new Date(Math.max(Date.now(),new Date(prior).getTime()+1)).toISOString();
}
export async function callMcpInvoices(sb:SupabaseClient,name:string,args:unknown, context?:Grant) {
  if(name==="studio_record_invoice_payment") {
    if(!context) throw new Error("Explicit OAuth payment permission is required.");
    const a=parsed(payment,args);
    const {data,error}=await sb.rpc("studio_mcp_record_payment",{
      p_client:context.clientId,p_grant:context.grantId,p_request:a.request_id,p_invoice:a.id,p_expected:a.expected_updated_at,
      p_currency:a.currency,p_amount:a.amount,p_date:a.paid_on,p_receipt:a.receipt_id??null,p_reference:a.reference??null,p_preview:a.dry_run,
    });
    if(error) throw new Error(error.code==="P0001" ? error.message : "Studio OS could not record this invoice payment.");
    return data;
  }
  if(name==="studio_get_invoice") {
    const row=await getInvoice(sb,parsed(id,args).id);
    const memo=checked(await sb.from("studio_mcp_invoice_memos").select("notes,updated_at").eq("invoice_id",row.id).maybeSingle());
    return {invoice:compact(row),connector_private_memo:memo??null,review_url:review(row.id)};
  }
  if(name==="studio_create_invoice_draft") {
    const {request_id,...a}=parsed(create,args);
    const {settings,customer}=await snapshots(sb,a);
    const payload=calculatedDraft(a,request_id,settings,customer);
    const inserted=checked(await sb.from("studio_invoices").upsert({id:request_id,kind:"tax_invoice",status:"draft",...payload},{onConflict:"id",ignoreDuplicates:true}).select(COLS).maybeSingle());
    const row=inserted??await getInvoice(sb,request_id);
    return {created:!!inserted,invoice:compact(row),review_url:review(row.id)};
  }
  if(name==="studio_edit_invoice_draft") {
    const a=parsed(edit,args);
    if(!Object.keys(a.changes).length) throw new Error("Provide draft fields to update.");
    const prev=await getInvoice(sb,a.id);
    if(prev.number || prev.status!=="draft" || prev.updated_at!==a.expected_updated_at) throw new Error("The invoice is not an editable draft or has changed.");
    if(a.changes.project_id !== undefined && a.changes.project_id !== prev.project_id) throw new Error("Change project links in Studio OS to preserve existing links.");
    if(a.changes.client_id !== undefined && a.changes.client_id !== prev.client_id) throw new Error("Change the billed client in Studio OS to preserve existing links.");
    const next=parsed(draftSchema,{...draftFrom(prev),...(a.changes.currency!==undefined && a.changes.currency!==prev.currency?{fx_rate:undefined}:{}),...a.changes});
    const {settings,customer}=await snapshots(sb,next,prev);
    const row=checked(await sb.from("studio_invoices").update({...calculatedDraft(next,prev.id,settings,customer,prev.doc),updated_at:nextRevision(prev.updated_at)}).eq("id",a.id).eq("updated_at",a.expected_updated_at).eq("status","draft").is("number",null).select(COLS).maybeSingle());
    if(!row) throw new Error("The invoice changed. Read it again before editing.");
    return {updated:true,invoice:compact(row),review_url:review(row.id)};
  }
  if(name==="studio_edit_issued_invoice_internal_notes") {
    const a=parsed(editIssued,args);
    const prev=await getInvoice(sb,a.id);
    if(!prev.number || ["cancelled","draft"].includes(prev.status) || prev.updated_at!==a.expected_updated_at) throw new Error("The invoice is not editable or has changed.");
    const saved=checked(await sb.rpc("studio_mcp_set_invoice_memo",{p_id:a.id,p_revision:a.expected_updated_at,p_notes:a.internal_notes}),"The invoice changed or the private memo could not be saved.");
    return {updated:true,invoice:compact(prev),connector_private_memo:saved};
  }
  const action = name==="studio_prepare_invoice_issue" ? "issue" : name==="studio_prepare_invoice_send" ? "send" : null;
  if(!action || !context) throw new Error("Unknown invoice tool or missing connector grant.");
  const a=parsed(prepare,args);
  const row=await getInvoice(sb,a.id);
  assertState(row,action,a.expected_updated_at);
  const ticket=makeInvoiceTicket({id:row.id,action,revision:row.updated_at,...context});
  const query=new URLSearchParams({mcp_invoice:row.id,mcp_action:action,mcp_revision:row.updated_at,mcp_ticket:ticket});
  return {status:"owner_approval_required",invoice_id:row.id,action,approval_url:origin()+"/studio-os/invoices?"+query.toString(),expires_in_minutes:15};
}
export function assertState(row:any,action:Action,revision:string) {
  if (row.updated_at!==revision) throw new InvoiceShareError("Invoice has changed. Retrieve its latest details and request a new approval.",409);
  if (action==="issue" && (row.number || row.status!=="draft" || !row.client_id || !row.doc?.customerSnapshot?.displayName&&!row.doc?.customerSnapshot?.companyName ||
    !Array.isArray(row.doc?.lines) || !row.doc.lines.length || !Number.isFinite(Number(row.total)) || Number(row.total)<=0 || !row.issue_date || !row.due_date || row.due_date<row.issue_date)) {
    throw new InvoiceShareError("Only valid drafts with a client, dates, line items and total can be issued.",400);
  }
  if (action==="send" && (!row.number || row.status==="draft" || row.status==="cancelled")) throw new InvoiceShareError("Only active issued invoices can be sent.",400);
}
function approvalSignature(action:Action,revision:string,ticket:string,owner:string,share?:Awaited<ReturnType<typeof prepareInvoiceShare>>) {
  const contents = share ? [share.to,share.subject,share.text,share.html,share.title,share.body,share.targets,share.projectTitles] : [];
  return mac("approval", JSON.stringify([action,revision,ticket,owner,contents]));
}
export function registerMcpInvoiceApprovalRoutes(app:Express) {
  const controller=async(req:Request,res:Response)=>{
    res.set("Cache-Control","no-store").set("Referrer-Policy","no-referrer");
    try {
      if (req.get("origin") && req.get("origin")!==origin()) return res.status(403).json({error:"Origin not allowed."});
      const jwt=extractBearerToken(req);
      const owner=await verifyOwnerJwt(jwt);
      if(!owner.ok || !owner.email) return res.status(401).json({error:"Owner sign-in required."});
      const args=approvalArgs.safeParse(req.method==="GET"?req.query:req.body);
      const invoiceId=uuid.safeParse(req.params.id);
      if(!args.success || !invoiceId.success) return res.status(400).json({error:"Invalid invoice approval request."});
      const {action,revision,ticket,approval}=args.data;
      const grant=readInvoiceTicket(ticket,{id:invoiceId.data,action,revision});
      if(!grant) return res.status(403).json({error:"Invoice approval has expired or is invalid."});
      const sb=getServiceSupabase();
      if(!sb) return res.status(503).json({error:"Invoice approvals unavailable."});
      const current=checked(await sb.from("studio_mcp_access_clients").select("grant_id,scopes").eq("id",grant.clientId).is("revoked_at",null).maybeSingle());
      if(!current || current.grant_id!==grant.grantId || !current.scopes?.includes(scope(action))) return res.status(403).json({error:"Connector no longer has this permission."});
      const row=await getInvoice(sb,invoiceId.data);
      assertState(row,action,revision);
      const share=action==="send"?await prepareInvoiceShare(sb,row.id,origin()):undefined;
      if(share && share.inv.updated_at!==revision) return res.status(409).json({error:"Invoice changed. Request a new approval."});
      const sig=approvalSignature(action,revision,ticket,owner.email,share);
      if(req.method==="GET") return res.json({action,invoice:compact(row),preview:share?{to:share.to,subject:share.subject,body:share.text,projects:share.projectTitles}:null,approval:sig});
      if(!approval || !/^[A-Za-z0-9_-]{43}$/.test(approval) || !equal(approval,sig)) return res.status(409).json({error:"The invoice, recipients or message changed. Review the new preview before approving."});
      if(share) return res.json(await deliverInvoiceShare(sb,share,owner.email,true));
      const url=getEnv("SUPABASE_URL")||getEnv("VITE_SUPABASE_URL")||getEnv("NEXT_PUBLIC_SUPABASE_URL");
      const apikey=getEnv("SUPABASE_ANON_KEY")||getEnv("VITE_SUPABASE_ANON_KEY")||getEnv("SUPABASE_SERVICE_ROLE_KEY");
      const actor=createClient(url,apikey,{global:{headers:{Authorization:"Bearer "+jwt}},auth:{persistSession:false,autoRefreshToken:false}});
      const issued=await actor.rpc("studio_issue_mcp_invoice",{p_id:row.id,p_revision:revision});
      if(issued.error) return res.status(409).json({error:"Invoice could not be issued. Check its current revision and invoice configuration."});
      return res.json({ok:true,invoice:compact(issued.data)});
    } catch(e) {
      if(e instanceof InvoiceShareError) return res.status(e.status).json({error:e.message});
      return res.status(503).json({error:"Invoice approval unavailable. Check invoice state before retrying."});
    }
  };
  app.get("/api/studio-os/mcp-invoice-approval/:id",controller);
  app.post("/api/studio-os/mcp-invoice-approval/:id",controller);
}
