export const HOLOSOL_MAINNET_RPC = 'https://holosol.xyz/rpc';
export const HOLOSOL_X402_VERSION = 2;
export const HOLOSOL_PAYMENT_REQUIRED_HEADER = 'PAYMENT-REQUIRED';
export const HOLOSOL_PAYMENT_SIGNATURE_HEADER = 'PAYMENT-SIGNATURE';
export const HOLOSOL_PAYMENT_RESPONSE_HEADER = 'PAYMENT-RESPONSE';

/**
 * Default mainnet x402 v2 facilitators offering 0 SOL gas settlement on Solana
 * via `extra.feePayer` (PayAI, Kobaru, Ultravioleta).
 */
export const HOLOSOL_PREFERRED_FACILITATORS = [
  'https://facilitator.payai.network',
  'https://facilitator.kobaru.io',
  'https://facilitator.ultravioletadao.xyz',
] as const;

export type HolosolPaymentRequirements = Readonly<{
  scheme: string;
  network: string;
  amount: string;
  asset: string;
  payTo: string;
  maxTimeoutSeconds: number;
  extra?: Readonly<Record<string, unknown>>;
}>;

export type HolosolPaymentResource = Readonly<{
  url: string;
  description?: string;
  mimeType?: string;
  serviceName?: string;
  tags?: readonly string[];
}>;

export type HolosolPaymentRequired = Readonly<{
  x402Version: number;
  error?: string;
  resource?: HolosolPaymentResource;
  accepts: readonly HolosolPaymentRequirements[];
  extensions?: Readonly<Record<string, unknown>>;
}>;

export type HolosolPaymentPayload = Readonly<{
  x402Version: number;
  resource?: HolosolPaymentResource;
  accepted: HolosolPaymentRequirements;
  payload: Readonly<Record<string, unknown>>;
  extensions?: Readonly<Record<string, unknown>>;
}>;

export type HolosolPaymentResponse = Readonly<{
  success: boolean;
  transaction?: string;
  network?: string;
  payer?: string;
  creditsCharged?: number;
  creditsRemaining?: number;
  sessionToken?: string;
  errorReason?: string;
}>;

export type HolosolPaymentMetrics = Readonly<{
  execUs: number;
  actualCredits: number;
  creditsRemaining?: number;
}>;

export type HolosolPaymentPayHandler = (
  required: HolosolPaymentRequired,
  selectedRequirement: HolosolPaymentRequirements,
) => Promise<HolosolPaymentPayload> | HolosolPaymentPayload;

export type HolosolRequirementSelectorOptions = Readonly<{
  /** Ordered facilitator URLs or substrings to prefer (defaults to PayAI, Kobaru, Ultravioleta) */
  preferredFacilitators?: readonly string[];
  /** Optional CAIP-2 network allowlist (e.g. `['solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp']`) */
  preferredNetworks?: readonly string[];
  /** Optional scheme allowlist (e.g. `['exact', 'batch-settlement']`) */
  preferredSchemes?: readonly string[];
  /** Prefer 0 SOL gas rails that advertise `extra.feePayer` (defaults to `true`) */
  preferGasless?: boolean;
  /** Optional hard cap on atomic `amount` accepted before invoking `payHandler` */
  maxAmount?: bigint | number | string;
}>;

export type HolosolX402Config = HolosolRequirementSelectorOptions &
  Readonly<{
    /** Optional funded session token reused via `Authorization: Bearer <token>` */
    sessionToken?: string;
    /** Optional dApp identifier attached as `?app=<appId>` when not already present */
    appId?: string;
    /** Async callback invoked on HTTP 402 to produce a signed x402 v2 `PAYMENT-SIGNATURE` payload */
    payHandler?: HolosolPaymentPayHandler;
    /** Optional hook fired whenever HTTP 402 is received and decoded */
    onPaymentRequired?: (
      required: HolosolPaymentRequired,
      selectedRequirement: HolosolPaymentRequirements,
    ) => void;
    /** Optional hook fired whenever `PAYMENT-RESPONSE` is returned */
    onPaymentResponse?: (
      response: HolosolPaymentResponse,
      metrics: HolosolPaymentMetrics,
    ) => void;
  }>;

export type HolosolX402FetchOptions = HolosolX402Config &
  Readonly<{
    /** Underlying fetch implementation (defaults to `globalThis.fetch`) */
    baseFetch?: typeof globalThis.fetch;
  }>;

