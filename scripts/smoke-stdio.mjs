#!/usr/bin/env node

import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const serverPath = process.argv[2]
  ? path.resolve(process.argv[2])
  : path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../dist/server.js');

const expectedWithoutKeys = [
  'screen_stocks_advanced_filters',
  'get_fundamental_stock_metrics',
  'compare_stock_valuations',
  'calculate_financial_health_score',
  'analyze_insider_activity',
  'get_put_call_ratio',
  'comprehensive_stock_analysis',
  'analyze_news_and_market_context',
];

const client = new Client({ name: 'trading-mcp-smoke', version: '1.0.0' });
const transport = new StdioClientTransport({
  command: process.execPath,
  args: [serverPath],
  env: {
    ...process.env,
    OPENAI_API_KEY: '',
    REDDIT_CLIENT_ID: '',
    REDDIT_CLIENT_SECRET: '',
    REDDIT_USERNAME: '',
    REDDIT_PASSWORD: '',
  },
  stderr: 'pipe',
});

try {
  await client.connect(transport);
  const { tools } = await client.listTools();
  const names = tools.map((tool) => tool.name).sort();
  const expected = [...expectedWithoutKeys].sort();

  if (names.join(',') !== expected.join(',')) {
    console.error('Unexpected tool list without API keys.');
    console.error('Expected:', expected);
    console.error('Received:', names);
    process.exitCode = 1;
  } else {
    console.error(`Listed ${names.length} tools over stdio: ${names.join(', ')}`);
  }
} finally {
  await client.close();
}

const { FinvizAdapter } = await import('../dist/adapters/finviz.js');
const fixture = await import('node:fs/promises').then((fs) =>
  fs.readFile(new URL('./fixtures/finviz-screener.html', import.meta.url), 'utf8')
);
const parsed = new FinvizAdapter().parseScreenerPage(fixture);
if (!parsed.results?.[0] || parsed.results[0].ticker !== 'A' || parsed.results[0].marketCap !== '51.88B') {
  console.error('Screener SSR parser fixture failed:', parsed);
  process.exitCode = 1;
} else {
  console.error('Screener SSR parser fixture passed');
}
