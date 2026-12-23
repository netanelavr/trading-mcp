const BLOCKED_BARE_WORDS = new Set([
  'AI', 'US', 'USA', 'EPS', 'CEO', 'CFO', 'ETF', 'IPO', 'ATH', 'DD', 'YOLO',
  'GDP', 'CPI', 'FED', 'SEC', 'FDA', 'IRS', 'USD', 'IMO', 'FOMO', 'HODL',
  'LOL', 'OMG', 'FYI', 'AKA', 'PDF', 'API', 'CEO', 'EV', 'PE', 'TV',
]);

export function extractMentionedTickers(text: string, knownTickers: Set<string>): string[] {
  const found: string[] = [];
  const seen = new Set<string>();
  const cashtag = /\$([A-Za-z]{1,5})\b/g;
  const bare = /(?<!\$)\b([A-Z]{2,5})\b/g;

  let match: RegExpExecArray | null;
  while ((match = cashtag.exec(text)) !== null) {
    const ticker = match[1].toUpperCase();
    if (!seen.has(ticker)) {
      seen.add(ticker);
      found.push(ticker);
    }
  }

  while ((match = bare.exec(text)) !== null) {
    const ticker = match[1].toUpperCase();
    if (BLOCKED_BARE_WORDS.has(ticker) || !knownTickers.has(ticker) || seen.has(ticker)) {
      continue;
    }
    seen.add(ticker);
    found.push(ticker);
  }

  return found;
}

export function countMentionedTickers(text: string, knownTickers: Set<string>): Record<string, number> {
  const counts: Record<string, number> = {};
  const cashtag = /\$([A-Za-z]{1,5})\b/g;
  const bare = /(?<!\$)\b([A-Z]{2,5})\b/g;

  let match: RegExpExecArray | null;
  while ((match = cashtag.exec(text)) !== null) {
    const ticker = match[1].toUpperCase();
    counts[ticker] = (counts[ticker] || 0) + 1;
  }

  while ((match = bare.exec(text)) !== null) {
    const ticker = match[1].toUpperCase();
    if (BLOCKED_BARE_WORDS.has(ticker) || !knownTickers.has(ticker)) {
      continue;
    }
    counts[ticker] = (counts[ticker] || 0) + 1;
  }

  return counts;
}
