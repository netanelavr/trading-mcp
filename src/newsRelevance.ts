const COMPANY_ALIASES: Record<string, string[]> = {
  META: ['Meta', 'Facebook', 'Meta Platforms'],
  AMZN: ['Amazon', 'Amazon.com'],
  GOOGL: ['Google', 'Alphabet'],
  GOOG: ['Google', 'Alphabet'],
  AAPL: ['Apple'],
  MSFT: ['Microsoft'],
  NVDA: ['Nvidia', 'NVIDIA'],
  TSLA: ['Tesla'],
  NFLX: ['Netflix'],
  AMD: ['AMD', 'Advanced Micro Devices'],
  INTC: ['Intel'],
  AVGO: ['Broadcom'],
  ORCL: ['Oracle'],
  CRM: ['Salesforce'],
  ADBE: ['Adobe'],
  CSCO: ['Cisco'],
  IBM: ['IBM'],
  JPM: ['JPMorgan', 'JP Morgan', 'Chase'],
  BAC: ['Bank of America'],
  WMT: ['Walmart'],
  COST: ['Costco'],
  DIS: ['Disney'],
  BA: ['Boeing'],
  XOM: ['Exxon', 'ExxonMobil'],
};

const NAME_SUFFIXES = /\b(incorporated|inc|corp|corporation|company|co|ltd|limited|plc|holdings|group|class [a-z])\b\.?/gi;

export function companyAliases(ticker: string, companyName?: string): string[] {
  const symbol = ticker.toUpperCase();
  const aliases = new Set<string>(COMPANY_ALIASES[symbol] ?? []);
  if (companyName) {
    const cleaned = companyName.replace(NAME_SUFFIXES, ' ').replace(/[.,]/g, ' ').replace(/\s+/g, ' ').trim();
    if (cleaned) {
      aliases.add(cleaned);
      const first = cleaned.split(' ')[0];
      if (first && first.length >= 3) {
        aliases.add(first);
      }
    }
  }
  return [...aliases];
}

export function articleMentionsCompany(
  headline: string,
  ticker: string,
  aliases: string[],
  articleText?: string,
): boolean {
  const haystacks = [headline];
  if (articleText && articleText.trim() && articleText.trim() !== headline.trim()) {
    haystacks.push(articleText);
  }
  return haystacks.some((text) => textMentionsCompany(text, ticker, aliases));
}

function textMentionsCompany(text: string, ticker: string, aliases: string[]): boolean {
  const symbol = ticker.toUpperCase();
  if (new RegExp(`\\$${escapeRegExp(symbol)}\\b`, 'i').test(text)) {
    return true;
  }
  if (symbol.length >= 2 && new RegExp(`\\b${escapeRegExp(symbol)}\\b`, 'i').test(text)) {
    return true;
  }
  return aliases.some((alias) => alias.length >= 2 && new RegExp(`\\b${escapeRegExp(alias)}\\b`, 'i').test(text));
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function easternWallTimeToUtc(
  year: number,
  monthIndex: number,
  day: number,
  hour: number,
  minute: number,
): Date {
  let utc = Date.UTC(year, monthIndex, day, hour + 5, minute, 0);
  for (let i = 0; i < 4; i += 1) {
    const parts = easternParts(new Date(utc));
    const wanted = Date.UTC(year, monthIndex, day, hour, minute);
    const got = Date.UTC(parts.year, parts.monthIndex, parts.day, parts.hour, parts.minute);
    utc += wanted - got;
  }
  return new Date(utc);
}

export function easternCalendarDate(instant: Date): { year: number; monthIndex: number; day: number } {
  const parts = easternParts(instant);
  return { year: parts.year, monthIndex: parts.monthIndex, day: parts.day };
}

function easternParts(instant: Date): {
  year: number;
  monthIndex: number;
  day: number;
  hour: number;
  minute: number;
} {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  const values = Object.fromEntries(formatter.formatToParts(instant).map((part) => [part.type, part.value]));
  return {
    year: Number(values.year),
    monthIndex: Number(values.month) - 1,
    day: Number(values.day),
    hour: Number(values.hour),
    minute: Number(values.minute),
  };
}
