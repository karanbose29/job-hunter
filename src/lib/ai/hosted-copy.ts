import type { Provider } from "./providers";

/** Job Hunter's AI: the provider and model chosen on /admin (app_settings, migration 20261230100000_hosted_provider.sql). */
export type HostedEngine = { provider: Provider; model: string };

export const HOSTED_DEFAULT: HostedEngine = { provider: "gemini", model: "gemini-3.5-flash-lite" };

/** OpenRouter model ids start with the maker: "google/gemini-3.5-flash-lite". */
const MAKERS: Record<string, string> = {
  google: "Google", anthropic: "Anthropic", openai: "OpenAI", "meta-llama": "Meta", mistralai: "Mistral AI",
  deepseek: "DeepSeek", qwen: "Alibaba", "x-ai": "xAI", cohere: "Cohere", microsoft: "Microsoft", amazon: "Amazon", nvidia: "NVIDIA",
};
export function openRouterMaker(model: string): string {
  const prefix = model.split("/")[0]?.toLowerCase() ?? "";
  return MAKERS[prefix] ?? (prefix || "the company that runs the model");
}

export type HostedCopy = {
  /** "Google's Gemini": what candidates agree to. */
  name: string;
  /** "Google": who receives what we send, as in "we send Google your facts". */
  to: string;
  /** What the provider's paid terms let it do with what we send. */
  terms: string;
  /** Where it may be processed. */
  where: string;
};

/**
 * The words every page uses for Job Hunter's AI. Each provider's line follows its published terms
 * for paid API use; review them whenever a provider's terms change.
 */
export function hostedCopy(e: HostedEngine): HostedCopy {
  switch (e.provider) {
    case "gemini":
      return {
        name: "Google's Gemini", to: "Google",
        terms: "We use Google's paid service. Under its terms Google does not use what we send, or the drafts, to improve its products, and keeps logs for a limited time to detect misuse.",
        where: "Google may process them outside India.",
      };
    case "openai":
      return {
        name: "OpenAI's GPT", to: "OpenAI",
        terms: "We use OpenAI's paid API. Under its terms OpenAI does not use what we send, or the drafts, to train its models, and keeps them for a limited time to detect misuse.",
        where: "OpenAI may process them outside India.",
      };
    case "anthropic":
      return {
        name: "Anthropic's Claude", to: "Anthropic",
        terms: "We use Anthropic's paid API. Under its commercial terms Anthropic does not use what we send, or the drafts, to train its models, and keeps them for a limited time to detect misuse.",
        where: "Anthropic may process them outside India.",
      };
    case "openrouter": {
      const maker = openRouterMaker(e.model);
      return {
        name: `${maker}'s model through OpenRouter`, to: `OpenRouter, which passes it to ${maker}`,
        terms: `We use OpenRouter's paid service, set to use only companies that do not train on what we send. OpenRouter passes it to ${maker}, which runs the model, and both keep it only as their terms allow.`,
        where: `OpenRouter and ${maker} may process them outside India.`,
      };
    }
  }
}
