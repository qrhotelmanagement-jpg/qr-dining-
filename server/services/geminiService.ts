import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import { GoogleGenAI, Type } from '@google/genai';

export interface SalesAiInsightsInput {
  restaurantName: string;
  range: 'daily' | 'weekly' | 'monthly' | 'yearly';
  from?: string;
  to?: string;
  question?: string;
  report: {
    summary: {
      totalOrders: number;
      collectedRevenue: number;
      refundedAmount: number;
      pendingAmount: number;
      paidOrdersCount: number;
      unpaidOrdersCount: number;
      cashCollected: number;
      upiCollected: number;
    };
    timeSeries: { date: string; revenue: number; orders: number }[];
    bestDishes: { name: string; total_qty: number; paid_revenue: number }[];
    leastDishes: { name: string; total_qty: number; paid_revenue: number }[];
    categorySales: { category: string; total_qty: number; paid_revenue: number }[];
    tableSales: { table_name: string; order_count: number; paid_revenue: number }[];
  };
}

export interface SalesAiInsightsResult {
  generatedAt: string;
  model: string;
  executiveReview: string;
  salesPrediction: {
    horizonLabel: string;
    projectedRevenueMin: number;
    projectedRevenueMax: number;
    projectedOrders: number;
    confidenceLevel: 'Low' | 'Medium' | 'High';
    expectedPeakNote: string;
    forecastBasis: string;
  };
  keyInsights: {
    title: string;
    detail: string;
    tone: 'positive' | 'warning' | 'opportunity';
  }[];
  menuActions: {
    target: string;
    recommendation: string;
    expectedImpact: string;
  }[];
  nextSteps: string[];
  questionAnswer: string;
}

export class GeminiServiceError extends Error {
  status: number;
  constructor(message: string, status = 500) {
    super(message);
    this.name = 'GeminiServiceError';
    this.status = status;
  }
}

const PRIMARY_GEMINI_MODEL = cleanEnvValue(process.env.GEMINI_MODEL) || 'gemini-4-hydrogen';
const FALLBACK_GEMINI_MODEL = 'gemini-3.5-flash-lite';

let cachedKey = '';
let cachedClient: GoogleGenAI | null = null;

