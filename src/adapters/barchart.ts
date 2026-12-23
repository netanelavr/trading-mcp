import axios from 'axios';
import { PutCallRatioAnalysis, PutCallRatioData } from '../types/index.js';

interface FinvizOptionContract {
  type?: string;
  exDate?: number;
  lastVolume?: number;
  openInterest?: number;
}

interface FinvizOptionsPayload {
  expiries?: string[];
  currentExpiry?: string;
  lastClose?: number;
  options?: FinvizOptionContract[];
}

export class BarchartAdapter {
  private readonly maxExpirations = 8;

  async getPutCallRatio(ticker: string): Promise<PutCallRatioAnalysis> {
    const symbol = ticker.toUpperCase();
    try {
      return await this.getFromFinviz(symbol);
    } catch (finvizError) {
      try {
        return await this.getFromYahoo(symbol);
      } catch (yahooError) {
        const finvizMessage = finvizError instanceof Error ? finvizError.message : 'Unknown Finviz error';
        const yahooMessage = yahooError instanceof Error ? yahooError.message : 'Unknown Yahoo error';
        throw new Error(`Failed to get put/call ratio for ${symbol}. Finviz: ${finvizMessage}. Yahoo: ${yahooMessage}`);
      }
    }
  }

  private async getFromFinviz(ticker: string): Promise<PutCallRatioAnalysis> {
    const first = await this.fetchFinvizOptions(ticker);
    const today = new Date().toISOString().slice(0, 10);
    const expiries = (first.expiries ?? []).filter((expiry) => expiry >= today).slice(0, this.maxExpirations);
    if (expiries.length === 0) {
      throw new Error('Finviz options page did not list expirations');
    }

    const ratiosByDate: PutCallRatioData[] = [];
    for (const expiry of expiries) {
      const payload = expiry === first.currentExpiry ? first : await this.fetchFinvizOptions(ticker, expiry);
      const row = this.summarizeContracts(payload.options ?? [], expiry);
      if (row) {
        ratiosByDate.push(row);
      }
    }

    return this.buildAnalysis(ticker, first.lastClose, ratiosByDate, 'Finviz options chain');
  }

