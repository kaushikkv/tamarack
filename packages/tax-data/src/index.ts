export { NoTaxDataError, TaxDataValidationError } from "./errors.js";
export { loadTaxData, type LoadTaxDataOptions } from "./loader.js";
export {
  buildRegistry,
  createTaxRulesProvider,
  type TaxRulesProvider,
  type TaxRulesProviderOptions,
} from "./resolver.js";
export {
  BracketSchema,
  BracketsArraySchema,
  HealthPremiumTierSchema,
  IndexationStrategySchema,
  IndexedValueSchema,
  SurtaxConfigSchema,
  TaxDataFileSchema,
  VerifiedOnSchema,
  parseTaxDataFile,
  type HealthPremiumTier,
  type IndexationStrategy,
  type IndexedValue,
  type ParseTaxDataOptions,
  type ResolvedBracket,
  type ResolvedHealthPremiumTier,
  type ResolvedSurtaxConfig,
  type ResolvedTaxRules,
  type SurtaxConfig,
  type TaxBracket,
  type TaxDataFile,
  type TaxDataRegistry,
  type TaxDataWarning,
} from "./schema.js";
