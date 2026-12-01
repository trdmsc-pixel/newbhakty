// Pure function to convert numerical amounts to words in both Indian & International numbering systems

const ONES = [
  "",
  "One",
  "Two",
  "Three",
  "Four",
  "Five",
  "Six",
  "Seven",
  "Eight",
  "Nine",
  "Ten",
  "Eleven",
  "Twelve",
  "Thirteen",
  "Fourteen",
  "Fifteen",
  "Sixteen",
  "Seventeen",
  "Eighteen",
  "Nineteen",
];

const TENS = [
  "",
  "",
  "Twenty",
  "Thirty",
  "Forty",
  "Fifty",
  "Sixty",
  "Seventy",
  "Eighty",
  "Ninety",
];

function convertBelowThousand(n: number): string {
  if (n === 0) return "";
  if (n < 20) return ONES[n];
  if (n < 100) {
    const unit = n % 10;
    return TENS[Math.floor(n / 10)] + (unit ? " " + ONES[unit] : "");
  }
  const hundred = Math.floor(n / 100);
  const remainder = n % 100;
  return ONES[hundred] + " Hundred" + (remainder ? " " + convertBelowThousand(remainder) : "");
}

// Indian Numbering System: Crores, Lakhs, Thousands, Hundreds
function convertIndianInteger(n: number): string {
  if (n === 0) return "Zero";

  const crore = Math.floor(n / 10000000);
  n %= 10000000;
  const lakh = Math.floor(n / 100000);
  n %= 100000;
  const thousand = Math.floor(n / 1000);
  n %= 1000;
  const remainder = n;

  const parts: string[] = [];
  if (crore > 0) parts.push(convertIndianInteger(crore) + " Crore");
  if (lakh > 0) parts.push(convertBelowThousand(lakh) + " Lakh");
  if (thousand > 0) parts.push(convertBelowThousand(thousand) + " Thousand");
  if (remainder > 0) parts.push(convertBelowThousand(remainder));

  return parts.join(" ");
}

// International Numbering System: Billions, Millions, Thousands, Hundreds
function convertInternationalInteger(n: number): string {
  if (n === 0) return "Zero";

  const billion = Math.floor(n / 1000000000);
  n %= 1000000000;
  const million = Math.floor(n / 1000000);
  n %= 1000000;
  const thousand = Math.floor(n / 1000);
  n %= 1000;
  const remainder = n;

  const parts: string[] = [];
  if (billion > 0) parts.push(convertBelowThousand(billion) + " Billion");
  if (million > 0) parts.push(convertBelowThousand(million) + " Million");
  if (thousand > 0) parts.push(convertBelowThousand(thousand) + " Thousand");
  if (remainder > 0) parts.push(convertBelowThousand(remainder));

  return parts.join(" ");
}

const CURRENCY_TERMS: Record<
  string,
  { mainSingle: string; mainPlural: string; fractionSingle: string; fractionPlural: string }
> = {
  INR: { mainSingle: "Rupee", mainPlural: "Rupees", fractionSingle: "Paisa", fractionPlural: "Paise" },
  USD: { mainSingle: "Dollar", mainPlural: "Dollars", fractionSingle: "Cent", fractionPlural: "Cents" },
  EUR: { mainSingle: "Euro", mainPlural: "Euros", fractionSingle: "Cent", fractionPlural: "Cents" },
  GBP: { mainSingle: "Pound", mainPlural: "Pounds", fractionSingle: "Penny", fractionPlural: "Pence" },
  AUD: { mainSingle: "Dollar", mainPlural: "Dollars", fractionSingle: "Cent", fractionPlural: "Cents" },
  CAD: { mainSingle: "Dollar", mainPlural: "Dollars", fractionSingle: "Cent", fractionPlural: "Cents" },
  SGD: { mainSingle: "Dollar", mainPlural: "Dollars", fractionSingle: "Cent", fractionPlural: "Cents" },
  AED: { mainSingle: "Dirham", mainPlural: "Dirhams", fractionSingle: "Fil", fractionPlural: "Fils" },
  JPY: { mainSingle: "Yen", mainPlural: "Yen", fractionSingle: "Sen", fractionPlural: "Sen" },
  CHF: { mainSingle: "Franc", mainPlural: "Francs", fractionSingle: "Rappen", fractionPlural: "Rappen" },
};

export function amountToWords(amount: number, currency: string = "INR"): string {
  const curr = currency.toUpperCase();
  const isINR = curr === "INR";
  const terms = CURRENCY_TERMS[curr] || {
    mainSingle: curr,
    mainPlural: curr,
    fractionSingle: "Cent",
    fractionPlural: "Cents",
  };

  const rounded = Math.round(amount * 100) / 100;
  const integerPart = Math.floor(rounded);
  const decimalPart = Math.round((rounded - integerPart) * 100);

  const integerWords = isINR
    ? convertIndianInteger(integerPart)
    : convertInternationalInteger(integerPart);

  const mainTerm = integerPart === 1 ? terms.mainSingle : terms.mainPlural;

  let result = `${curr} ${integerWords} ${mainTerm}`;

  if (decimalPart > 0) {
    const decimalWords = isINR
      ? convertIndianInteger(decimalPart)
      : convertInternationalInteger(decimalPart);
    const fractionTerm = decimalPart === 1 ? terms.fractionSingle : terms.fractionPlural;
    result += ` and ${decimalWords} ${fractionTerm}`;
  }

  result += " Only.";
  return result;
}
