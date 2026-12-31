import React from "react";
import {
  Document,
  Page,
  Text,
  View,
  Image,
  Font,
  StyleSheet,
} from "@react-pdf/renderer";
import { format } from "date-fns";
import type { InvoiceData, SettingsData } from "./types";

// Disable hyphenation completely to prevent "PRIVATE L-IMITED" defects
Font.registerHyphenationCallback((word) => [word]);

// Inter static TrueType fonts (same files as the original invoice app), served from /fonts.
try {
  Font.register({
    family: "Inter",
    fonts: [
      { src: "/fonts/Inter-Regular.ttf", fontWeight: 400 },
      { src: "/fonts/Inter-SemiBold.ttf", fontWeight: 600 },
      { src: "/fonts/Inter-Bold.ttf", fontWeight: 700 },
    ],
  });
} catch {
  // already registered
}

const ACCENT_COLOR = "#5E2BA8";
const PRIMARY_TEXT = "#111111";
const SECONDARY_TEXT = "#444444";
const BORDER_COLOR = "#E5E5E5";
const HAIRLINE_COLOR = "#DDDDDD";

const styles = StyleSheet.create({
  page: {
    padding: 38,
    backgroundColor: "#FFFFFF",
    fontFamily: "Inter",
    fontSize: 9.5,
    color: PRIMARY_TEXT,
    lineHeight: 1.35,
  },
  band1: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 12,
  },
  band1Left: {
    fontSize: 9,
    fontWeight: 700,
    color: ACCENT_COLOR,
    letterSpacing: 1.5,
    textTransform: "uppercase",
  },
  band1Right: {
    fontSize: 9,
    fontWeight: 700,
    color: "#666666",
    letterSpacing: 1.2,
    textTransform: "uppercase",
  },
  band2: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    marginBottom: 14,
  },
  band2Left: {
    maxWidth: 380,
  },
  legalName: {
    fontSize: 16,
    fontWeight: 700,
    textTransform: "uppercase",
    color: PRIMARY_TEXT,
    marginBottom: 3,
    letterSpacing: -0.2,
  },
  metaLabel: {
    fontWeight: 400,
    color: SECONDARY_TEXT,
  },
  metaValue: {
    fontWeight: 700,
    color: PRIMARY_TEXT,
  },
  band2Right: {
    width: 128,
    height: 80,
    alignItems: "flex-end",
    justifyContent: "flex-start",
  },
  // Fits square and wide (stacked) logos in proportion.
  logoImage: {
    width: 124,
    height: 76,
    objectFit: "contain",
    objectPosition: "right top",
  },
  band3: {
    flexDirection: "row",
    justifyContent: "space-between",
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: BORDER_COLOR,
    paddingVertical: 7,
    marginVertical: 6,
  },
  band3Col: {
    fontSize: 9.5,
  },
  band4: {
    flexDirection: "row",
    justifyContent: "space-between",
    marginVertical: 8,
  },
  band4Col: {
    fontSize: 9,
    lineHeight: 1.4,
  },
  heading700: {
    fontWeight: 700,
    fontSize: 9.5,
    marginBottom: 3,
    color: PRIMARY_TEXT,
  },
  band5: {
    marginVertical: 6,
    fontSize: 9,
  },
  table: {
    marginTop: 10,
    marginBottom: 6,
  },
  tableRuleAccent: {
    height: 1.2,
    backgroundColor: ACCENT_COLOR,
    width: "100%",
  },
  tableHeader: {
    flexDirection: "row",
    paddingVertical: 6,
    fontWeight: 700,
    fontSize: 9.5,
    color: PRIMARY_TEXT,
  },
  tableRow: {
    flexDirection: "row",
    paddingVertical: 6,
    borderBottomWidth: 0.8,
    borderColor: HAIRLINE_COLOR,
    alignItems: "flex-start",
  },
  colNum: { width: "5%", textAlign: "left" },
  colItem: { width: "50%", textAlign: "left", paddingRight: 8 },
  colSac: { width: "12%", textAlign: "left" },
  colRate: { width: "16%", textAlign: "right" },
  colDisc: { width: "10%", textAlign: "right" },
  colAmount: { width: "19%", textAlign: "right" },

  itemName: {
    fontWeight: 700,
    fontSize: 9.5,
    color: PRIMARY_TEXT,
  },
  itemDesc: {
    fontWeight: 400,
    fontSize: 8.5,
    color: SECONDARY_TEXT,
    marginTop: 3,
    lineHeight: 1.35,
  },
  totalsContainer: {
    alignItems: "flex-end",
    marginTop: 8,
    marginBottom: 6,
  },
  totalsStack: {
    width: 250,
  },
  totalsRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    fontSize: 9.5,
    paddingVertical: 2,
    color: SECONDARY_TEXT,
  },
  totalBig: {
    fontSize: 14,
    fontWeight: 700,
    color: PRIMARY_TEXT,
    paddingTop: 4,
  },
  amountInWords: {
    fontSize: 8.5,
    marginTop: 6,
    marginBottom: 6,
    lineHeight: 1.35,
  },
  amountPayableRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    fontSize: 11,
    fontWeight: 700,
    color: PRIMARY_TEXT,
    paddingTop: 4,
  },
  band8: {
    flexDirection: "row",
    justifyContent: "space-between",
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: BORDER_COLOR,
    paddingVertical: 10,
    marginVertical: 10,
  },
  bankBlock: {
    width: "55%",
  },
  bankRow: {
    flexDirection: "row",
    marginBottom: 2,
    fontSize: 8.5,
  },
  bankLabel: {
    width: 80,
    color: SECONDARY_TEXT,
  },
  bankVal: {
    fontWeight: 700,
    color: PRIMARY_TEXT,
  },
  signatoryBlock: {
    width: "40%",
    alignItems: "center",
    justifyContent: "space-between",
    textAlign: "center",
  },
  signatoryFor: {
    fontSize: 9,
    color: SECONDARY_TEXT,
    textAlign: "center",
  },
  signatoryImage: {
    width: 170,
    height: 54,
    objectFit: "contain",
    marginVertical: 4,
  },
  signatoryTitle: {
    fontSize: 9,
    fontWeight: 700,
    color: PRIMARY_TEXT,
    textAlign: "center",
  },
  exportDeclaration: {
    backgroundColor: "#F9F9FA",
    borderWidth: 0.8,
    borderColor: BORDER_COLOR,
    padding: 6,
    fontSize: 8,
    color: SECONDARY_TEXT,
    marginVertical: 6,
    lineHeight: 1.3,
  },
  notesTerms: {
    marginTop: 8,
    fontSize: 8,
    color: SECONDARY_TEXT,
    lineHeight: 1.35,
  },
  footer: {
    position: "absolute",
    bottom: 20,
    left: 38,
    right: 38,
    flexDirection: "row",
    justifyContent: "space-between",
    fontSize: 7.5,
    color: "#888888",
    borderTopWidth: 0.5,
    borderColor: BORDER_COLOR,
    paddingTop: 4,
  },
});

