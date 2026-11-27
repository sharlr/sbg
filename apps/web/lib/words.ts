const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
const SCALES = ['', 'Thousand', 'Million', 'Billion'];

function under1000(n: number): string {
  const h = Math.floor(n / 100); const r = n % 100;
  const rest = r < 20 ? ONES[r] : `${TENS[Math.floor(r / 10)]}${r % 10 ? ` ${ONES[r % 10]}` : ''}`;
  return [h ? `${ONES[h]} Hundred` : '', rest].filter(Boolean).join(' And ');
}

/** 350000 → "Three Hundred And Fifty Thousand" (whole units; fractions are dropped). */
export function numberToWords(value: number): string {
  let n = Math.floor(Math.abs(value));
  if (n === 0) return 'Zero';
  const parts: string[] = [];
  for (let i = 0; n > 0 && i < SCALES.length; i++, n = Math.floor(n / 1000)) {
    const chunk = n % 1000;
    if (chunk) parts.unshift(`${under1000(chunk)}${SCALES[i] ? ` ${SCALES[i]}` : ''}`);
  }
  return `${value < 0 ? 'Minus ' : ''}${parts.join(' ')}`;
}

const CURRENCY_NAMES: Record<string, string> = { DJF: 'Djibouti Francs', USD: 'US Dollars', EUR: 'Euros' };
export const amountInWords = (value: number, currency = 'DJF') => `${numberToWords(value)} ${CURRENCY_NAMES[currency] ?? currency} Only`;
