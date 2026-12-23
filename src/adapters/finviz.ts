import axios from 'axios';
import * as cheerio from 'cheerio';
import { ScreeningResult, FundamentalMetrics, InsiderTransaction, InsiderActivity, NewsArticle } from '../types/index.js';
import { articleMentionsCompany, companyAliases, easternCalendarDate, easternWallTimeToUtc } from '../newsRelevance.js';

const FINVIZ_BASE = 'https://finviz.com';

interface ScreenerIslandRow {
  text?: {
    ticker?: string;
    company?: string;
    sector?: string;
    industry?: string;
    country?: string;
  };
  numbers?: {
    marketCap?: number;
    pe?: number;
    PE?: number;
    price?: number;
    change?: number;
    volume?: number;
  };
}

interface ScreenerIsland {
  data?: {
    totalCount?: number;
    firstRow?: number;
    pageSize?: number;
    rows?: ScreenerIslandRow[];
  };
}

export class FinvizAdapter {
  private quoteUrl = `${FINVIZ_BASE}/stock`;
  private screenerUrl = `${FINVIZ_BASE}/screener/stocks`;

  private getHeaders() {
    return {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
      'Accept-Language': 'en-US,en;q=0.9',
      'Cache-Control': 'no-cache',
      'Upgrade-Insecure-Requests': '1',
    };
  }

  private async fetchHtml(url: string): Promise<string> {
    const response = await axios.get<string>(url, {
      headers: this.getHeaders(),
      timeout: 15000,
      responseType: 'text',
      maxRedirects: 5,
      validateStatus: () => true,
    });

    const html = typeof response.data === 'string' ? response.data : String(response.data ?? '');
    if (this.isBotChallenge(html, response.status)) {
      throw new Error(`Finviz blocked the request for ${url} with a bot-protection challenge`);
    }
    if (response.status >= 400) {
      throw new Error(`Finviz request failed for ${url} with HTTP ${response.status}`);
    }
    return html;
  }

  private isBotChallenge(html: string, status: number): boolean {
    return status === 403 || /just a moment|cf-mitigated|challenge-platform/i.test(html);
  }