interface InvoicePdfProps {
  invoice: InvoiceData;
  settings?: SettingsData | null;
}

// ─────────────────────────────────────────────── invoice designs
// "classic" is the original design, untouched. The others only override styles.
type Over = Partial<Record<keyof typeof styles | "headerWrap" | "hLabel" | "hValue" | "hText" | "zebra", Record<string, any>>>;
export interface InvoiceTheme {
  id: string;
  name: string;
  blurb: string;
  swatch: [string, string, string]; // page, accent, ink — for the settings picker
  over: Over;
  sideBar?: string;
}

const serifBold = { fontFamily: "Times-Bold", fontWeight: 400 as const };

export const INVOICE_THEMES: InvoiceTheme[] = [
  { id: "classic", name: "Classic Violet", blurb: "The original studio invoice.", swatch: ["#FFFFFF", ACCENT_COLOR, PRIMARY_TEXT], over: {} },
  {
    id: "noir",
    name: "Noir Gold",
    blurb: "Black header, gold accents. Premium and cinematic.",
    swatch: ["#0E0E10", "#C8A24A", "#FFFFFF"],
    over: {
      headerWrap: { backgroundColor: "#0E0E10", marginHorizontal: -38, marginTop: -38, paddingHorizontal: 38, paddingTop: 30, paddingBottom: 16, marginBottom: 14 },
      band1Left: { color: "#C8A24A" },
      band1Right: { color: "#9A9AA2" },
      band2: { marginBottom: 0 },
      legalName: { color: "#FFFFFF" },
      hLabel: { color: "#A6A6AE" },
      hValue: { color: "#FFFFFF", fontWeight: 700 },
      hText: { color: "#B8B8C0" },
      tableRuleAccent: { backgroundColor: "#C8A24A", height: 1.6 },
      totalBig: { color: "#0E0E10" },
      amountPayableRow: { backgroundColor: "#0E0E10", color: "#C8A24A", paddingHorizontal: 10, paddingVertical: 7, marginTop: 4 },
    },
  },
  {
    id: "mono",
    name: "Swiss Mono",
    blurb: "Pure black and white, big type, strict grid.",
    swatch: ["#FFFFFF", "#111111", "#111111"],
    over: {
      band1Left: { color: "#111111", fontSize: 22, letterSpacing: -0.4, textTransform: "none" },
      band1: { alignItems: "flex-end", marginBottom: 16 },
      legalName: { fontSize: 13, letterSpacing: 0.4 },
      band3: { borderColor: "#111111", borderTopWidth: 1.5, borderBottomWidth: 0.6 },
      tableRuleAccent: { backgroundColor: "#111111", height: 2 },
      tableRow: { borderColor: "#E2E2E2" },
      band8: { borderColor: "#111111", borderTopWidth: 1.5 },
      totalBig: { fontSize: 16 },
    },
  },
  {
    id: "ivory",
    name: "Editorial Ivory",
    blurb: "Warm paper, serif headlines, terracotta accent.",
    swatch: ["#FBF7EF", "#9A4A2E", "#2A2420"],
    over: {
      page: { backgroundColor: "#FBF7EF", color: "#2A2420" },
      band1Left: { color: "#9A4A2E" },
      band1Right: { color: "#8C7F72" },
      legalName: { ...serifBold, fontSize: 15.5, lineHeight: 1.2, textTransform: "none", letterSpacing: 0 },
      band3: { borderColor: "#E6DCCB" },
      band8: { borderColor: "#E6DCCB" },
      tableRuleAccent: { backgroundColor: "#9A4A2E", height: 0.8 },
      tableRow: { borderColor: "#E9DFCF" },
      itemName: { ...serifBold, fontSize: 10.5 },
      totalBig: { ...serifBold, fontSize: 16 },
      exportDeclaration: { backgroundColor: "#F4EDE0", borderColor: "#E6DCCB" },
    },
  },
  {
    id: "emerald",
    name: "Emerald Ledger",
    blurb: "Banker-green, banded rows and a boxed total.",
    swatch: ["#FFFFFF", "#0F6B4F", "#10241D"],
    over: {
      band1Left: { color: "#0F6B4F" },
      tableRuleAccent: { backgroundColor: "#0F6B4F", height: 1.2 },
      tableHeader: { backgroundColor: "#E8F3EE", paddingHorizontal: 6, color: "#0F3D2E" },
      tableRow: { paddingHorizontal: 6, borderColor: "#E3EEE9" },
      zebra: { backgroundColor: "#F6FAF8" },
      totalsStack: { backgroundColor: "#F2F8F5", padding: 10, borderWidth: 0.8, borderColor: "#CFE5DA" },
      totalBig: { color: "#0F6B4F" },
      amountPayableRow: { color: "#0F6B4F" },
    },
  },
  {
    id: "cobalt",
    name: "Cobalt Edge",
    blurb: "Bold blue edge stripe and a tinted details bar.",
    swatch: ["#FFFFFF", "#2447D8", "#0F1630"],
    sideBar: "#2447D8",
    over: {
      page: { paddingLeft: 50 },
      band1Left: { color: "#2447D8" },
      band3: { backgroundColor: "#EEF2FF", borderColor: "#EEF2FF", paddingHorizontal: 10 },
      tableRuleAccent: { backgroundColor: "#2447D8", height: 1.4 },
      totalBig: { color: "#2447D8" },
      amountPayableRow: { color: "#2447D8" },
    },
  },
];

