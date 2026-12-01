/** Invoice document shapes (same as the original invoice app, so the PDF renders identically). */
export interface SettingsData {
  id: number;
  legalName: string;
  tradeName?: string | null;
  gstin?: string | null;
  pan?: string | null;
  cin?: string | null;
  addressLine1?: string | null;
  addressLine2?: string | null;
  city?: string | null;
  state?: string | null;
  stateCode?: string | null;
  country: string;
  postalCode?: string | null;
  phone?: string | null;
  email?: string | null;
  website?: string | null;
  logoUrl?: string | null;
  signatureUrl?: string | null;
  faviconUrl?: string | null;
  defaultCurrency: string;
  paymentTermsDays: number;
  defaultTaxMode: string;
  defaultGstRate: number;
  bankName?: string | null;
  bankAccountName?: string | null;
  bankAccountNumber?: string | null;
  bankIfsc?: string | null;
  bankBranch?: string | null;
  bankSwift?: string | null;
  upiId?: string | null;
  notesTemplate?: string | null;
  termsTemplate?: string | null;
  exportDeclaration?: string | null;
  invoicePrefix: string;
  invoiceSuffix: string;
  invoiceNextNumber: number;
  invoicePadding: number;
  numberingResetsFY: boolean;
  themeAccent: string;
  themeMode: string;
  updatedAt: string;
}

export interface InvoiceLineData {
  id: string;
  invoiceId: string;
  position: number;
  serviceId?: string | null;
  name: string;
  description?: string | null;
  sacCode?: string | null;
  quantity: number;
  rate: number;
  discountPct: number;
  gstRate: number;
  amount: number;
}

export interface PaymentData {
  id: string;
  invoiceId: string;
  amount: number;
  currency: string;
  amountInBase: number;
  paidOn: string;
  method?: string | null;
  reference?: string | null;
  note?: string | null;
  createdAt: string;
}

export interface InvoiceData {
  id: string;
  number: string;
  sequence: number;
  financialYear?: string | null;
  status: "DRAFT" | "GENERATED" | "SENT" | "PARTIAL" | "PAID" | "OVERDUE" | "CANCELLED";
  copyLabel: string;
  issueDate: string;
  dueDate: string;
  customerId: string;
  customerSnapshot: Record<string, unknown>;
  issuerSnapshot: Record<string, unknown>;
  bankSnapshot: Record<string, unknown>;
  showShipping: boolean;
  placeOfSupply?: string | null;
  currency: string;
  baseCurrency: string;
  fxRate: number;
  fxRateDate: string;
  fxRateSource: string;
  subtotal: number;
  discountType?: string | null;
  discountValue?: number | null;
  discountAmount: number;
  taxMode: string;
  cgst: number;
  sgst: number;
  igst: number;
  otherCharges: number;
  tdsAmount: number;
  roundOff: number;
  total: number;
  totalInBase: number;
  amountPaid: number;
  amountInWords: string;
  notes?: string | null;
  terms?: string | null;
  declaration?: string | null;
  internalNotes?: string | null;
  publicToken?: string | null;
  sentAt?: string | null;
  viewedAt?: string | null;
  lines: InvoiceLineData[];
  payments: PaymentData[];
  createdAt: string;
  updatedAt: string;
}