function bytesToBase64(bytes: Uint8Array): string {
  if (typeof globalThis.btoa === 'function') {
    let binary = '';
    for (let i = 0; i < bytes.length; i += 1) {
      binary += String.fromCharCode(bytes[i]);
    }
    return globalThis.btoa(binary);
  }
  return Buffer.from(bytes).toString('base64');
}

function base64ToBytes(encoded: string): Uint8Array {
  const normalized = encoded.trim().replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized.padEnd(
    normalized.length + ((4 - (normalized.length % 4)) % 4),
    '=',
  );
  if (typeof globalThis.atob === 'function') {
    const binary = globalThis.atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  }
  return new Uint8Array(Buffer.from(padded, 'base64'));
}

export function encodeHolosolBase64Json(value: unknown): string {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  return bytesToBase64(bytes);
}

export function decodeHolosolBase64Json<T>(encoded: string): T {
  const json = new TextDecoder().decode(base64ToBytes(encoded));
  return JSON.parse(json) as T;
}

function getFacilitatorUrl(req: HolosolPaymentRequirements): string {
  const facilitator = req.extra?.facilitator;
  return typeof facilitator === 'string' ? facilitator.toLowerCase() : '';
}

function hasGaslessFeePayer(req: HolosolPaymentRequirements): boolean {
  const feePayer = req.extra?.feePayer;
  return typeof feePayer === 'string' && feePayer.length > 0;
}

function scoreRequirement(
  req: HolosolPaymentRequirements,
  preferredFacilitators: readonly string[],
  preferGasless: boolean,
): number {
  let score = 0;
  if (preferGasless && hasGaslessFeePayer(req)) {
    score += 1000;
  }
  const facilitator = getFacilitatorUrl(req);
  if (facilitator) {
    const idx = preferredFacilitators.findIndex(f =>
      facilitator.includes(f.toLowerCase()),
    );
    if (idx !== -1) {
      score += 500 - idx * 50;
    }
  }
  if (req.scheme === 'exact') {
    score += 25;
  }
  return score;
}

/**
 * Picks the best x402 v2 payment requirement from `PAYMENT-REQUIRED.accepts[]`,
 * preferring 0 SOL gas PayAI / Kobaru / Ultravioleta facilitator rails by default.
 */
export function selectHolosolPaymentRequirement(
  required: HolosolPaymentRequired,
  options: HolosolRequirementSelectorOptions = {},
): HolosolPaymentRequirements {
  const {
    maxAmount,
    preferGasless = true,
    preferredFacilitators = HOLOSOL_PREFERRED_FACILITATORS,
    preferredNetworks,
    preferredSchemes,
  } = options;

  let candidates = [...required.accepts];
  if (candidates.length === 0) {
    throw new Error(
      'Holosol x402 PAYMENT-REQUIRED contains no accepts entries',
    );
  }

  if (preferredNetworks && preferredNetworks.length > 0) {
    const networkMatches = candidates.filter(req =>
      preferredNetworks.includes(req.network),
    );
    if (networkMatches.length > 0) {
      candidates = networkMatches;
    }
  }

  if (preferredSchemes && preferredSchemes.length > 0) {
    const schemeMatches = candidates.filter(req =>
      preferredSchemes.includes(req.scheme),
    );
    if (schemeMatches.length > 0) {
      candidates = schemeMatches;
    }
  }

  candidates.sort(
    (a, b) =>
      scoreRequirement(b, preferredFacilitators, preferGasless) -
      scoreRequirement(a, preferredFacilitators, preferGasless),
  );

  const selected = candidates[0];
  if (maxAmount !== undefined) {
    const maxAtomic = BigInt(maxAmount);
    const reqAtomic = BigInt(selected.amount);
    if (reqAtomic > maxAtomic) {
      throw new Error(
        `Holosol x402 payment amount ${reqAtomic.toString()} exceeds configured maxAmount ${maxAtomic.toString()}`,
      );
    }
  }

  return selected;
}

function attachAppId(
  input: RequestInfo | URL,
  appId?: string,
): RequestInfo | URL {
  if (!appId) {
    return input;
  }
  if (typeof input === 'string') {
    try {
      const parsed = new URL(input);
      if (!parsed.searchParams.has('app')) {
        parsed.searchParams.set('app', appId);
      }
      return parsed.toString();
    } catch {
      return input;
    }
  }
  if (input instanceof URL) {
    const parsed = new URL(input.toString());
    if (!parsed.searchParams.has('app')) {
      parsed.searchParams.set('app', appId);
    }
    return parsed;
  }
  return input;
}

