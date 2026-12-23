#!/usr/bin/env node

import { readFile } from 'node:fs/promises';
import { FinvizAdapter } from '../dist/adapters/finviz.js';
import { articleMentionsCompany, companyAliases } from '../dist/newsRelevance.js';
import { countMentionedTickers } from '../dist/tickerExtract.js';

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

const newsHtml = await readFile(new URL('./fixtures/finviz-news.html', import.meta.url), 'utf8');
const articles = new FinvizAdapter().parseNewsHtml(newsHtml, '2026-12-23T07:58:41.000Z');

const barrons = articles.find((article) => article.headline.includes("Citi's Stock Picks"));
const anthropic = articles.find((article) => article.headline.includes('Anthropic'));
assert(barrons?.publishedAt === '2026-12-22T22:53:00.000Z', `Barron's timestamp was ${barrons?.publishedAt}`);
assert(anthropic?.publishedAt === '2026-12-22T20:39:00.000Z', `Anthropic timestamp was ${anthropic?.publishedAt}`);

const metaAliases = companyAliases('META', 'Meta Platforms Inc');
const amznAliases = companyAliases('AMZN', 'Amazon.com Inc');
const metaRelevant = articles.filter((article) => articleMentionsCompany(article.headline, 'META', metaAliases, article.summary));
const amznRelevant = articles.filter((article) => articleMentionsCompany(article.headline, 'AMZN', amznAliases, article.summary));

assert(metaRelevant.some((article) => article.headline.includes('Meta')), 'META filter dropped a Meta headline');
assert(!metaRelevant.some((article) => article.headline.includes('Anthropic')), 'META filter kept an unrelated Anthropic headline');
assert(!metaRelevant.some((article) => article.headline.includes('McDermott')), 'META filter kept an unrelated McDermott headline');
assert(amznRelevant.some((article) => article.headline.includes('Amazon')), 'AMZN filter dropped an Amazon headline');
assert(amznRelevant.some((article) => article.headline.includes('AMZN')), 'AMZN filter dropped an AMZN headline');
assert(!amznRelevant.some((article) => article.headline.includes('McDermott')), 'AMZN filter kept an unrelated McDermott headline');
assert(!amznRelevant.some((article) => article.headline.includes('Anthropic')), 'AMZN filter kept an unrelated Anthropic headline');

const known = new Set(['NVDA', 'TSLA', 'AI', 'META']);
const counts = countMentionedTickers('AI is everywhere. US EPS beat. NVDA and $TSLA look strong. YOLO DD CEO ETF IPO ATH.', known);
assert(counts.NVDA === 1, `NVDA count was ${counts.NVDA}`);
assert(counts.TSLA === 1, `TSLA count was ${counts.TSLA}`);
assert(!counts.AI, 'bare AI was counted');
assert(!counts.US, 'bare US was counted');
assert(!counts.EPS, 'bare EPS was counted');
assert(!counts.CEO, 'bare CEO was counted');
assert(!counts.YOLO, 'bare YOLO was counted');

console.error('Extraction fixtures passed');
