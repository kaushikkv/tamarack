import { z } from "zod";
import { ImporterValidationError } from "./errors.js";
import { normalizeDescription, type TransactionKind } from "./executor.js";
import { stripJsonCodeFence, type LlmCompletionRequest, type LlmProvider } from "./llm.js";
import { redactText } from "./redact.js";
import {
  validateCategorizationRule,
  type CategorizationRule,
  type CategorizationRuleInput,
} from "./schema.js";

export interface CategorizableTransaction {
  normalizedDescription: string;
  kind?: TransactionKind;
}

/**
 * Deterministically match a transaction against sorted categorization rules (rules first, no LLM).
 * Returns `null` when no rule matches (except explicit transfer/dividend kinds when no rule matches).
 */
export function categorizeByRules(
  transaction: CategorizableTransaction,
  rulesInput: ReadonlyArray<CategorizationRuleInput>,
): string | null {
  const validated = rulesInput.map(validateCategorizationRule);
  const sorted = [...validated].sort((a, b) => b.priority - a.priority);
  const desc = normalizeDescription(transaction.normalizedDescription);

  for (const rule of sorted) {
    if (rule.matchType === "keyword") {
      if (desc.includes(rule.pattern.trim().toUpperCase())) {
        return rule.category;
      }
    } else {
      const re = new RegExp(rule.pattern, "i");
      if (re.test(desc)) {
        return rule.category;
      }
    }
  }

  if (transaction.kind === "transfer") {
    return "transfer";
  }
  if (transaction.kind === "dividend") {
    return "investment_income";
  }

  return null;
}

export const LlmCategorySuggestionSchema = z.object({
  merchantPattern: z.string().min(1),
  category: z.string().min(1),
});

export type LlmCategorySuggestion = z.output<typeof LlmCategorySuggestionSchema>;

const LlmCategoryResponseSchema = z.object({
  suggestions: z.array(LlmCategorySuggestionSchema),
});

export interface ProposeCategoriesOptions {
  allowedCategories?: ReadonlyArray<string>;
  knownNames?: ReadonlyArray<string>;
}

export interface ProposeCategoriesResult {
  suggestions: LlmCategorySuggestion[];
  redactedDescriptions: string[];
  redactedPromptPreview: string;
}

export function buildCategorizationPrompt(
  redactedDescriptions: ReadonlyArray<string>,
  allowedCategories?: ReadonlyArray<string>,
): LlmCompletionRequest {
  const categoryList =
    allowedCategories && allowedCategories.length > 0
      ? allowedCategories.join(", ")
      : "housing, groceries, dining, utilities, transport, travel, insurance, healthcare, entertainment, shopping, transfer, investment_income, income, other";

  const systemPrompt = [
    "You classify redacted Canadian merchant descriptions into spending/income categories.",
    "Never perform arithmetic. Return ONLY JSON of shape:",
    '{ "suggestions": [{ "merchantPattern": "<UPPERCASE KEYWORD>", "category": "<category>" }] }.',
    `Allowed categories: ${categoryList}.`,
  ].join(" ");

  const userPrompt = [
    "Unmatched redacted merchant descriptions:",
    ...redactedDescriptions.map((d, idx) => `${idx + 1}. ${d}`),
  ].join("\n");

  return { systemPrompt, userPrompt };
}

/**
 * Redact unmatched merchant strings (no dates or amounts) and ask the pluggable LlmProvider
 * for reusable merchant keyword -> category suggestions.
 */
export async function proposeCategoriesWithLlm(
  unmatchedDescriptions: ReadonlyArray<string>,
  provider: LlmProvider,
  options: ProposeCategoriesOptions = {},
): Promise<ProposeCategoriesResult> {
  const redactedSet = new Set<string>();
  for (const raw of unmatchedDescriptions) {
    const normalized = normalizeDescription(raw);
    if (normalized.length > 0) {
      const redacted = redactText(normalized, options.knownNames).text;
      redactedSet.add(redacted);
    }
  }

  const redactedDescriptions = [...redactedSet];
  if (redactedDescriptions.length === 0) {
    return {
      suggestions: [],
      redactedDescriptions: [],
      redactedPromptPreview: "",
    };
  }

  const request = buildCategorizationPrompt(redactedDescriptions, options.allowedCategories);
  const rawResponse = await provider.completeJson(request);

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(stripJsonCodeFence(rawResponse));
  } catch {
    throw new ImporterValidationError("LLM returned invalid JSON for category suggestions", [
      { path: "response", message: "Unable to parse JSON" },
    ]);
  }

  const validated = LlmCategoryResponseSchema.safeParse(parsedJson);
  if (!validated.success) {
    throw new ImporterValidationError(
      "LLM category suggestions failed schema validation",
      validated.error.issues.map((issue) => ({
        path: issue.path.join("."),
        message: issue.message,
      })),
    );
  }

  return {
    suggestions: validated.data.suggestions.map((s) => ({
      merchantPattern: normalizeDescription(s.merchantPattern),
      category: s.category.trim(),
    })),
    redactedDescriptions,
    redactedPromptPreview: request.userPrompt,
  };
}

/** Convert approved LLM category suggestions into deterministic keyword CategorizationRules. */
export function suggestionsToRules(
  suggestions: ReadonlyArray<LlmCategorySuggestion>,
  priority = 0,
): CategorizationRule[] {
  return suggestions.map((s, idx) => {
    const slug = s.merchantPattern
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");
    return validateCategorizationRule({
      id: `llm-rule-${slug || idx}`,
      pattern: normalizeDescription(s.merchantPattern),
      matchType: "keyword",
      category: s.category.trim(),
      priority,
      source: "llm",
    });
  });
}