  async screenStocks(pattern: string, marketCap: string, geo = 'usa'): Promise<ScreeningResult[]> {
    try {
      const url = this.buildScreenerUrl(pattern, marketCap, geo);
      console.debug(`Fetching screener data from: ${url}`);
      return this.parseScreenerResults(await this.fetchHtml(url));
    } catch (error) {
      console.error('Error screening stocks:', error);
      throw new Error(`Failed to screen stocks: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
  }

  async getFundamentals(ticker: string): Promise<FundamentalMetrics> {
    try {
      const url = `${this.quoteUrl}?t=${encodeURIComponent(ticker.toUpperCase())}`;
      console.debug(`Fetching fundamentals for ${ticker} from: ${url}`);
      return this.parseFundamentals(await this.fetchHtml(url), ticker);
    } catch (error) {
      console.error(`Error getting fundamentals for ${ticker}:`, error);
      throw new Error(`Failed to get fundamentals for ${ticker}: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
  }

  async getInsiderActivity(ticker: string): Promise<InsiderActivity> {
    try {
      const url = `${this.quoteUrl}?t=${encodeURIComponent(ticker.toUpperCase())}`;
      console.debug(`Fetching insider activity for ${ticker} from: ${url}`);
      const transactions = this.parseInsiderActivity(await this.fetchHtml(url));
      return {
        ticker: ticker.toUpperCase(),
        transactions,
        totalTransactions: transactions.length,
      };
    } catch (error) {
      console.error(`Error getting insider activity for ${ticker}:`, error);
      throw new Error(`Failed to get insider activity for ${ticker}: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
  }

  async getNews(ticker: string, maxArticles = 10, daysBack = 7): Promise<NewsArticle[]> {
    const symbol = ticker.toUpperCase();
    const url = `${FINVIZ_BASE}/api/news/quote/${encodeURIComponent(symbol)}`;
    const response = await axios.get<{ html?: string; timestamp?: string }>(url, {
      headers: {
        ...this.getHeaders(),
        Accept: 'application/json,text/plain,*/*',
      },
      timeout: 15000,
    });

    const html = response.data?.html;
    if (!html) {
      throw new Error(`Finviz returned no news HTML for ${symbol}`);
    }

    const articles = this.parseNewsHtml(html, response.data?.timestamp);
    const aliases = companyAliases(symbol, await this.getCompanyName(symbol));
    const cutoff = Date.now() - daysBack * 24 * 60 * 60 * 1000;
    const relevant = articles.filter((article) => {
      const published = Date.parse(article.publishedAt);
      const recentEnough = Number.isNaN(published) || published >= cutoff;
      return recentEnough && articleMentionsCompany(article.headline, symbol, aliases, article.summary);
    });

    const selected = relevant.slice(0, maxArticles);
    if (selected.length === 0) {
      throw new Error(`No recent news articles about ${symbol} were found`);
    }
    return selected;
  }

  private async getCompanyName(ticker: string): Promise<string | undefined> {
    try {
      const html = await this.fetchHtml(`${this.quoteUrl}?t=${encodeURIComponent(ticker)}`);
      const title = html.match(/<title>([^<]+)<\/title>/i)?.[1] ?? '';
      const match = title.match(/^[A-Z0-9.\-]+\s+-\s+(.+?)\s+Stock Price/i);
      return match?.[1]?.trim();
    } catch (error) {
      console.warn(`Could not load company name for ${ticker}:`, error);
      return undefined;
    }
  }

  async advancedFilter(filters: { [key: string]: string }, limit = 50): Promise<ScreeningResult[]> {
    try {
      return await this.advancedFilterFromFinviz(filters, limit);
    } catch (error) {
      console.error('Finviz screener failed, trying Yahoo Finance fallback:', error);
      try {
        const fallback = await this.advancedFilterFromYahoo(filters, limit);
        if (fallback.length === 0) {
          throw new Error('Yahoo Finance screener returned no rows');
        }
        return fallback;
      } catch (fallbackError) {
        const primary = error instanceof Error ? error.message : 'Unknown Finviz error';
        const secondary = fallbackError instanceof Error ? fallbackError.message : 'Unknown Yahoo error';
        throw new Error(`Failed to apply advanced filter. Finviz: ${primary}. Yahoo: ${secondary}`);
      }
    }
  }

  private async advancedFilterFromFinviz(filters: { [key: string]: string }, limit: number): Promise<ScreeningResult[]> {
    try {
      const results: ScreeningResult[] = [];
      let offset = 1;
      let pageSize = 20;
      let totalCount = Number.POSITIVE_INFINITY;

      while (results.length < limit && offset <= totalCount) {
        const params = new URLSearchParams({
          v: '111',
          ...filters,
          r: String(offset),
        });
        const url = `${this.screenerUrl}?${params}`;
        console.debug(`Fetching advanced filter results from: ${url}`);
        const html = await this.fetchHtml(url);
        const page = this.parseScreenerPage(html);
        if (page.results.length === 0) {
          break;
        }
        results.push(...page.results);
        pageSize = page.pageSize || page.results.length || pageSize;
        totalCount = page.totalCount ?? results.length;
        offset += pageSize;
        if (page.results.length < pageSize) {
          break;
        }
      }

      if (results.length === 0) {
        throw new Error('Finviz screener returned no parseable rows');
      }

      return results.slice(0, limit);
    } catch (error) {
      console.error('Error with advanced filter:', error);
      throw new Error(`Failed to apply advanced filter: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
  }

  private async advancedFilterFromYahoo(filters: { [key: string]: string }, limit: number): Promise<ScreeningResult[]> {
    const tokens = (filters.f || '').split(',').map((token) => token.trim()).filter(Boolean);
    const operands: Array<Record<string, unknown>> = [
      { operator: 'EQ', operands: ['region', 'us'] },
    ];

    const cap = tokens.find((token) => token.startsWith('cap_'));
    const capRanges: Record<string, [number | null, number | null]> = {
      cap_nano: [null, 50_000_000],
      cap_micro: [50_000_000, 300_000_000],
      cap_small: [300_000_000, 2_000_000_000],
      cap_mid: [2_000_000_000, 10_000_000_000],
      cap_large: [10_000_000_000, 200_000_000_000],
      cap_mega: [200_000_000_000, null],
    };
    if (cap && capRanges[cap]) {
      const [min, max] = capRanges[cap];
      if (min != null) operands.push({ operator: 'GTE', operands: ['intradaymarketcap', min] });
      if (max != null) operands.push({ operator: 'LT', operands: ['intradaymarketcap', max] });
    }

    const session = await this.createYahooSession();
    const response = await axios.post(
      `https://query2.finance.yahoo.com/v1/finance/screener?crumb=${encodeURIComponent(session.crumb)}&lang=en-US&region=US&formatted=false&corsDomain=finance.yahoo.com`,
      {
        size: Math.min(Math.max(limit * 4, 20), 100),
        offset: 0,
        sortField: 'ticker',
        sortType: 'ASC',
        quoteType: 'EQUITY',
        query: { operator: 'AND', operands },
      },
      {
        headers: {
          'User-Agent': this.getHeaders()['User-Agent'],
          'Content-Type': 'application/json',
          Cookie: session.cookie,
          Origin: 'https://finance.yahoo.com',
          Referer: 'https://finance.yahoo.com/',
        },
        timeout: 15000,
      },
    );

    const quotes = (response.data?.finance?.result?.[0]?.quotes ?? [])
      .filter((quote: any) => ['NMS', 'NYQ', 'NGM', 'NCM', 'ASE', 'PCX'].includes(quote.exchange));
    return quotes.slice(0, limit).map((quote: any) => ({
      ticker: String(quote.symbol || ''),
      company: String(quote.longName || quote.shortName || ''),
      sector: String(quote.sector || ''),
      industry: String(quote.industry || ''),
      country: String(quote.region || 'US'),
      marketCap: this.formatMarketCap(quote.marketCap == null ? undefined : Number(quote.marketCap) / 1_000_000),
      pe: quote.trailingPE == null ? '' : String(quote.trailingPE),
      price: quote.regularMarketPrice == null ? '' : String(quote.regularMarketPrice),
      change: quote.regularMarketChangePercent == null ? '' : `${quote.regularMarketChangePercent}%`,
      volume: quote.regularMarketVolume == null ? '' : String(quote.regularMarketVolume),
    })).filter((row: ScreeningResult) => row.ticker);
  }

  private async createYahooSession(): Promise<{ cookie: string; crumb: string }> {
    const headers = { 'User-Agent': this.getHeaders()['User-Agent'] };
    const cookieResponse = await axios.get('https://fc.yahoo.com', {
      headers,
      timeout: 15000,
      maxRedirects: 5,
      validateStatus: () => true,
    });
    const setCookie = cookieResponse.headers['set-cookie'] ?? [];
    const cookie = setCookie.map((entry: string) => entry.split(';')[0]).join('; ');
    const crumbResponse = await axios.get<string>('https://query2.finance.yahoo.com/v1/test/getcrumb', {
      headers: { ...headers, Cookie: cookie },
      timeout: 15000,
      responseType: 'text',
    });
    const crumb = String(crumbResponse.data ?? '').trim();
    if (!crumb) {
      throw new Error('Yahoo did not return a crumb');
    }
    return { cookie, crumb };
  }

  private buildScreenerUrl(pattern: string, marketCap: string, geo: string): string {
    const params = new URLSearchParams({
      v: '111',
      f: `cap_${marketCap},geo_${geo},ta_pattern_${pattern}`,
      ft: '4',
    });
    return `${this.screenerUrl}?${params}`;
  }

  private parseScreenerResults(html: string): ScreeningResult[] {
    return this.parseScreenerPage(html).results;
  }

  private parseScreenerPage(html: string): { results: ScreeningResult[]; totalCount?: number; pageSize?: number } {
    const island = this.extractScreenerIsland(html);
    if (island?.data?.rows?.length) {
      return {
        results: island.data.rows
          .map((row) => this.mapScreenerRow(row))
          .filter((row) => row.ticker && row.ticker !== '-'),
        totalCount: island.data.totalCount,
        pageSize: island.data.pageSize,
      };
    }

    return { results: this.parseScreenerTable(html) };
  }

  private extractScreenerIsland(html: string): ScreenerIsland | null {
    const $ = cheerio.load(html);
    const scripts = $('script[data-ssr-props]').toArray();
    for (const script of scripts) {
      const raw = $(script).text().trim();
      if (!raw) continue;
      try {
        const parsed = JSON.parse(raw) as ScreenerIsland;
        if (parsed?.data?.rows) {
          return parsed;
        }
      } catch {
        // Try the next island if this one is unrelated or truncated.
      }
    }

    const match = html.match(/<script[^>]*data-ssr-props="[^"]*"[^>]*>([\s\S]*?)<\/script>/i);
    if (!match) {
      return null;
    }
    try {
      return JSON.parse(match[1]) as ScreenerIsland;
    } catch {
      return null;
    }
  }

  private mapScreenerRow(row: ScreenerIslandRow): ScreeningResult {
    const numbers = row.numbers ?? {};
    const pe = numbers.pe ?? numbers.PE;
    return {
      ticker: row.text?.ticker?.trim() || '',
      company: row.text?.company?.trim() || '',
      sector: row.text?.sector?.trim() || '',
      industry: row.text?.industry?.trim() || '',
      country: row.text?.country?.trim() || '',
      marketCap: this.formatMarketCap(numbers.marketCap),
      pe: pe == null ? '' : String(pe),
      price: numbers.price == null ? '' : String(numbers.price),
      change: numbers.change == null ? '' : `${numbers.change}%`,
      volume: numbers.volume == null ? '' : String(numbers.volume),
    };
  }

  private formatMarketCap(marketCapMillions?: number): string {
    if (marketCapMillions == null || Number.isNaN(marketCapMillions)) {
      return '';
    }
    if (Math.abs(marketCapMillions) >= 1000) {
      return `${(marketCapMillions / 1000).toFixed(2)}B`;
    }
    return `${marketCapMillions.toFixed(2)}M`;
  }

  private parseScreenerTable(html: string): ScreeningResult[] {
    const $ = cheerio.load(html);
    const results: ScreeningResult[] = [];
    const table = $('table.styled-table-new, table.screener_table').first();
    const rows = table.length ? table.find('tr') : $('table tr');

    rows.each((index, row) => {
      if (index === 0) return;
      const cells = $(row).find('td');
      if (cells.length >= 11) {
        const result: ScreeningResult = {
          ticker: $(cells.eq(1)).text().trim(),
          company: $(cells.eq(2)).text().trim(),
          sector: $(cells.eq(3)).text().trim(),
          industry: $(cells.eq(4)).text().trim(),
          country: $(cells.eq(5)).text().trim(),
          marketCap: $(cells.eq(6)).text().trim(),
          pe: $(cells.eq(7)).text().trim(),
          price: $(cells.eq(8)).text().trim(),
          change: $(cells.eq(9)).text().trim(),
          volume: $(cells.eq(10)).text().trim(),
        };
        if (result.ticker && result.ticker !== '-') {
          results.push(result);
        }
      }
    });

    return results;
  }

  private parseFundamentals(html: string, ticker: string): FundamentalMetrics {
    const $ = cheerio.load(html);
    const fundamentals: FundamentalMetrics = { ticker: ticker.toUpperCase() };

    $('table.snapshot-table2 tr').each((_, row) => {
      const cells = $(row).find('td');
      for (let i = 0; i < cells.length; i += 2) {
        const label = $(cells.eq(i)).text().trim();
        const value = $(cells.eq(i + 1)).text().trim();

        switch (label) {
          case 'P/E':
            fundamentals.pe = value;
            break;
          case 'Forward P/E':
            fundamentals.forwardPE = value;
            break;
          case 'PEG':
            fundamentals.peg = value;
            break;
          case 'Current Ratio':
            fundamentals.currentRatio = value;
            break;
          case 'Insider Own':
            fundamentals.insiderOwn = value;
            break;
          case 'Short Float':
            fundamentals.shortFloat = value;
            break;
          case 'Profit Margin':
            fundamentals.profitMargin = value;
            break;
          case 'Market Cap':
            fundamentals.marketCap = value;
            break;
          case 'EPS next Y':
            fundamentals.epsGrowth = value;
            break;
          case 'Sales past 5Y':
            fundamentals.salesGrowth = value;
            break;
          case 'Debt/Eq':
            fundamentals.debtToEquity = value;
            break;
          case 'P/B':
            fundamentals.priceToBook = value;
            break;
          case 'ROE':
            fundamentals.returnOnEquity = value;
            break;
          case 'RSI (14)':
            fundamentals.rsi14 = value;
            break;
          case 'SMA200':
            fundamentals.sma200 = value;
            break;
        }
      }
    });

    return fundamentals;
  }

  private parseInsiderActivity(html: string): InsiderTransaction[] {
    const $ = cheerio.load(html);
    const transactions: InsiderTransaction[] = [];
    const table = $('table').filter((_, element) => {
      const headers = $(element)
        .children('thead')
        .children('tr')
        .children('th')
        .map((__, th) => $(th).text().trim())
        .get();
      return headers.includes('Insider Trading') && headers.includes('Transaction');
    }).first();

    table.children('tbody').children('tr').add(table.children('tr')).each((_, row) => {
      const cells = $(row).children('td');
      if (cells.length < 8) {
        return;
      }

      const transaction: InsiderTransaction = {
        insider: $(cells.eq(0)).text().trim(),
        relationship: $(cells.eq(1)).text().trim(),
        date: $(cells.eq(2)).text().trim(),
        transactionType: $(cells.eq(3)).text().trim(),
        cost: $(cells.eq(4)).text().trim(),
        shares: $(cells.eq(5)).text().trim(),
        value: $(cells.eq(6)).text().trim(),
        sharesTotal: $(cells.eq(7)).text().trim() || 'N/A',
      };

      if (transaction.insider && transaction.insider !== '-') {
        transactions.push(transaction);
      }
    });

    return transactions;
  }

  parseNewsHtml(html: string, fallbackTimestamp?: string): NewsArticle[] {
    const $ = cheerio.load(`<table>${html}</table>`);
    const articles: NewsArticle[] = [];
    const anchor = fallbackTimestamp ? new Date(fallbackTimestamp) : new Date();
    let currentDate = easternCalendarDate(anchor);

    $('tr[data-news-row]').each((_, row) => {
      const timeText = $(row).find('td').first().text().trim();
      const link = $(row).find('a.tab-link-news').first();
      const headline = link.text().trim();
      const url = link.attr('href')?.trim() || '';
      const source = $(row).find('.news-link-right span').first().text().replace(/[()]/g, '').trim()
        || 'Unknown source';

      if (!headline || !url || url === '#') {
        return;
      }

      const published = this.parseNewsDate(timeText, currentDate, anchor);
      currentDate = easternCalendarDate(published);

      articles.push({
        headline,
        summary: headline,
        source,
        url,
        publishedAt: published.toISOString(),
      });
    });

    return articles;
  }

  private parseNewsDate(
    timeText: string,
    currentDate: { year: number; monthIndex: number; day: number },
    anchor: Date,
  ): Date {
    const todayTime = timeText.match(/^(\d{1,2}):(\d{2})(AM|PM)$/i);
    if (todayTime) {
      return this.easternClock(currentDate, todayTime[1], todayTime[2], todayTime[3]);
    }

    const todayLabeled = timeText.match(/^Today\s+(\d{1,2}):(\d{2})(AM|PM)$/i);
    if (todayLabeled) {
      return this.easternClock(easternCalendarDate(anchor), todayLabeled[1], todayLabeled[2], todayLabeled[3]);
    }

    const dated = timeText.match(/^([A-Za-z]{3})-(\d{1,2})-(\d{2})\s+(\d{1,2}):(\d{2})(AM|PM)$/i);
    if (dated) {
      return this.easternClock(
        { year: 2000 + Number(dated[3]), monthIndex: this.monthIndex(dated[1]), day: Number(dated[2]) },
        dated[4],
        dated[5],
        dated[6],
      );
    }

    return easternWallTimeToUtc(currentDate.year, currentDate.monthIndex, currentDate.day, 12, 0);
  }

  private easternClock(
    date: { year: number; monthIndex: number; day: number },
    hourText: string,
    minuteText: string,
    meridiem: string,
  ): Date {
    let hour = Number(hourText) % 12;
    if (meridiem.toUpperCase() === 'PM') {
      hour += 12;
    }
    return easternWallTimeToUtc(date.year, date.monthIndex, date.day, hour, Number(minuteText));
  }

  private monthIndex(month: string): number {
    return ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
      .indexOf(month.toLowerCase());
  }
}
