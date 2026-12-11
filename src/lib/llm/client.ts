import {
  buildQualificationPrompt,
  PROMPT_VERSION,
  QualificationOutput,
  QualificationOutputSchema,
  QualificationPromptInput,
} from './schema';
import { detectCustomFormulaRequest, runRulesOnlyFallback } from './rules-fallback';

export interface QualificationResult {
  output: QualificationOutput;
  model: string;
  promptVersion: string;
  latencyMs: number;
  usedFallback: boolean;
  needsManualReview: boolean;
}

export interface LLMProviderAdapter {
  readonly modelName: string;
  completeJson(prompt: string, timeoutMs: number): Promise<string>;
}

class GeminiAdapter implements LLMProviderAdapter {
  readonly modelName: string;
  private apiKey: string;

  constructor(apiKey: string, modelName = process.env.GEMINI_MODEL || 'gemini-3.1-flash-lite') {
    this.apiKey = apiKey;
    this.modelName = modelName;
  }

  async completeJson(prompt: string, timeoutMs: number): Promise<string> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${this.modelName}:generateContent?key=${this.apiKey}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0,
            responseMimeType: 'application/json',
          },
        }),
      });
      if (!res.ok) {
        throw new Error(`Gemini HTTP ${res.status}`);
      }
      const data = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      return data.candidates?.[0]?.content?.parts?.[0]?.text || '';
    } finally {
      clearTimeout(timer);
    }
  }
}

class OllamaAdapter implements LLMProviderAdapter {
  readonly modelName: string;
  private baseUrl: string;

  constructor(
    baseUrl = process.env.OLLAMA_BASE_URL || 'http://localhost:11434',
    modelName = process.env.OLLAMA_MODEL || 'llama3.2:3b'
  ) {
    this.baseUrl = baseUrl;
    this.modelName = modelName;
  }

  async completeJson(prompt: string, timeoutMs: number): Promise<string> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(`${this.baseUrl}/api/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          model: this.modelName,
          prompt,
          format: 'json',
          stream: false,
          options: { temperature: 0 },
        }),
      });
      if (!res.ok) {
        throw new Error(`Ollama HTTP ${res.status}`);
      }
      const data = (await res.json()) as { response?: string };
      return data.response || '';
    } finally {
      clearTimeout(timer);
    }
  }
}

/** Deterministic local mock provider when no external LLM key is configured */
export class MockLLMAdapter implements LLMProviderAdapter {
  readonly modelName = 'mock-deterministic-v1';
  private input: QualificationPromptInput;
  private websiteReachable: boolean;

  constructor(input: QualificationPromptInput, websiteReachable: boolean) {
    this.input = input;
    this.websiteReachable = websiteReachable;
  }

  async completeJson(): Promise<string> {
    const fallback = runRulesOnlyFallback(this.input, this.websiteReachable);
    const wantsCustom = detectCustomFormulaRequest(this.input.message);
    const confidence = wantsCustom ? 0.92 : fallback.icp_fit === 'high' ? 0.88 : 0.76;
    return JSON.stringify({
      ...fallback,
      summary: `Evaluated ${this.input.brandName || 'brand'} (${fallback.brand_stage}) with ${fallback.icp_fit} ICP fit.`,
      confidence,
    });
  }
}

export function resolveProvider(
  input: QualificationPromptInput,
  websiteReachable: boolean
): LLMProviderAdapter {
  const provider = (process.env.LLM_PROVIDER || 'mock').toLowerCase();
  if (provider === 'gemini' && process.env.GEMINI_API_KEY) {
    return new GeminiAdapter(process.env.GEMINI_API_KEY);
  }
  if (provider === 'ollama') {
    return new OllamaAdapter();
  }
  return new MockLLMAdapter(input, websiteReachable);
}

function stripJsonFence(raw: string): string {
  return raw
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
}

/**
 * Qualifies a lead via LLM with:
 * - PII redaction & delimiter prompt-injection guard
 * - Zod schema validation
 * - 1 automatic retry on bad JSON/schema
 * - Deterministic rules-only fallback on repeated failure or timeout
 */
export async function qualifyLeadWithLLM(
  input: QualificationPromptInput,
  options?: {
    websiteReachable?: boolean;
    adapter?: LLMProviderAdapter;
    timeoutMs?: number;
  }
): Promise<QualificationResult> {
  const websiteReachable = options?.websiteReachable ?? false;
  const timeoutMs = options?.timeoutMs ?? 15000;
  const adapter = options?.adapter ?? resolveProvider(input, websiteReachable);
  const prompt = buildQualificationPrompt(input);
  const started = Date.now();

  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const rawText = await adapter.completeJson(
        attempt === 1
          ? prompt
          : `${prompt}\n\nIMPORTANT: Your previous output failed schema validation. Return ONLY valid JSON matching the exact schema.`,
        timeoutMs
      );
      const parsedJson = JSON.parse(stripJsonFence(rawText));
      const validated = QualificationOutputSchema.parse(parsedJson);
      return {
        output: validated,
        model: adapter.modelName,
        promptVersion: PROMPT_VERSION,
        latencyMs: Date.now() - started,
        usedFallback: false,
        needsManualReview: false,
      };
    } catch {
      // retry once on attempt 1, fall back on attempt 2
    }
  }

  return {
    output: runRulesOnlyFallback(input, websiteReachable),
    model: `${adapter.modelName}:rules-fallback`,
    promptVersion: PROMPT_VERSION,
    latencyMs: Date.now() - started,
    usedFallback: true,
    needsManualReview: true,
  };
}
