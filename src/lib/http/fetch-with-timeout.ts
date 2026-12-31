const DEFAULT_TIMEOUT_MS = 15_000

/** `fetch` that gives up, so one hung API cannot use up a whole cron run. */
export function fetchWithTimeout(
  input: string | URL,
  init: RequestInit = {},
  timeoutMs = DEFAULT_TIMEOUT_MS
): Promise<Response> {
  return fetch(input, { ...init, signal: AbortSignal.timeout(timeoutMs) })
}
