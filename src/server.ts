#!/usr/bin/env node

import { McpServer } from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import * as z from 'zod/v4';

import { advancedStockFilter } from './tools/screening.js';
import { getFundamentalMetrics, analyzeValuationMetrics, calculateFinancialHealthScore } from './tools/fundamentals.js';
import { analyzeInsiderActivity } from './tools/insider.js';
import { analyzeRedditSentiment, getTrendingTickers } from './tools/social.js';
import { analyzeNewsAndMarketContext } from './tools/news.js';
import { getPutCallRatio } from './tools/options.js';
import { comprehensiveStockAnalysis } from './tools/comprehensive.js';
import { isRedditConfigured, isOpenAIConfigured } from './config.js';

function createServer(): McpServer {
  const server = new McpServer({
    name: 'trading-mcp',
    version: '1.0.0',
  });

  server.registerTool(
    'screen_stocks_advanced_filters',
    {
      description: 'Comprehensive stock screening using Finviz filters that supports technical patterns, fundamental criteria, and multi-parameter filtering. Use this when you need to find stocks matching specific investment criteria like channel down patterns, profitable companies, or large-cap stocks. The tool returns a ranked list of stocks with key metrics including market cap, P/E ratios, and current prices. Supports complex filter combinations for advanced screening strategies using Finviz format parameters.',
      inputSchema: z.object({
        filters: z.record(z.string(), z.string()).optional().describe('Advanced filter parameters using Finviz format. Use "f" for basic filters including technical patterns (comma-separated), "o" for ordering. Technical patterns should use ta_pattern_* format (e.g., ta_pattern_channeldown). Example: {"f": "cap_large,fa_pe_profitable,geo_usa,ta_pattern_channeldown", "o": "marketcap"}'),
        limit: z.number().optional().describe('Maximum number of results to return'),
      }),
    },
    async (args) => advancedStockFilter(args)
  );

  server.registerTool(
    'get_fundamental_stock_metrics',
    {
      description: 'Comprehensive fundamental analysis tool that retrieves detailed financial metrics including P/E ratios, PEG, ROE, debt ratios, growth rates, and profitability margins. Use this when conducting deep fundamental analysis of individual stocks for investment decisions or valuation assessments. The tool returns complete financial data with key ratios, growth metrics, and profitability indicators. Supports selective metric retrieval for targeted analysis.',
      inputSchema: z.object({
        ticker: z.string().describe('Stock ticker symbol'),
        metrics: z.array(z.string()).optional().describe('Specific metrics to retrieve (optional, returns all if not specified)'),
      }),
    },
    async (args) => getFundamentalMetrics(args)
  );

  server.registerTool(
    'compare_stock_valuations',
    {
      description: 'Relative valuation analysis tool that compares key valuation metrics across multiple stocks to identify undervalued or overvalued opportunities. Use this when performing peer analysis, sector comparisons, or evaluating multiple investment candidates side-by-side. The tool returns a comparative analysis with P/E, PEG, Price-to-Book ratios and highlights relative value opportunities. Essential for making informed investment decisions based on relative attractiveness.',
      inputSchema: z.object({
        tickers: z.array(z.string()).describe('Array of stock ticker symbols to compare'),
        metrics: z.array(z.string()).optional().describe('Valuation metrics to compare'),
      }),
    },
    async (args) => analyzeValuationMetrics(args)
  );

  server.registerTool(
    'calculate_financial_health_score',
    {
      description: 'Financial health analysis tool that calculates a comprehensive score based on profitability, liquidity, leverage, efficiency, and growth metrics. Use this when evaluating the overall financial strength of a company for investment decisions, risk assessment, or portfolio screening. Returns a weighted health score (0-100) with detailed breakdowns of each category, component analysis, and actionable insights. Allows custom weighting of different financial factors to match your investment strategy.',
      inputSchema: z.object({
        ticker: z.string().describe('Stock ticker symbol'),
        weights: z.object({
          profitability: z.number().optional(),
          liquidity: z.number().optional(),
          leverage: z.number().optional(),
          efficiency: z.number().optional(),
          growth: z.number().optional(),
        }).optional().describe('Custom weights for different health factors'),
      }),
    },
    async (args) => calculateFinancialHealthScore(args)
  );

  server.registerTool(
    'analyze_insider_activity',
    {
      description: 'Comprehensive insider trading analysis tool that monitors recent transactions and analyzes sentiment patterns. Retrieves buy/sell activity by executives, directors, and major shareholders, then evaluates trading patterns to determine overall insider confidence (bullish, bearish, neutral). Returns detailed transaction history with sentiment analysis, confidence scores, and key insights about insider motivation. Essential for identifying stocks with strong insider support or potential red flags.',
      inputSchema: z.object({
        ticker: z.string().describe('Stock ticker symbol'),
        limit: z.number().optional().describe('Maximum number of transactions to return for display'),
        transaction_types: z.array(z.string()).optional().describe('Filter by transaction types (buy, sell, etc.)'),
        analysis_period: z.number().optional().describe('Analysis period in days for sentiment calculation'),
        min_transaction_value: z.number().optional().describe('Minimum transaction value to include in sentiment analysis'),
      }),
    },
    async (args) => analyzeInsiderActivity(args)
  );

  server.registerTool(
    'get_put_call_ratio',
    {
      description: 'Options market analysis tool that retrieves put/call ratio data from Barchart to assess market sentiment and options flow. Use this when analyzing options market sentiment, detecting potential market reversals, or understanding institutional hedging activity. The tool returns comprehensive put/call ratios for different expiration dates, volume and open interest data, and AI-powered sentiment analysis. Higher put/call ratios typically indicate bearish sentiment, while lower ratios suggest bullish sentiment. Essential for options traders and investors looking to gauge market sentiment.',
      inputSchema: z.object({
        ticker: z.string().describe('Stock ticker symbol'),
      }),
    },
    async (args) => getPutCallRatio(args)
  );

  server.registerTool(
    'comprehensive_stock_analysis',
    {
      description: 'Ultimate comprehensive stock analysis tool that combines multiple analyses in parallel to provide a complete investment evaluation. Executes fundamental metrics, financial health scoring, insider trading analysis, put/call ratio analysis, and when configured, news analysis and Reddit sentiment analysis. Use this when you need a complete overview of a stock across all analysis dimensions for investment decision-making. Returns a formatted report with all analysis results, key insights, and investment summary.',
      inputSchema: z.object({
        ticker: z.string().describe('Stock ticker symbol to analyze'),
      }),
    },
    async (args) => comprehensiveStockAnalysis(args)
  );

  if (isRedditConfigured()) {
    server.registerTool(
      'discover_trending_stocks',
      {
        description: 'Social momentum detection tool that identifies stocks gaining significant attention and discussion volume across Reddit investing communities. Use this when looking for emerging investment opportunities, detecting viral stock movements, or identifying potential meme stock candidates before they peak. The tool returns ranked lists of trending tickers with mention frequency, sentiment indicators, and community engagement metrics. Perfect for staying ahead of retail investor trends and social media-driven market movements.',
        inputSchema: z.object({
          subreddits: z.array(z.string()).optional().describe('Subreddits to analyze for trending tickers'),
          limit: z.number().optional().describe('Maximum number of trending tickers to return'),
        }),
      },
      async (args) => getTrendingTickers(args)
    );
  }

  if (isOpenAIConfigured()) {
    server.registerTool(
      'analyze_news_and_market_context',
      {
        description: 'Comprehensive news and market analysis tool that combines recent news sentiment analysis, market impact assessment, and broader sector context analysis. Use this when researching current events affecting a stock, evaluating news-driven price movements, or understanding how individual stocks fit into current market trends. Returns analyzed articles with sentiment scores, impact predictions, sector performance analysis, and macroeconomic context. Essential for making informed investment decisions based on current market conditions.',
        inputSchema: z.object({
          ticker: z.string().describe('Stock ticker symbol'),
          days_back: z.number().optional().describe('Number of days to look back for news'),
          max_articles: z.number().optional().describe('Maximum number of articles to analyze'),
          include_sentiment: z.boolean().optional().describe('Include sentiment analysis for each article'),
          sector: z.string().optional().describe('Stock sector for enhanced context analysis (optional)'),
          news_items: z.array(z.string()).optional().describe('Specific news headlines or summaries to analyze for market impact (optional)'),
        }),
      },
      async (args) => analyzeNewsAndMarketContext(args)
    );
  }

  if (isRedditConfigured() && isOpenAIConfigured()) {
    server.registerTool(
      'analyze_reddit_sentiment',
      {
        description: 'Comprehensive Reddit sentiment analysis tool that searches for stock discussions across multiple investing subreddits and uses AI to analyze retail investor sentiment. Combines Reddit post search, optional comment extraction, and advanced sentiment classification to gauge community opinion and engagement. Use this when assessing retail investor sentiment, detecting sentiment shifts, or validating investment decisions against community consensus. Returns posts, sentiment analysis with confidence scores, key themes, and community engagement metrics.',
        inputSchema: z.object({
          ticker: z.string().describe('Stock ticker symbol'),
          subreddits: z.array(z.string()).optional().describe('Subreddits to search for discussions'),
          time_filter: z.enum(['hour', 'day', 'week', 'month', 'year']).optional().describe('Time period to search within'),
          limit: z.number().optional().describe('Maximum number of posts to retrieve'),
          sort: z.enum(['relevance', 'hot', 'top', 'new']).optional().describe('Sort order for results'),
          max_posts_for_sentiment: z.number().optional().describe('Maximum number of posts to use for sentiment analysis'),
          include_comments: z.boolean().optional().describe('Whether to include comments from a specific post'),
          post_id_for_comments: z.string().optional().describe('Specific post ID to retrieve comments from (optional)'),
          comment_limit: z.number().optional().describe('Maximum number of comments to retrieve if include_comments is true'),
        }),
      },
      async (args) => analyzeRedditSentiment(args)
    );
  }

  return server;
}

const handle = serveStdio(createServer);

console.error('Trading MCP Server starting...');
console.error(`Reddit configured: ${isRedditConfigured()}`);
console.error(`OpenAI configured: ${isOpenAIConfigured()}`);
console.error('Trading MCP Server running on stdio');

process.on('SIGINT', () => {
  console.error('Trading MCP Server shutting down...');
  void handle.close();
});

process.on('SIGTERM', () => {
  console.error('Trading MCP Server shutting down...');
  void handle.close();
});