function hasAuthHeader(headers: Headers): boolean {
  return headers.has('authorization') || headers.has('x-api-key');
}

/**
 * Creates a drop-in `fetch` wrapper supporting Holosol x402 v2 SuperRPC:
 * - Reuses funded `sessionToken` via `Authorization: Bearer <token>`
 * - Intercepts HTTP `402 PAYMENT-REQUIRED`, selects a 0 SOL gas PayAI/Kobaru/Ultravioleta rail,
 *   invokes `payHandler`, and retries automatically with `PAYMENT-SIGNATURE`
 * - Caches any new `sessionToken` returned in `PAYMENT-RESPONSE` for subsequent calls
 */
export function createHolosolX402Fetch(
  options: HolosolX402FetchOptions = {},
): typeof globalThis.fetch {
  const {
    appId,
    baseFetch,
    maxAmount,
    onPaymentRequired,
    onPaymentResponse,
    payHandler,
    preferGasless,
    preferredFacilitators,
    preferredNetworks,
    preferredSchemes,
  } = options;

  let sessionToken = options.sessionToken;
  const rawFetch = baseFetch ?? globalThis.fetch.bind(globalThis);

  const wrappedFetch = async (
    input: RequestInfo | URL,
    init?: RequestInit,
  ): Promise<Response> => {
    const targetInput = attachAppId(input, appId);

    const buildHeaders = (
      extraHeaders?: Readonly<Record<string, string>>,
      useCachedSession = true,
    ): Headers => {
      const headers = new Headers(
        input instanceof Request ? input.headers : undefined,
      );
      if (init?.headers) {
        new Headers(init.headers).forEach((value, key) => {
          headers.set(key, value);
        });
      }
      if (useCachedSession && sessionToken && !hasAuthHeader(headers)) {
        headers.set('authorization', `Bearer ${sessionToken}`);
      }
      if (extraHeaders) {
        for (const [key, value] of Object.entries(extraHeaders)) {
          headers.set(key, value);
        }
      }
      return headers;
    };

    let response = await rawFetch(targetInput, {
      ...init,
      headers: buildHeaders(),
    });

    if (response.status === 402 && payHandler) {
      const paymentRequiredHeader = response.headers.get(
        HOLOSOL_PAYMENT_REQUIRED_HEADER,
      );
      if (paymentRequiredHeader) {
        const required = decodeHolosolBase64Json<HolosolPaymentRequired>(
          paymentRequiredHeader,
        );
        const selectedRequirement = selectHolosolPaymentRequirement(required, {
          maxAmount,
          preferGasless,
          preferredFacilitators,
          preferredNetworks,
          preferredSchemes,
        });
        onPaymentRequired?.(required, selectedRequirement);
        const paymentPayload = await payHandler(required, selectedRequirement);
        const encodedSignature = encodeHolosolBase64Json(paymentPayload);

        // Clear any expired session token before retrying with a fresh PAYMENT-SIGNATURE.
        sessionToken = undefined;
        response = await rawFetch(targetInput, {
          ...init,
          headers: buildHeaders(
            {
              [HOLOSOL_PAYMENT_SIGNATURE_HEADER]: encodedSignature,
            },
            false,
          ),
        });
      }
    }

    const sessionHeader = response.headers.get('x-holosol-session');
    if (sessionHeader && sessionHeader.trim().length > 0) {
      sessionToken = sessionHeader.trim();
    }

    const paymentResponseHeader = response.headers.get(
      HOLOSOL_PAYMENT_RESPONSE_HEADER,
    );
    if (paymentResponseHeader) {
      const decoded = decodeHolosolBase64Json<HolosolPaymentResponse>(
        paymentResponseHeader,
      );
      if (
        typeof decoded.sessionToken === 'string' &&
        decoded.sessionToken.length > 0
      ) {
        sessionToken = decoded.sessionToken;
      }
      if (onPaymentResponse) {
        const execUs = Number(response.headers.get('x-holosol-exec-us') ?? '0');
        const actualCredits = Number(
          response.headers.get('x-holosol-credits-charged') ??
            response.headers.get('x-holosol-actual-credits') ??
            '0',
        );
        const remainingRaw = response.headers.get(
          'x-holosol-credits-remaining',
        );
        const creditsRemaining =
          remainingRaw !== null
            ? Number(remainingRaw)
            : decoded.creditsRemaining;
        onPaymentResponse(decoded, {
          actualCredits,
          creditsRemaining,
          execUs,
        });
      }
    }

    return response;
  };

  return wrappedFetch as typeof globalThis.fetch;
}