function cleanEnvValue(raw?: string): string {
  if (!raw) return '';
  return raw.trim().replace(/^['"]|['"]$/g, '').trim();
}

function readLocalGeminiKeyFallback(): string {
  try {
    const localEnvPath = path.resolve(process.cwd(), '.env');
    if (fs.existsSync(localEnvPath)) {
      const parsed = dotenv.parse(fs.readFileSync(localEnvPath));
      return cleanEnvValue(parsed.GEMINI_API_KEY);
    }
  } catch {
    // ignore local .env read errors in serverless environments
  }
  return '';
}

function getGeminiClient(): GoogleGenAI {
  const apiKey = cleanEnvValue(process.env.GEMINI_API_KEY) || readLocalGeminiKeyFallback();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    const message =
      process.env.VERCEL === '1'
        ? 'GEMINI_API_KEY is missing on Vercel. Add GEMINI_API_KEY in Vercel → Project Settings → Environment Variables (Production & Preview), then redeploy.'
        : 'Gemini API key is not configured on the server. Add GEMINI_API_KEY in Settings > Secrets.';
    throw new GeminiServiceError(message, 503);
  }

  if (!cachedClient || cachedKey !== apiKey) {
    cachedKey = apiKey;
    cachedClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }

  return cachedClient;
}

function getHttpStatusFromError(err: unknown): number {
  if (err && typeof err === 'object') {
    const record = err as Record<string, unknown>;
    if (typeof record.status === 'number') return record.status;
    if (typeof record.code === 'number') return record.code;
  }
  const msg = err instanceof Error ? err.message : String(err);
  if (/403|PERMISSION_DENIED/i.test(msg)) return 403;
  if (/400|API_KEY_INVALID|INVALID_ARGUMENT/i.test(msg)) return 400;
  if (/429|RESOURCE_EXHAUSTED/i.test(msg)) return 429;
  if (/404|NOT_FOUND/i.test(msg)) return 404;
  return 500;
}

function mapGeminiError(err: unknown): GeminiServiceError {
  if (err instanceof GeminiServiceError) return err;

  const status = getHttpStatusFromError(err);
  const rawMessage = err instanceof Error ? err.message : 'Failed to generate AI sales insights.';

  if (status === 400 || status === 403) {
    return new GeminiServiceError(
      'Gemini API key was rejected or lacks permission. Please verify GEMINI_API_KEY in Settings > Secrets (or your hosting environment variables).',
      status
    );
  }
  if (status === 429) {
    return new GeminiServiceError(
      'Gemini API rate limit or quota reached. Please wait a moment and try again, or check your API billing tier.',
      429
    );
  }
  if (status === 404) {
    return new GeminiServiceError(
      `Configured Gemini model (${PRIMARY_GEMINI_MODEL}) was not found or is unavailable.`,
      404
    );
  }

  return new GeminiServiceError(rawMessage, status >= 400 && status < 600 ? status : 500);
}

function isRetryableStatus(status: number): boolean {
  return status === 500 || status === 502 || status === 503 || status === 504;
}

function getHorizonLabel(range: SalesAiInsightsInput['range']): string {
  switch (range) {
    case 'daily':
      return 'Next Day Forecast';
    case 'weekly':
      return 'Next 7 Days Forecast';
    case 'monthly':
      return 'Next 30 Days Forecast';
    case 'yearly':
      return 'Next Quarter Forecast';
  }
}

export async function generateSalesAiInsights(
  input: SalesAiInsightsInput
): Promise<SalesAiInsightsResult> {
  const ai = getGeminiClient();

  const horizonLabel = getHorizonLabel(input.range);
  const periodLabel = input.from
    ? `Custom range ${input.from} to ${input.to || 'today'}`
    : `${input.range} view`;

  const payload = {
    restaurantName: input.restaurantName,
    period: periodLabel,
    targetForecastHorizon: horizonLabel,
    currency: 'INR',
    question: input.question?.trim() || null,
    metrics: input.report,
  };

  const systemInstruction = [
    'You are a senior restaurant revenue and operations analyst for an Indian dining restaurant.',
    'Review the provided POS sales analytics JSON strictly and accurately using INR figures.',
    'Do not invent historical sales numbers that are not present in the input.',
    'For salesPrediction, project realistic INR revenue bounds (projectedRevenueMin <= projectedRevenueMax) and integer projectedOrders for the targetForecastHorizon based strictly on observed daily trends, average order value, and paid vs pending orders.',
    'If totalOrders is 0 or very sparse (under 3 orders), set confidenceLevel to "Low", keep projections conservative (0 if no orders exist), and explain in forecastBasis what data is needed for stronger forecasting.',
    'Keep executiveReview concise (2-4 sentences), insights sharp and practical (3-4 items), menuActions focused on actual bestDishes/leastDishes/categorySales (2-4 items), and nextSteps actionable (3-4 short bullets).',
    'If question is provided, answer it directly and clearly in questionAnswer referencing actual figures from metrics; if no question is provided, leave questionAnswer as an empty string.',
  ].join(' ');

  const candidateModels =
    PRIMARY_GEMINI_MODEL === FALLBACK_GEMINI_MODEL
      ? [PRIMARY_GEMINI_MODEL]
      : [PRIMARY_GEMINI_MODEL, FALLBACK_GEMINI_MODEL];

  let lastError: unknown;
  for (const activeModel of candidateModels) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const response = await ai.models.generateContent({
          model: activeModel,
          contents: JSON.stringify(payload),
          config: {
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              executiveReview: {
                type: Type.STRING,
                description: 'Concise 2-4 sentence executive summary of current sales performance.',
              },
              salesPrediction: {
                type: Type.OBJECT,
                properties: {
                  horizonLabel: { type: Type.STRING },
                  projectedRevenueMin: { type: Type.NUMBER },
                  projectedRevenueMax: { type: Type.NUMBER },
                  projectedOrders: { type: Type.INTEGER },
                  confidenceLevel: { type: Type.STRING, enum: ['Low', 'Medium', 'High'] },
                  expectedPeakNote: { type: Type.STRING },
                  forecastBasis: { type: Type.STRING },
                },
                required: [
                  'horizonLabel',
                  'projectedRevenueMin',
                  'projectedRevenueMax',
                  'projectedOrders',
                  'confidenceLevel',
                  'expectedPeakNote',
                  'forecastBasis',
                ],
              },
              keyInsights: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    title: { type: Type.STRING },
                    detail: { type: Type.STRING },
                    tone: { type: Type.STRING, enum: ['positive', 'warning', 'opportunity'] },
                  },
                  required: ['title', 'detail', 'tone'],
                },
              },
              menuActions: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    target: { type: Type.STRING },
                    recommendation: { type: Type.STRING },
                    expectedImpact: { type: Type.STRING },
                  },
                  required: ['target', 'recommendation', 'expectedImpact'],
                },
              },
              nextSteps: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              questionAnswer: {
                type: Type.STRING,
              },
            },
            required: [
              'executiveReview',
              'salesPrediction',
              'keyInsights',
              'menuActions',
              'nextSteps',
              'questionAnswer',
            ],
          },
        },
      });

      const rawText = (response.text || '').trim();
      if (!rawText) {
        throw new GeminiServiceError('Gemini returned an empty response. Please try again.', 502);
      }

      const parsed = JSON.parse(rawText) as Omit<SalesAiInsightsResult, 'generatedAt' | 'model'>;
      const minRev = Math.max(0, Number(parsed.salesPrediction?.projectedRevenueMin || 0));
      const maxRev = Math.max(minRev, Number(parsed.salesPrediction?.projectedRevenueMax || minRev));

      return {
        generatedAt: new Date().toISOString(),
        model: activeModel,
        executiveReview: String(parsed.executiveReview || ''),
        salesPrediction: {
          horizonLabel: String(parsed.salesPrediction?.horizonLabel || horizonLabel),
          projectedRevenueMin: Math.round(minRev * 100) / 100,
          projectedRevenueMax: Math.round(maxRev * 100) / 100,
          projectedOrders: Math.max(0, Math.round(Number(parsed.salesPrediction?.projectedOrders || 0))),
          confidenceLevel:
            parsed.salesPrediction?.confidenceLevel === 'High' ||
            parsed.salesPrediction?.confidenceLevel === 'Medium'
              ? parsed.salesPrediction.confidenceLevel
              : 'Low',
          expectedPeakNote: String(parsed.salesPrediction?.expectedPeakNote || ''),
          forecastBasis: String(parsed.salesPrediction?.forecastBasis || ''),
        },
        keyInsights: Array.isArray(parsed.keyInsights) ? parsed.keyInsights.slice(0, 5) : [],
        menuActions: Array.isArray(parsed.menuActions) ? parsed.menuActions.slice(0, 5) : [],
        nextSteps: Array.isArray(parsed.nextSteps) ? parsed.nextSteps.slice(0, 5) : [],
        questionAnswer: String(parsed.questionAnswer || ''),
      };
      } catch (err) {
        lastError = err;
        const status = getHttpStatusFromError(err);
        if (attempt < 1 && isRetryableStatus(status)) {
          await new Promise((resolve) => setTimeout(resolve, 400));
          continue;
        }
        if ((status === 404 || isRetryableStatus(status)) && activeModel !== candidateModels[candidateModels.length - 1]) {
          break;
        }
        throw mapGeminiError(err);
      }
    }
  }

  throw mapGeminiError(lastError);
}
