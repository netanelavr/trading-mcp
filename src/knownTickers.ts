import axios from 'axios';

let cachedTickers: Set<string> | null = null;

export async function loadKnownTickers(): Promise<Set<string>> {
  if (cachedTickers) {
    return cachedTickers;
  }

  try {
    const response = await axios.get<Record<string, { ticker?: string }>>('https://www.sec.gov/files/company_tickers.json', {
      headers: {
        'User-Agent': 'trading-mcp/1.0 (https://github.com/netanelavr/trading-mcp)',
        Accept: 'application/json',
      },
      timeout: 15000,
    });
    const tickers = new Set(
      Object.values(response.data ?? {})
        .map((entry) => entry.ticker?.toUpperCase())
        .filter((ticker): ticker is string => Boolean(ticker)),
    );
    if (tickers.size === 0) {
      throw new Error('SEC ticker list was empty');
    }
    cachedTickers = tickers;
    return tickers;
  } catch (error) {
    console.warn('Could not load SEC ticker list; bare ticker words will be ignored:', error);
    cachedTickers = new Set();
    return cachedTickers;
  }
}