  private async fetchFinvizOptions(ticker: string, expiry?: string): Promise<FinvizOptionsPayload> {
    const params = new URLSearchParams({ t: ticker, ty: 'oc' });
    if (expiry) {
      params.set('e', expiry);
    }
    const url = `https://finviz.com/stock?${params}`;
    const response = await axios.get<string>(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml',
      },
      timeout: 15000,
      responseType: 'text',
    });

    const html = response.data;
    const match = html.match(/<script id="route-init-data" type="application\/json">([\s\S]*?)<\/script>/);
    if (!match) {
      throw new Error('Finviz options page did not include route-init-data');
    }
    return JSON.parse(match[1]) as FinvizOptionsPayload;
  }

  private async getFromYahoo(ticker: string): Promise<PutCallRatioAnalysis> {
    const session = await this.createYahooSession();
    const first = await this.fetchYahooOptions(ticker, session);
    const expirations = (first.expirationDates ?? []).slice(0, this.maxExpirations);
    if (expirations.length === 0) {
      throw new Error('Yahoo did not list option expirations');
    }

    const ratiosByDate: PutCallRatioData[] = [];
    for (const expiration of expirations) {
      const payload = expiration === first.expirationDates?.[0]
        ? first
        : await this.fetchYahooOptions(ticker, session, expiration);
      const chain = payload.options?.[0];
      if (!chain) continue;
      const expiry = new Date(expiration * 1000).toISOString().slice(0, 10);
      const row = this.summarizeYahooChain(chain.puts ?? [], chain.calls ?? [], expiry);
      if (row) {
        ratiosByDate.push(row);
      }
    }

    return this.buildAnalysis(ticker, first.quote?.regularMarketPrice, ratiosByDate, 'Yahoo Finance options chain');
  }

  private async createYahooSession(): Promise<{ cookie: string; crumb: string }> {
    const headers = {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    };
    const cookieResponse = await axios.get('https://fc.yahoo.com', {
      headers,
      timeout: 15000,
      maxRedirects: 5,
      validateStatus: () => true,
    });
    const setCookie = cookieResponse.headers['set-cookie'] ?? [];
    const cookie = setCookie.map((entry) => entry.split(';')[0]).join('; ');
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

  private async fetchYahooOptions(
    ticker: string,
    session: { cookie: string; crumb: string },
    expiration?: number,
  ): Promise<{
    expirationDates?: number[];
    quote?: { regularMarketPrice?: number };
    options?: Array<{ puts?: Array<{ volume?: number; openInterest?: number }>; calls?: Array<{ volume?: number; openInterest?: number }> }>;
  }> {
    const params = new URLSearchParams({ crumb: session.crumb });
    if (expiration) {
      params.set('date', String(expiration));
    }
    const response = await axios.get(`https://query2.finance.yahoo.com/v7/finance/options/${encodeURIComponent(ticker)}?${params}`, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        Cookie: session.cookie,
      },
      timeout: 15000,
    });
    const result = response.data?.optionChain?.result?.[0];
    if (!result) {
      throw new Error('Yahoo options response was empty');
    }
    return result;
  }

  private summarizeContracts(contracts: FinvizOptionContract[], expiry: string): PutCallRatioData | null {
    let putVolume = 0;
    let callVolume = 0;
    let putOpenInterest = 0;
    let callOpenInterest = 0;

    for (const contract of contracts) {
      const volume = Number(contract.lastVolume) || 0;
      const openInterest = Number(contract.openInterest) || 0;
      if (contract.type === 'put') {
        putVolume += volume;
        putOpenInterest += openInterest;
      } else if (contract.type === 'call') {
        callVolume += volume;
        callOpenInterest += openInterest;
      }
    }

    if (putVolume === 0 && callVolume === 0 && putOpenInterest === 0 && callOpenInterest === 0) {
      return null;
    }

    return {
      expirationDate: expiry,
      putVolume,
      callVolume,
      putCallVolumeRatio: callVolume > 0 ? putVolume / callVolume : 0,
      putOpenInterest,
      callOpenInterest,
      putCallOIRatio: callOpenInterest > 0 ? putOpenInterest / callOpenInterest : 0,
      totalVolume: putVolume + callVolume,
      totalOpenInterest: putOpenInterest + callOpenInterest,
    };
  }

  private summarizeYahooChain(
    puts: Array<{ volume?: number; openInterest?: number }>,
    calls: Array<{ volume?: number; openInterest?: number }>,
    expiry: string,
  ): PutCallRatioData | null {
    const sum = (rows: Array<{ volume?: number; openInterest?: number }>, key: 'volume' | 'openInterest') =>
      rows.reduce((total, row) => total + (Number(row[key]) || 0), 0);

    return this.summarizeContracts(
      [
        ...puts.map((row) => ({ type: 'put', lastVolume: row.volume, openInterest: row.openInterest })),
        ...calls.map((row) => ({ type: 'call', lastVolume: row.volume, openInterest: row.openInterest })),
      ],
      expiry,
    );
  }

  private buildAnalysis(
    ticker: string,
    currentPrice: number | undefined,
    ratiosByDate: PutCallRatioData[],
    source: string,
  ): PutCallRatioAnalysis {
    const totals = ratiosByDate.reduce(
      (acc, row) => ({
        putVolume: acc.putVolume + row.putVolume,
        callVolume: acc.callVolume + row.callVolume,
        putOI: acc.putOI + row.putOpenInterest,
        callOI: acc.callOI + row.callOpenInterest,
      }),
      { putVolume: 0, callVolume: 0, putOI: 0, callOI: 0 },
    );

    const volumeRatio = totals.callVolume > 0 ? totals.putVolume / totals.callVolume : 0;
    const oiRatio = totals.callOI > 0 ? totals.putOI / totals.callOI : 0;
    const analysis = this.analyzePutCallSentiment(volumeRatio, oiRatio, ratiosByDate);
    analysis.keyInsights.unshift(`Put/call figures were calculated from the ${source}`);

    const hasData = totals.putVolume > 0 || totals.callVolume > 0 || totals.putOI > 0 || totals.callOI > 0;
    return {
      ticker,
      currentPrice: currentPrice == null ? undefined : String(currentPrice),
      overallPutCallVolumeRatio: volumeRatio,
      overallPutCallOIRatio: oiRatio,
      totalPutVolume: totals.putVolume,
      totalCallVolume: totals.callVolume,
      totalPutOI: totals.putOI,
      totalCallOI: totals.callOI,
      ratiosByDate,
      analysis,
      validationResult: hasData
        ? { isValid: true, warnings: [] }
        : { isValid: false, warnings: ['No put/call data found'] },
    };
  }

  private analyzePutCallSentiment(volumeRatio: number, oiRatio: number, ratiosByDate: PutCallRatioData[]) {
    let sentiment: 'bullish' | 'bearish' | 'neutral' = 'neutral';
    const keyInsights: string[] = [];
    let interpretation = '';

    if (volumeRatio > 1.2) {
      sentiment = 'bearish';
      interpretation = 'High put/call volume ratio suggests bearish sentiment';
      keyInsights.push(`High put/call volume ratio of ${volumeRatio.toFixed(2)} indicates heavy put buying`);
    } else if (volumeRatio < 0.8) {
      sentiment = 'bullish';
      interpretation = 'Low put/call volume ratio suggests bullish sentiment';
      keyInsights.push(`Low put/call volume ratio of ${volumeRatio.toFixed(2)} indicates heavy call buying`);
    } else {
      interpretation = 'Put/call volume ratio is within normal range';
      keyInsights.push(`Put/call volume ratio of ${volumeRatio.toFixed(2)} suggests neutral sentiment`);
    }

    if (oiRatio > 1.5) {
      keyInsights.push(`High put/call OI ratio of ${oiRatio.toFixed(2)} suggests hedging activity`);
    } else if (oiRatio > 0 && oiRatio < 0.5) {
      keyInsights.push(`Low put/call OI ratio of ${oiRatio.toFixed(2)} suggests bullish positioning`);
    }

    if (ratiosByDate.length >= 3) {
      const recentRatios = ratiosByDate.slice(0, 3).map((row) => row.putCallVolumeRatio);
      const isIncreasing = recentRatios.every((ratio, i) => i === 0 || ratio >= recentRatios[i - 1]);
      const isDecreasing = recentRatios.every((ratio, i) => i === 0 || ratio <= recentRatios[i - 1]);
      if (isIncreasing) keyInsights.push('Put/call ratios are increasing across recent expiration dates');
      else if (isDecreasing) keyInsights.push('Put/call ratios are decreasing across recent expiration dates');
    }

    return { sentiment, interpretation, keyInsights };
  }
}
