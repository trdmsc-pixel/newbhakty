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
    width: 95,
    height: 95,
    alignItems: "flex-end",
    justifyContent: "flex-start",
  },
  logoImage: {
    width: 90,
    height: 90,
    objectFit: "contain",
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
    width: 140,
    height: 40,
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

export function InvoicePdfDocument({ invoice, settings }: InvoicePdfProps) {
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
  const logoUrl = issuerSnapshot.logoUrl || settings?.logoUrl || null;
  const signatureUrl = issuerSnapshot.signatureUrl || settings?.signatureUrl || null;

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
  const billingAddress = (customerSnapshot.billingAddress as string) || "";
  const shippingAddress = (customerSnapshot.shippingAddress as string) || "";
  const showShipping = Boolean(invoice.showShipping && shippingAddress);
  const placeOfSupply = invoice.placeOfSupply || customerSnapshot.placeOfSupply || "Delhi";

  const isExport =
    currency !== "INR" ||
    (placeOfSupply &&
      !placeOfSupply.toLowerCase().includes("india") &&
      !placeOfSupply.toLowerCase().includes("delhi"));

  const hasSacCodes = invoice.lines?.some((l) => Boolean(l.sacCode));

  return (
    <Document title={`${invoice.number}_${customerName.replace(/\s+/g, "_")}`}>
      <Page size="A4" style={styles.page}>
        {/* Band 1: Document Labels */}
        <View style={styles.band1}>
          <Text style={styles.band1Left}>
            {currency === "INR" ? "TAX INVOICE" : "MULTI CURRENCY"}
          </Text>
          <Text style={styles.band1Right}>
            {invoice.copyLabel || "ORIGINAL FOR RECIPIENT"}
          </Text>
        </View>

        {/* Band 2: Issuer Block + Logo */}
        <View style={styles.band2}>
          <View style={styles.band2Left}>
            <Text style={styles.legalName}>{issuerName}</Text>
            <View style={{ flexDirection: "row", gap: 12, marginTop: 2 }}>
              <Text>
                <Text style={styles.metaLabel}>GSTIN </Text>
                <Text style={styles.metaValue}>{gstin}</Text>
              </Text>
              <Text>
                <Text style={styles.metaLabel}>PAN </Text>
                <Text style={styles.metaValue}>{pan}</Text>
              </Text>
            </View>
            <Text style={{ color: SECONDARY_TEXT, marginTop: 2, fontSize: 8.5 }}>
              {addr1}
            </Text>
            <Text style={{ color: SECONDARY_TEXT, fontSize: 8.5 }}>{addr2}</Text>
            <Text style={{ color: SECONDARY_TEXT, fontSize: 8.5 }}>{cityState}</Text>
            <View style={{ flexDirection: "row", gap: 12, marginTop: 2 }}>
              <Text>
                <Text style={styles.metaLabel}>Mobile </Text>
                <Text style={styles.metaValue}>{mobile}</Text>
              </Text>
              <Text>
                <Text style={styles.metaLabel}>Email </Text>
                <Text style={styles.metaValue}>{email}</Text>
              </Text>
            </View>
            <Text style={{ marginTop: 1 }}>
              <Text style={styles.metaLabel}>Website </Text>
              <Text style={styles.metaValue}>{website}</Text>
            </Text>
          </View>

          <View style={styles.band2Right}>
            {logoUrl ? (
              // eslint-disable-next-line jsx-a11y/alt-text
              <Image src={logoUrl} style={styles.logoImage} />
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

        {/* Band 3: Invoice Meta (3 equal columns) */}
        <View style={styles.band3}>
          <Text style={styles.band3Col}>
            <Text style={styles.metaLabel}>Invoice #: </Text>
            <Text style={styles.metaValue}>{invoice.number}</Text>
          </Text>
          <Text style={[styles.band3Col, { textAlign: "center" }]}>
            <Text style={styles.metaLabel}>Invoice Date: </Text>
            <Text style={styles.metaValue}>{formatDate(invoice.issueDate)}</Text>
          </Text>
          <Text style={[styles.band3Col, { textAlign: "right" }]}>
            <Text style={styles.metaLabel}>Due Date: </Text>
            <Text style={styles.metaValue}>{formatDate(invoice.dueDate)}</Text>
          </Text>
        </View>

        {/* Band 4: Parties (3 equal columns or 2 if shipping off) */}
        <View style={styles.band4}>
          <View style={[styles.band4Col, { width: showShipping ? "32%" : "48%" }]}>
            <Text style={styles.heading700}>Customer Details:</Text>
            <Text style={styles.metaValue}>{customerName}</Text>
            {customerCompany ? <Text style={styles.metaValue}>{customerCompany}</Text> : null}
            {customerPhone ? <Text style={{ color: SECONDARY_TEXT }}>Ph: {customerPhone}</Text> : null}
            {customerEmail ? <Text style={{ color: SECONDARY_TEXT }}>{customerEmail}</Text> : null}
          </View>

          <View style={[styles.band4Col, { width: showShipping ? "32%" : "48%" }]}>
            <Text style={styles.heading700}>Billing Address:</Text>
            {customerCompany ? <Text style={{ color: PRIMARY_TEXT }}>{customerCompany}</Text> : null}
            <Text style={{ color: SECONDARY_TEXT }}>{billingAddress || "—"}</Text>
          </View>

          {showShipping && (
            <View style={[styles.band4Col, { width: "32%" }]}>
              <Text style={styles.heading700}>Shipping Address:</Text>
              <Text style={{ color: SECONDARY_TEXT }}>{shippingAddress}</Text>
            </View>
          )}
        </View>

        {/* Band 5: Supply Info */}
        <View style={styles.band5}>
          <Text>
            <Text style={styles.metaLabel}>Place of Supply:{"\n"}</Text>
            <Text style={styles.metaValue}>{placeOfSupply}</Text>
          </Text>
          <Text style={{ marginTop: 2 }}>
            <Text style={styles.metaLabel}>Currency: </Text>
            <Text style={styles.metaValue}>{currency}</Text>
          </Text>
        </View>

        {/* Band 6: Line items table */}
        <View style={styles.table}>
          {/* Top 1pt Accent Violet Rule */}
          <View style={styles.tableRuleAccent} />

          {/* Repeating Table Header */}
          <View style={styles.tableHeader} fixed>
            <Text style={styles.colNum}>#</Text>
            <Text style={hasSacCodes ? [styles.colItem, { width: "42%" }] : styles.colItem}>
              Item
            </Text>
            {hasSacCodes && <Text style={styles.colSac}>HSN/SAC</Text>}
            <Text style={styles.colRate}>Rate / Item ({symbol.trim()})</Text>
            <Text style={styles.colDisc}>Disc (%)</Text>
            <Text style={styles.colAmount}>Amount ({symbol.trim()})</Text>
          </View>

          {/* Table Rows */}
          {invoice.lines.map((line, idx) => {
            const discStr =
              line.discountPct && Number(line.discountPct) > 0 ? `${line.discountPct}%` : "-";
            return (
              <View key={line.id || idx} style={styles.tableRow} wrap={false}>
                <Text style={styles.colNum}>{idx + 1}</Text>
                <View style={hasSacCodes ? [styles.colItem, { width: "42%" }] : styles.colItem}>
                  <Text style={styles.itemName}>{line.name}</Text>
                  {line.description && (
                    <Text style={styles.itemDesc}>{line.description}</Text>
                  )}
                </View>
                {hasSacCodes && (
                  <Text style={styles.colSac}>{line.sacCode || "—"}</Text>
                )}
                <Text style={styles.colRate}>
                  {Number(line.rate).toLocaleString("en-US", { minimumFractionDigits: 2 })}
                </Text>
                <Text style={styles.colDisc}>{discStr}</Text>
                <Text style={[styles.colAmount, { fontWeight: 700 }]}>
                  {Number(line.amount).toLocaleString("en-US", { minimumFractionDigits: 2 })}
                </Text>
              </View>
            );
          })}
        </View>

        {/* Band 7: Totals Block */}
        <View style={styles.totalsContainer} wrap={false}>
          <View style={styles.totalsStack}>
            {Number(invoice.discountAmount) > 0 && (
              <>
                <View style={styles.totalsRow}>
                  <Text>Subtotal</Text>
                  <Text>
                    {symbol}
                    {Number(invoice.subtotal).toLocaleString("en-US", { minimumFractionDigits: 2 })}
                  </Text>
                </View>
                <View style={styles.totalsRow}>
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
              <View style={styles.totalsRow}>
                <Text>CGST</Text>
                <Text>
                  {symbol}
                  {Number(invoice.cgst).toLocaleString("en-US", { minimumFractionDigits: 2 })}
                </Text>
              </View>
            )}
            {Number(invoice.sgst) > 0 && (
              <View style={styles.totalsRow}>
                <Text>SGST</Text>
                <Text>
                  {symbol}
                  {Number(invoice.sgst).toLocaleString("en-US", { minimumFractionDigits: 2 })}
                </Text>
              </View>
            )}
            {Number(invoice.igst) > 0 && (
              <View style={styles.totalsRow}>
                <Text>IGST</Text>
                <Text>
                  {symbol}
                  {Number(invoice.igst).toLocaleString("en-US", { minimumFractionDigits: 2 })}
                </Text>
              </View>
            )}
            {Number(invoice.otherCharges) > 0 && (
              <View style={styles.totalsRow}>
                <Text>Other Charges</Text>
                <Text>
                  {symbol}
                  {Number(invoice.otherCharges).toLocaleString("en-US", { minimumFractionDigits: 2 })}
                </Text>
              </View>
            )}
            {Number(invoice.tdsAmount) > 0 && (
              <View style={styles.totalsRow}>
                <Text>TDS Deducted</Text>
                <Text>
                  -{symbol}
                  {Number(invoice.tdsAmount).toLocaleString("en-US", { minimumFractionDigits: 2 })}
                </Text>
              </View>
            )}
            {Number(invoice.roundOff) !== 0 && (
              <View style={styles.totalsRow}>
                <Text>Round Off</Text>
                <Text>
                  {invoice.roundOff > 0 ? "+" : ""}
                  {symbol}
                  {Number(invoice.roundOff).toFixed(2)}
                </Text>
              </View>
            )}

            <View style={[styles.totalsRow, styles.totalBig]}>
              <Text>Total</Text>
              <Text>
                {symbol}
                {Number(invoice.total).toLocaleString("en-US", { minimumFractionDigits: 2 })}
              </Text>
            </View>

            {Number(invoice.amountPaid) > 0 && (
              <>
                <View style={styles.totalsRow}>
                  <Text>Advance Received</Text>
                  <Text>
                    {symbol}
                    {Number(invoice.amountPaid).toLocaleString("en-US", {
                      minimumFractionDigits: 2,
                    })}
                  </Text>
                </View>
                <View style={[styles.totalsRow, { fontWeight: 700, color: PRIMARY_TEXT }]}>
                  <Text>Balance Due</Text>
                  <Text>
                    {symbol}
                    {Math.max(0, invoice.total - invoice.amountPaid).toLocaleString("en-US", {
                      minimumFractionDigits: 2,
                    })}
                  </Text>
                </View>
              </>
            )}
          </View>
        </View>

        {/* Amount in words */}
        {invoice.amountInWords && (
          <View style={styles.amountInWords} wrap={false}>
            <Text>
              <Text style={{ fontWeight: 700 }}>Total amount (in words): </Text>
              <Text>{invoice.amountInWords}</Text>
            </Text>
          </View>
        )}

        {/* Bottom 1pt Accent Rule */}
        <View style={styles.tableRuleAccent} wrap={false} />

        {/* Amount Payable Row */}
        <View style={styles.amountPayableRow} wrap={false}>
          <Text>Amount Payable:</Text>
          <Text>
            {symbol}
            {Math.max(
              0,
              invoice.total - (invoice.tdsAmount || 0) - (invoice.amountPaid || 0)
            ).toLocaleString("en-US", { minimumFractionDigits: 2 })}
          </Text>
        </View>

        {/* Band 8: Bank details (left) + Signatory (right) */}
        <View style={styles.band8} wrap={false}>
          <View style={styles.bankBlock}>
            <Text style={styles.heading700}>Bank Details:</Text>
            {bankName ? (
              <View style={styles.bankRow}>
                <Text style={styles.bankLabel}>Bank:</Text>
                <Text style={styles.bankVal}>{bankName}</Text>
              </View>
            ) : null}
            {bankAccount ? (
              <View style={styles.bankRow}>
                <Text style={styles.bankLabel}>Account #:</Text>
                <Text style={styles.bankVal}>{bankAccount}</Text>
              </View>
            ) : null}
            {bankIfsc ? (
              <View style={styles.bankRow}>
                <Text style={styles.bankLabel}>IFSC Code:</Text>
                <Text style={styles.bankVal}>{bankIfsc}</Text>
              </View>
            ) : null}
            {bankBranch ? (
              <View style={styles.bankRow}>
                <Text style={styles.bankLabel}>Branch:</Text>
                <Text style={styles.bankVal}>{bankBranch}</Text>
              </View>
            ) : null}
            {bankSwift ? (
              <View style={styles.bankRow}>
                <Text style={styles.bankLabel}>Swift Code:</Text>
                <Text style={styles.bankVal}>{bankSwift}</Text>
              </View>
            ) : null}
            {upiId && currency === "INR" ? (
              <View style={styles.bankRow}>
                <Text style={styles.bankLabel}>UPI ID:</Text>
                <Text style={styles.bankVal}>{upiId}</Text>
              </View>
            ) : null}
          </View>

          {/* Signatory (Guaranteed NO hyphen break) */}
          <View style={styles.signatoryBlock}>
            <Text style={styles.signatoryFor}>For {issuerName}</Text>
            <View style={{ height: 45, justifyContent: "center" }}>
              {signatureUrl ? (
                // eslint-disable-next-line jsx-a11y/alt-text
                <Image src={signatureUrl} style={styles.signatoryImage} />
              ) : (
                <Text style={{ fontSize: 8, color: "#AAAAAA" }}>[ Authorized Signature ]</Text>
              )}
            </View>
            <Text style={styles.signatoryTitle}>Authorized Signatory</Text>
          </View>
        </View>

        {/* LUT Export Declaration if applicable */}
        {isExport && (
          <View style={styles.exportDeclaration} wrap={false}>
            <Text>
              <Text style={{ fontWeight: 700 }}>Export Declaration: </Text>
              <Text>
                {invoice.declaration ||
                  settings?.exportDeclaration ||
                  "Supply meant for export of services under LUT without payment of Integrated Tax. LUT ARN: ____"}
              </Text>
            </Text>
          </View>
        )}

        {/* Band 9: Notes & Terms */}
        <View style={styles.notesTerms} wrap={false}>
          {invoice.notes && (
            <View style={{ marginBottom: 6 }}>
              <Text style={styles.heading700}>Notes:</Text>
              <Text>{invoice.notes}</Text>
            </View>
          )}

          {invoice.terms && (
            <View>
              <Text style={styles.heading700}>Terms and Conditions:</Text>
              <Text>{invoice.terms}</Text>
            </View>
          )}
        </View>

        {/* Repeating Multi-Page Footer */}
        <View style={styles.footer} fixed>
          <Text>Invoice #: {invoice.number} &bull; {issuerName}</Text>
          <Text
            render={({ pageNumber, totalPages }: { pageNumber: number; totalPages: number }) =>
              `Page ${pageNumber} of ${totalPages}`
            }
          />
        </View>
      </Page>
    </Document>
  );
}