export const themeById = (id?: string | null) => INVOICE_THEMES.find((t) => t.id === id) || INVOICE_THEMES[0];

// Separate paragraphs rather than handing react-pdf whitespace-only runs.
function PrintedParagraphs({ text }: { text: string }) {
  return <>{text.replace(/\r\n?/g, "\n").split("\n").map((line, index) =>
    line.trim() ? <Text key={index}>{line}</Text> : <View key={index} style={{ height: 5 }} />
  )}</>;
}

export function InvoicePdfDocument({ invoice, settings }: InvoicePdfProps) {
  const theme = themeById((invoice as any).theme || (settings as any)?.invoiceTheme);
  const o = theme.over;
  // Classic → exactly the original styles; other designs merge their overrides.
  const S = Object.fromEntries(Object.entries(styles).map(([k, v]) => [k, o[k as keyof typeof styles] ? { ...(v as object), ...o[k as keyof typeof styles] } : v])) as typeof styles;
  const hLabel = o.hLabel ? { ...S.metaLabel, ...o.hLabel } : S.metaLabel;
  const hValue = o.hValue ? { ...S.metaValue, ...o.hValue } : S.metaValue;
  const hText = o.hText?.color || SECONDARY_TEXT;
  const currency = (invoice.currency || "INR").toUpperCase();
  const symbol = currency === "INR" ? "INR " : currency === "USD" ? "$ " : `${currency} `;

  const formatDate = (d?: string | null) => {
    if (!d) return format(new Date(), "d MMM yyyy");
    try {
      return format(new Date(d), "d MMM yyyy");
    } catch {
      return d;
    }
  };

  const issuerSnapshot = (invoice.issuerSnapshot || {}) as Record<string, string>;
  const issuerName =
    issuerSnapshot.legalName || settings?.legalName || "CHAITRAVARNA VENTURES PRIVATE LIMITED";
  const gstin = issuerSnapshot.gstin || settings?.gstin || "07AAMCC6479L1ZW";
  const pan = issuerSnapshot.pan || settings?.pan || "AAMCC6479L";
  const addr1 = issuerSnapshot.addressLine1 || settings?.addressLine1 || "Plot 247 F/f Khno 247";
  const addr2 =
    issuerSnapshot.addressLine2 || settings?.addressLine2 || "Main Road, Chhawla, New Delhi";
  const cityState =
    issuerSnapshot.city && issuerSnapshot.state
      ? `${issuerSnapshot.city}, ${issuerSnapshot.state}, India, ${issuerSnapshot.postalCode || ""}`
      : "South West Delhi, DELHI, India, 110071";
  const mobile = issuerSnapshot.phone || settings?.phone || "+91 9958194155";
  const email = issuerSnapshot.email || settings?.email || "studio@thechantingstudio.in";
  const website = issuerSnapshot.website || settings?.website || "Thechantingstudio.in";
  // Studio logo by default (served from /branding); dark header designs use the white-text version.
  const lightLogo = issuerSnapshot.logoUrl || settings?.logoUrl || "/branding/tcs-invoice-logo.png";
  const logoUrl = o.headerWrap ? issuerSnapshot.logoUrlOnDark || (settings as any)?.logoUrlOnDark || "/branding/tcs-invoice-logo-on-dark.png" : lightLogo;
  const signatureUrl = issuerSnapshot.signatureUrl || settings?.signatureUrl || "/branding/chaitravarna-signature.png";

  const bankSnapshot = (invoice.bankSnapshot || {}) as Record<string, string>;
  const bankName = bankSnapshot.bankName || settings?.bankName || "RBL Bank";
  const bankAccount = bankSnapshot.bankAccountNumber || settings?.bankAccountNumber || "409002424232";
  const bankIfsc = bankSnapshot.bankIfsc || settings?.bankIfsc || "RATN0000270";
  const bankBranch = bankSnapshot.bankBranch || settings?.bankBranch || "JANAKPURI";
  const bankSwift = bankSnapshot.bankSwift || settings?.bankSwift || "RATNINBBXXX";
  const upiId = bankSnapshot.upiId || settings?.upiId || null;

  const customerSnapshot = (invoice.customerSnapshot || {}) as Record<string, string>;
  const customerName = customerSnapshot.displayName || "Customer Name";
  const customerCompany = customerSnapshot.companyName || "";
  const customerPhone = customerSnapshot.phone || "";
  const customerEmail = customerSnapshot.email || "";
  const customerGstin = typeof customerSnapshot.gstin === "string" ? customerSnapshot.gstin.trim() : "";
  const billingAddress = (customerSnapshot.billingAddress as string) || "";
  const shippingAddress = (customerSnapshot.shippingAddress as string) || "";
  const showShipping = Boolean(invoice.showShipping && shippingAddress);
  const placeOfSupply = invoice.placeOfSupply || customerSnapshot.placeOfSupply || "Delhi";

  // An overseas address or foreign currency alone does not mean LUT applies.
  // Read the declaration from the saved/preview document, not live settings.
  const lutDeclaration = invoice.taxMode === "EXPORT_LUT" ? invoice.declaration?.trim() : "";

  const hasSacCodes = invoice.lines?.some((l) => Boolean(l.sacCode));
  const tdsDeducted = Number(invoice.tdsAmount) || 0;
  const received = Number(invoice.amountPaid) || 0;
  const amountPayable = Math.max(0, Math.round((Number(invoice.total) - tdsDeducted - received) * 100) / 100);

  return (
    <Document title={`${invoice.number}_${customerName.replace(/\s+/g, "_")}`}>
      <Page size="A4" style={S.page}>
        {theme.sideBar ? <View fixed style={{ position: "absolute", top: 0, bottom: 0, left: 0, width: 12, backgroundColor: theme.sideBar }} /> : null}
        <View style={o.headerWrap || {}}>
        {/* Band 1: Document Labels */}
        <View style={S.band1}>
          <Text style={S.band1Left}>
            {currency === "INR" ? "TAX INVOICE" : "MULTI CURRENCY"}
          </Text>
          <Text style={S.band1Right}>
            {invoice.copyLabel || "ORIGINAL FOR RECIPIENT"}
          </Text>
        </View>

        {/* Band 2: Issuer Block + Logo */}
        <View style={S.band2}>
          <View style={S.band2Left}>
            <Text style={S.legalName}>{issuerName}</Text>
            <View style={{ flexDirection: "row", gap: 12, marginTop: 2 }}>
              <Text>
                <Text style={hLabel}>GSTIN </Text>
                <Text style={hValue}>{gstin}</Text>
              </Text>
              <Text>
                <Text style={hLabel}>PAN </Text>
                <Text style={hValue}>{pan}</Text>
              </Text>
            </View>
            <Text style={{ color: hText, marginTop: 2, fontSize: 8.5 }}>
              {addr1}
            </Text>
            <Text style={{ color: hText, fontSize: 8.5 }}>{addr2}</Text>
            <Text style={{ color: hText, fontSize: 8.5 }}>{cityState}</Text>
            <View style={{ flexDirection: "row", gap: 12, marginTop: 2 }}>
              <Text>
                <Text style={hLabel}>Mobile </Text>
                <Text style={hValue}>{mobile}</Text>
              </Text>
              <Text>
                <Text style={hLabel}>Email </Text>
                <Text style={hValue}>{email}</Text>
              </Text>
            </View>
            <Text style={{ marginTop: 1 }}>
              <Text style={hLabel}>Website </Text>
              <Text style={hValue}>{website}</Text>
            </Text>
          </View>

          <View style={S.band2Right}>
            {logoUrl ? (
              // eslint-disable-next-line jsx-a11y/alt-text
              <Image src={logoUrl} style={S.logoImage} />
            ) : (
              <View
                style={{
                  width: 80,
                  height: 80,
                  borderWidth: 1,
                  borderColor: "#CCCCCC",
                  justifyContent: "center",
                  alignItems: "center",
                }}
              >
                <Text style={{ fontSize: 7, color: "#888888", textAlign: "center" }}>
                  THE CHANTING STUDIO
                </Text>
              </View>
            )}
          </View>
        </View>
        </View>

        {/* Band 3: Invoice Meta (3 equal columns) */}
        <View style={S.band3}>
          <Text style={S.band3Col}>
            <Text style={S.metaLabel}>Invoice #: </Text>
            <Text style={S.metaValue}>{invoice.number}</Text>
          </Text>
          <Text style={[S.band3Col, { textAlign: "center" }]}>
            <Text style={S.metaLabel}>Invoice Date: </Text>
            <Text style={S.metaValue}>{formatDate(invoice.issueDate)}</Text>
          </Text>
          <Text style={[S.band3Col, { textAlign: "right" }]}>
            <Text style={S.metaLabel}>Due Date: </Text>
            <Text style={S.metaValue}>{formatDate(invoice.dueDate)}</Text>
          </Text>
        </View>

        {/* Band 4: Parties (3 equal columns or 2 if shipping off) */}
        <View style={S.band4}>
          <View style={[S.band4Col, { width: showShipping ? "32%" : "48%" }]}>
            <Text style={S.heading700}>Customer Details:</Text>
            <Text style={S.metaValue}>{customerName}</Text>
            {customerCompany ? <Text style={S.metaValue}>{customerCompany}</Text> : null}
            {customerPhone ? <Text style={{ color: SECONDARY_TEXT }}>Ph: {customerPhone}</Text> : null}
            {customerEmail ? <Text style={{ color: SECONDARY_TEXT }}>{customerEmail}</Text> : null}
          </View>

          <View style={[S.band4Col, { width: showShipping ? "32%" : "48%" }]}>
            <Text style={S.heading700}>Billing Address:</Text>
            {customerCompany ? <Text style={{ color: PRIMARY_TEXT }}>{customerCompany}</Text> : null}
            <Text style={{ color: SECONDARY_TEXT }}>{billingAddress || "—"}</Text>
            {customerGstin ? (
              <Text>
                <Text style={S.metaLabel}>Client GSTIN: </Text>
                <Text style={S.metaValue}>{customerGstin}</Text>
              </Text>
            ) : null}
          </View>

          {showShipping && (
            <View style={[S.band4Col, { width: "32%" }]}>
              <Text style={S.heading700}>Shipping Address:</Text>
              <Text style={{ color: SECONDARY_TEXT }}>{shippingAddress}</Text>
            </View>
          )}
        </View>

        {/* Band 5: Supply Info */}
        <View style={S.band5}>
          <Text>
            <Text style={S.metaLabel}>Place of Supply:{"\n"}</Text>
            <Text style={S.metaValue}>{placeOfSupply}</Text>
          </Text>
          <Text style={{ marginTop: 2 }}>
            <Text style={S.metaLabel}>Currency: </Text>
            <Text style={S.metaValue}>{currency}</Text>
          </Text>
        </View>

        {/* Band 6: Line items table */}
        <View style={S.table}>
          {/* Top 1pt Accent Violet Rule */}
          <View style={S.tableRuleAccent} />

          {/* Repeating Table Header */}
          <View style={S.tableHeader} fixed>
            <Text style={S.colNum}>#</Text>
            <Text style={hasSacCodes ? [S.colItem, { width: "42%" }] : S.colItem}>
              Item
            </Text>
            {hasSacCodes && <Text style={S.colSac}>HSN/SAC</Text>}
            <Text style={S.colRate}>Rate / Item ({symbol.trim()})</Text>
            <Text style={S.colDisc}>Disc (%)</Text>
            <Text style={S.colAmount}>Amount ({symbol.trim()})</Text>
          </View>

          {/* Table Rows */}
          {invoice.lines.map((line, idx) => {
            const discStr =
              line.discountPct && Number(line.discountPct) > 0 ? `${line.discountPct}%` : "-";
            return (
              <View key={line.id || idx} style={o.zebra && idx % 2 === 1 ? [S.tableRow, o.zebra] : S.tableRow} wrap={false}>
                <Text style={S.colNum}>{idx + 1}</Text>
                <View style={hasSacCodes ? [S.colItem, { width: "42%" }] : S.colItem}>
                  <Text style={S.itemName}>{line.name}</Text>
                  {line.description && (
                    <Text style={S.itemDesc}>{line.description}</Text>
                  )}
                </View>
                {hasSacCodes && (
                  <Text style={S.colSac}>{line.sacCode || "—"}</Text>
                )}
                <Text style={S.colRate}>
                  {Number(line.rate).toLocaleString("en-US", { minimumFractionDigits: 2 })}
                </Text>
                <Text style={S.colDisc}>{discStr}</Text>
                <Text style={[S.colAmount, { fontWeight: 700 }]}>
                  {Number(line.amount).toLocaleString("en-US", { minimumFractionDigits: 2 })}
                </Text>
              </View>
            );
          })}
        </View>

        {/* Band 7: Totals Block */}
        <View style={S.totalsContainer} wrap={false}>
          <View style={S.totalsStack}>
            {Number(invoice.discountAmount) > 0 && (
              <>
                <View style={S.totalsRow}>
                  <Text>Subtotal</Text>
                  <Text>
                    {symbol}
                    {Number(invoice.subtotal).toLocaleString("en-US", { minimumFractionDigits: 2 })}
                  </Text>
                </View>
                <View style={S.totalsRow}>
                  <Text>Discount</Text>
                  <Text>
                    -{symbol}
                    {Number(invoice.discountAmount).toLocaleString("en-US", {
                      minimumFractionDigits: 2,
                    })}
                  </Text>
                </View>
              </>
            )}

            {Number(invoice.cgst) > 0 && (
              <View style={S.totalsRow}>
                <Text>CGST</Text>
                <Text>
                  {symbol}
                  {Number(invoice.cgst).toLocaleString("en-US", { minimumFractionDigits: 2 })}
                </Text>
              </View>
            )}
            {Number(invoice.sgst) > 0 && (
              <View style={S.totalsRow}>
                <Text>SGST</Text>
                <Text>
                  {symbol}
                  {Number(invoice.sgst).toLocaleString("en-US", { minimumFractionDigits: 2 })}
                </Text>
              </View>
            )}
            {Number(invoice.igst) > 0 && (
              <View style={S.totalsRow}>
                <Text>IGST</Text>
                <Text>
                  {symbol}
                  {Number(invoice.igst).toLocaleString("en-US", { minimumFractionDigits: 2 })}
                </Text>
              </View>
            )}
            {Number(invoice.otherCharges) > 0 && (
              <View style={S.totalsRow}>
                <Text>Other Charges</Text>
                <Text>
                  {symbol}
                  {Number(invoice.otherCharges).toLocaleString("en-US", { minimumFractionDigits: 2 })}
                </Text>
              </View>
            )}
            {Number(invoice.tdsAmount) > 0 && (
              <View style={S.totalsRow}>
                <Text>TDS Deducted</Text>
                <Text>
                  -{symbol}
                  {Number(invoice.tdsAmount).toLocaleString("en-US", { minimumFractionDigits: 2 })}
                </Text>
              </View>
            )}
            {Number(invoice.roundOff) !== 0 && (
              <View style={S.totalsRow}>
                <Text>Round Off</Text>
                <Text>
                  {invoice.roundOff > 0 ? "+" : ""}
                  {symbol}
                  {Number(invoice.roundOff).toFixed(2)}
                </Text>
              </View>
            )}

            <View style={[S.totalsRow, S.totalBig]}>
              <Text>Total</Text>
              <Text>
                {symbol}
                {Number(invoice.total).toLocaleString("en-US", { minimumFractionDigits: 2 })}
              </Text>
            </View>

            {Number(invoice.amountPaid) > 0 && (
              <>
                <View style={S.totalsRow}>
                  <Text>Advance Received</Text>
                  <Text>
                    {symbol}
                    {Number(invoice.amountPaid).toLocaleString("en-US", {
                      minimumFractionDigits: 2,
                    })}
                  </Text>
                </View>
                {tdsDeducted <= 0 && (
                  <View style={[S.totalsRow, { fontWeight: 700, color: PRIMARY_TEXT }]}>
                    <Text>Balance Due</Text>
                    <Text>
                      {symbol}
                      {amountPayable.toLocaleString("en-US", { minimumFractionDigits: 2 })}
                    </Text>
                  </View>
                )}
              </>
            )}
          </View>
        </View>

        {/* Amount in words */}
        {invoice.amountInWords && (
          <View style={S.amountInWords} wrap={false}>
            <Text>
              <Text style={{ fontWeight: 700 }}>Total amount (in words): </Text>
              <Text>{invoice.amountInWords}</Text>
            </Text>
          </View>
        )}

        {/* Bottom 1pt Accent Rule */}
        <View style={S.tableRuleAccent} wrap={false} />

        {/* Amount Payable Row */}
        <View style={S.amountPayableRow} wrap={false}>
          <Text>Amount Payable:</Text>
          <Text>
            {symbol}
            {amountPayable.toLocaleString("en-US", { minimumFractionDigits: 2 })}
          </Text>
        </View>

        {/* Band 8: Bank details (left) + Signatory (right) */}
        <View style={S.band8} wrap={false}>
          <View style={S.bankBlock}>
            <Text style={S.heading700}>Bank Details:</Text>
            {bankName ? (
              <View style={S.bankRow}>
                <Text style={S.bankLabel}>Bank:</Text>
                <Text style={S.bankVal}>{bankName}</Text>
              </View>
            ) : null}
            {bankAccount ? (
              <View style={S.bankRow}>
                <Text style={S.bankLabel}>Account #:</Text>
                <Text style={S.bankVal}>{bankAccount}</Text>
              </View>
            ) : null}
            {bankIfsc ? (
              <View style={S.bankRow}>
                <Text style={S.bankLabel}>IFSC Code:</Text>
                <Text style={S.bankVal}>{bankIfsc}</Text>
              </View>
            ) : null}
            {bankBranch ? (
              <View style={S.bankRow}>
                <Text style={S.bankLabel}>Branch:</Text>
                <Text style={S.bankVal}>{bankBranch}</Text>
              </View>
            ) : null}
            {bankSwift ? (
              <View style={S.bankRow}>
                <Text style={S.bankLabel}>Swift Code:</Text>
                <Text style={S.bankVal}>{bankSwift}</Text>
              </View>
            ) : null}
            {upiId && currency === "INR" ? (
              <View style={S.bankRow}>
                <Text style={S.bankLabel}>UPI ID:</Text>
                <Text style={S.bankVal}>{upiId}</Text>
              </View>
            ) : null}
          </View>

          {/* Signatory (Guaranteed NO hyphen break) */}
          <View style={S.signatoryBlock}>
            <Text style={S.signatoryFor}>For {issuerName}</Text>
            <View style={{ height: 45, justifyContent: "center" }}>
              {signatureUrl ? (
                // eslint-disable-next-line jsx-a11y/alt-text
                <Image src={signatureUrl} style={S.signatoryImage} />
              ) : (
                <Text style={{ fontSize: 8, color: "#AAAAAA" }}>[ Authorized Signature ]</Text>
              )}
            </View>
            <Text style={S.signatoryTitle}>Authorized Signatory</Text>
          </View>
        </View>

        {/* LUT Export Declaration if applicable */}
        {lutDeclaration ? (
          <View style={S.exportDeclaration}>
            <Text style={{ fontWeight: 700 }} minPresenceAhead={12}>Export Declaration:</Text>
            <PrintedParagraphs text={lutDeclaration} />
          </View>
        ) : null}

        {/* Repeating Multi-Page Footer */}
        <View style={S.footer} fixed>
          <Text>Invoice #: {invoice.number} &bull; {issuerName}</Text>
          <Text render={({ pageNumber, totalPages }) => `Page ${pageNumber} of ${totalPages}`} />
        </View>
      </Page>
      {invoice.notes?.trim() || invoice.terms?.trim() ? (
        <Page size="A4" style={S.page}>
          {theme.sideBar ? <View fixed style={{ position: "absolute", top: 0, bottom: 0, left: 0, width: 12, backgroundColor: theme.sideBar }} /> : null}
          <View style={{ borderBottomWidth: 1, borderBottomColor: BORDER_COLOR, paddingBottom: 10, marginBottom: 10 }}>
            <Text style={{ fontSize: 15, fontWeight: 700, color: PRIMARY_TEXT }}>Invoice Notes &amp; Terms</Text>
            <Text style={{ marginTop: 4, fontSize: 9, color: SECONDARY_TEXT }}>Invoice #: {invoice.number} • {issuerName}</Text>
          </View>
          <View style={{ ...S.notesTerms, fontSize: 9.5, lineHeight: 1.45 }}>
            {invoice.notes?.trim() ? (
              <View style={{ marginBottom: 10 }}>
                <Text style={S.heading700} minPresenceAhead={14}>Notes:</Text>
                <PrintedParagraphs text={invoice.notes} />
              </View>
            ) : null}
            {invoice.terms?.trim() ? (
              <View>
                <Text style={S.heading700} minPresenceAhead={14}>Terms and Conditions:</Text>
                <PrintedParagraphs text={invoice.terms} />
              </View>
            ) : null}
          </View>
          <View style={S.footer} fixed>
            <Text>Invoice #: {invoice.number} &bull; {issuerName}</Text>
            <Text render={({ pageNumber, totalPages }) => `Page ${pageNumber} of ${totalPages}`} />
          </View>
        </Page>
      ) : null}
    </Document>
  );
}
