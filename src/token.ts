import type { ProviderConfig } from './config.js';
import { CredentialsTimeoutError, isTransientStatus, VercelTokenError } from './errors.js';

const VERCEL_CODE_PATTERN = /^[a-z][a-z0-9_]{0,63}$/;
const OIDC_TOKEN_ERROR_NAME = 'VercelOidcTokenError';
const OIDC_TOKEN_UNAVAILABLE = 'oidc_token_unavailable';
// Messages from @vercel/oidc when the OIDC token is missing or local configuration prevents a refresh.
// @vercel/oidc prepends its missing-header message to refresh errors, so markers match the refresh error itself.
const MISSING_OIDC_TOKEN_MESSAGES = [
  'No project specified',
  'project.json not found',
  'Unable to find project root directory',
  'have you linked your project',
  're-link',
  'No authentication found',
  'Vercel OIDC token file is empty',
  'Invalid token.',
  'Token refresh only supported',
  'Unable to find user data directory',
];

export async function mintResourceToken(config: ProviderConfig, timeoutMs: number): Promise<string> {
  let token: unknown;
  try {
    token = await withTimeout(timeoutMs, () => config.getIntegrationToken(config.resource));
  } catch (error) {
    throw error instanceof CredentialsTimeoutError ? error : toVercelTokenError(error);
  }
  if (typeof token !== 'string' || token === '') throw new VercelTokenError();
  return token;
}

async function withTimeout<T>(timeoutMs: number, start: () => Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new CredentialsTimeoutError(false)), timeoutMs);
    });
    return await Promise.race([timeout, Promise.resolve().then(start)]);
  } finally {
    clearTimeout(timer);
  }
}

function toVercelTokenError(error: unknown): VercelTokenError {
  const { name, message, status, code } = (
    typeof error === 'object' && error !== null ? error : {}
  ) as Record<string, unknown>;
  if (name === OIDC_TOKEN_ERROR_NAME) {
    return isMissingOidcToken(message)
      ? new VercelTokenError(undefined, OIDC_TOKEN_UNAVAILABLE, false)
      : new VercelTokenError(undefined, undefined, true);
  }
  const httpStatus = safeStatus(status);
  return new VercelTokenError(httpStatus, safeVercelCode(code), isRetryableMintFailure(httpStatus, error));
}

function isMissingOidcToken(message: unknown): boolean {
  return typeof message === 'string' && MISSING_OIDC_TOKEN_MESSAGES.some((marker) => message.includes(marker));
}

function isRetryableMintFailure(status: number | undefined, error: unknown): boolean {
  return status === undefined ? error instanceof TypeError : isTransientStatus(status);
}

function safeStatus(status: unknown): number | undefined {
  return Number.isInteger(status) && (status as number) >= 100 && (status as number) <= 599 ? (status as number) : undefined;
}

function safeVercelCode(code: unknown): string | undefined {
  return typeof code === 'string' && VERCEL_CODE_PATTERN.test(code) ? code : undefined;
}
