import { ImporterValidationError, LlmProviderError } from "./errors.js";
import { redactSampleRows, type RedactSampleOptions, type RedactedSample } from "./redact.js";
import { validateProfile, type InstitutionProfile } from "./schema.js";

export interface LlmCompletionRequest {
  systemPrompt: string;
  userPrompt: string;
}

export interface LlmProvider {
  readonly name: string;
  completeJson(request: LlmCompletionRequest): Promise<string>;
}

export interface OllamaProviderOptions {
  baseUrl?: string;
  model?: string;
  fetchImpl?: typeof fetch;
}

/** Local-by-default Ollama provider calling `/api/chat` over native Node 22 `fetch`. */
export class OllamaProvider implements LlmProvider {
  readonly name = "ollama";
  readonly baseUrl: string;
  readonly model: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: OllamaProviderOptions = {}) {
    this.baseUrl = (options.baseUrl ?? process.env.OLLAMA_URL ?? "http://127.0.0.1:11434").replace(
      /\/+$/,
      "",
    );
    this.model = options.model ?? process.env.OLLAMA_MODEL ?? "llama3.2";
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  async completeJson(request: LlmCompletionRequest): Promise<string> {
    const response = await this.fetchImpl(`${this.baseUrl}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: this.model,
        stream: false,
        format: "json",
        messages: [
          { role: "system", content: request.systemPrompt },
          { role: "user", content: request.userPrompt },
        ],
      }),
    });

    if (!response.ok) {
      throw new LlmProviderError(`Ollama request failed with HTTP ${response.status}`);
    }

    const payload = (await response.json()) as {
      message?: { content?: unknown };
    };
    const content = payload.message?.content;
    if (typeof content !== "string" || content.trim().length === 0) {
      throw new LlmProviderError("Ollama returned an empty response");
    }
    return content;
  }
}

export interface AnthropicProviderOptions {
  apiKey: string;
  model?: string;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
}

/** Optional Anthropic Messages API provider (used only when explicitly enabled). */
export class AnthropicProvider implements LlmProvider {
  readonly name = "anthropic";
  readonly model: string;
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: AnthropicProviderOptions) {
    if (!options.apiKey || options.apiKey.trim().length === 0) {
      throw new LlmProviderError("AnthropicProvider requires a non-empty ANTHROPIC_API_KEY");
    }
    this.apiKey = options.apiKey;
    this.model = options.model ?? process.env.ANTHROPIC_MODEL ?? "claude-3-5-haiku-latest";
    this.baseUrl = (options.baseUrl ?? "https://api.anthropic.com").replace(/\/+$/, "");
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  async completeJson(request: LlmCompletionRequest): Promise<string> {
    const response = await this.fetchImpl(`${this.baseUrl}/v1/messages`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": this.apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: this.model,
        max_tokens: 1024,
        system: request.systemPrompt,
        messages: [{ role: "user", content: request.userPrompt }],
      }),
    });

    if (!response.ok) {
      throw new LlmProviderError(`Anthropic request failed with HTTP ${response.status}`);
    }

    const payload = (await response.json()) as {
      content?: Array<{ type?: string; text?: string }>;
    };
    const textBlock = payload.content?.find((item) => item.type === "text" && item.text);
    if (!textBlock?.text) {
      throw new LlmProviderError("Anthropic returned an empty response");
    }
    return textBlock.text;
  }
}

/** Deterministic mock LLM provider for unit tests (never performs network I/O). */
export class MockLlmProvider implements LlmProvider {
  readonly name = "mock";
  readonly calls: LlmCompletionRequest[] = [];
  private readonly responses: string[];

  constructor(responses: ReadonlyArray<string>) {
    this.responses = [...responses];
  }

  async completeJson(request: LlmCompletionRequest): Promise<string> {
    this.calls.push(request);
    const next = this.responses.shift();
    if (next === undefined) {
      throw new LlmProviderError("MockLlmProvider has no remaining queued responses");
    }
    return next;
  }
}

export function createDefaultLlmProvider(
  env: Record<string, string | undefined> = process.env,
): LlmProvider {
  if (env["LLM_PROVIDER"] === "anthropic") {
    const apiKey = env["ANTHROPIC_API_KEY"];
    if (!apiKey) {
      throw new LlmProviderError(
        "LLM_PROVIDER is set to 'anthropic' but ANTHROPIC_API_KEY is not configured",
      );
    }
    return new AnthropicProvider({
      apiKey,
      model: env["ANTHROPIC_MODEL"],
    });
  }

  return new OllamaProvider({
    baseUrl: env["OLLAMA_URL"] ?? "http://127.0.0.1:11434",
    model: env["OLLAMA_MODEL"],
  });
}

export function stripJsonCodeFence(raw: string): string {
  const trimmed = raw.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  return fenced && fenced[1] !== undefined ? fenced[1].trim() : trimmed;
}

export function buildProfileDiscoveryPrompt(sample: RedactedSample): LlmCompletionRequest {
  const systemPrompt = [
    "You are a file-format mapper for a Canadian financial planning tool.",
    "Never perform arithmetic or parse transaction totals.",
    "Return ONLY valid JSON matching InstitutionProfileSchema with keys:",
    'id (kebab-case string), version (1), institutionName (string), format ("csv" | "ofx"),',
    'accountType ("chequing" | "savings" | "TFSA" | "RRSP" | "FHSA" | "nonRegistered" | "creditCard"),',
    'dateFormat ("YYYY-MM-DD" | "MM/DD/YYYY" | "DD/MM/YYYY" | "YYYY/MM/DD" | "YYYYMMDD"),',
    'amountConvention ("signed" | "debitCredit"), invertSign (boolean),',
    "columnMapping ({ date, description, amount?, debit?, credit?, balance? }),",
    'transferRules ([{ pattern, matchType: "contains" | "regex" }]),',
    'dividendRules ([{ pattern, matchType: "contains" | "regex" }]).',
  ].join(" ");

  const userPrompt = [
    `Detected file format: ${sample.format}`,
    "Redacted file sample:",
    sample.redactedPayload,
  ].join("\n\n");

  return { systemPrompt, userPrompt };
}

export interface ProposeProfileResult {
  profile: InstitutionProfile;
  redactedSample: RedactedSample;
  redactedPromptPreview: string;
}

/**
 * Redact sample rows, ask the pluggable LlmProvider to propose an InstitutionProfile,
 * and validate the proposed JSON with Zod without saving anything.
 */
export async function proposeProfile(
  rawContent: string,
  provider: LlmProvider,
  options: RedactSampleOptions = {},
): Promise<ProposeProfileResult> {
  const redactedSample = redactSampleRows(rawContent, options);
  const request = buildProfileDiscoveryPrompt(redactedSample);
  const rawJson = await provider.completeJson(request);

  let parsedUnknown: unknown;
  try {
    parsedUnknown = JSON.parse(stripJsonCodeFence(rawJson));
  } catch {
    throw new ImporterValidationError("LLM returned invalid JSON for institution profile", [
      { path: "response", message: "Unable to parse JSON" },
    ]);
  }

  const profile = validateProfile(parsedUnknown);
  return {
    profile,
    redactedSample,
    redactedPromptPreview: request.userPrompt,
  };
}
