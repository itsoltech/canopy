import { InvalidError } from "../errors.ts";

// Public, fixed errors only. Never include a provider response or credential.
export class PoolNetworkError extends InvalidError {}
