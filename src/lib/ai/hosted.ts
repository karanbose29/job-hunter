import "server-only";
import { engineName } from "./providers";

/**
 * Job Hunter's own AI key: candidates prepare applications with no setup and Job Hunter pays.
 * Off unless HOSTED_AI_ENABLED is 1 and HOSTED_GEMINI_API_KEY is set. The key must belong to a
 * paid Google project: on the free tier Google may use what is sent, and the pages tell
 * candidates it does not. Spending is limited in the database (hosted_claim_run).
 */
export const HOSTED = { provider: "gemini", model: "gemini-3.5-flash-lite" } as const;
export const hostedEngineName = engineName(HOSTED.provider, HOSTED.model);

export const hostedKey = () => process.env.HOSTED_GEMINI_API_KEY?.trim() || null;
export const hostedEnabled = () => process.env.HOSTED_AI_ENABLED === "1" && hostedKey() !== null;
