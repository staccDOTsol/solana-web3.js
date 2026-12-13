import {describe, expect, it, vi} from 'vitest';

import {
  Connection,
  createHolosolX402Fetch,
  decodeHolosolBase64Json,
  encodeHolosolBase64Json,
  HOLOSOL_MAINNET_RPC,
  HOLOSOL_PAYMENT_REQUIRED_HEADER,
  HOLOSOL_PAYMENT_RESPONSE_HEADER,
  HOLOSOL_PAYMENT_SIGNATURE_HEADER,
  HOLOSOL_X402_VERSION,
  selectHolosolPaymentRequirement,
  type HolosolPaymentPayload,
  type HolosolPaymentRequired,
} from '../src';

function makeSamplePaymentRequired(): HolosolPaymentRequired {
  return {
    x402Version: HOLOSOL_X402_VERSION,
    error: 'PAYMENT-SIGNATURE header or funded session token required',
    resource: {
      url: HOLOSOL_MAINNET_RPC,
      serviceName: 'Holosol x402 SuperRPC',
      description: 'Solana JSON-RPC (getSlot)',
      mimeType: 'application/json',
    },
    accepts: [
      {
        scheme: 'exact',
        network: 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp',
        amount: '700',
        asset: 'So11111111111111111111111111111111111111112',
        payTo: 'EimgziyPcdpPeQArPdAf1FBLh8G4Mtw8payWdEaXn7cv',
        maxTimeoutSeconds: 60,
        extra: {
          facilitator: 'holosol-native',
          symbol: 'SOL',
          decimals: 9,
        },
      },
      {
        scheme: 'exact',
        network: 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp',
        amount: '100',
        asset: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
        payTo: 'EimgziyPcdpPeQArPdAf1FBLh8G4Mtw8payWdEaXn7cv',
        maxTimeoutSeconds: 60,
        extra: {
          feePayer: 'DGPxUsg8CXEAaniz7Qo5jXJpn5oGGBtWKQGcF2Z9XjKi',
          facilitator: 'https://facilitator.kobaru.io',
          symbol: 'USDC',
          decimals: 6,
        },
      },
      {
        scheme: 'exact',
        network: 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp',
        amount: '100',
        asset: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
        payTo: 'EimgziyPcdpPeQArPdAf1FBLh8G4Mtw8payWdEaXn7cv',
        maxTimeoutSeconds: 60,
        extra: {
          feePayer: 'CjNFTjvBhbJJd2B5ePPMHRLx1ELZpa8dwQgGL727eKww',
          facilitator: 'https://facilitator.payai.network',
          symbol: 'USDC',
          decimals: 6,
        },
      },
    ],
  };
}

describe('Holosol x402 v2 SuperRPC support', () => {
  it('exposes canonical HOLOSOL_MAINNET_RPC constant', () => {
    expect(HOLOSOL_MAINNET_RPC).toBe('https://holosol.xyz/rpc');
  });

  it('selects 0 SOL gas PayAI facilitator over non-gasless and secondary rails', () => {
    const required = makeSamplePaymentRequired();
    const selected = selectHolosolPaymentRequirement(required);
    expect(selected.extra?.facilitator).toBe(
      'https://facilitator.payai.network',
    );
    expect(selected.extra?.feePayer).toBe(
      'CjNFTjvBhbJJd2B5ePPMHRLx1ELZpa8dwQgGL727eKww',
    );
  });

  it('enforces maxAmount safety guard before signing', () => {
    const required = makeSamplePaymentRequired();
    expect(() =>
      selectHolosolPaymentRequirement(required, {maxAmount: 50}),
    ).toThrow(/exceeds configured maxAmount/i);
  });

  it('negotiates 402 -> sign -> retry -> 200 and reuses sessionToken across calls', async () => {
    const required = makeSamplePaymentRequired();
    const calls: Array<{url: string; headers: Headers}> = [];
    const onPaymentResponse = vi.fn();

    const mockBaseFetch = vi.fn(
      (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input.toString();
        const headers = new Headers(init?.headers);
        calls.push({url, headers});

        if (headers.get('authorization') === 'Bearer holo_sess_v2_abc') {
          return Promise.resolve(
            new Response(
              JSON.stringify({jsonrpc: '2.0', id: 2, result: 480900001}),
              {
                status: 200,
                headers: {
                  'content-type': 'application/json',
                  [HOLOSOL_PAYMENT_RESPONSE_HEADER]: encodeHolosolBase64Json({
                    success: true,
                    transaction: 'session-debit',
                    network: 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp',
                    creditsCharged: 2,
                    creditsRemaining: 98,
                    sessionToken: 'holo_sess_v2_abc',
                  }),
                  'x-holosol-exec-us': '420',
                  'x-holosol-actual-credits': '2',
                  'x-holosol-credits-remaining': '98',
                },
              },
            ),
          );
        }

        const sigHeader = headers.get(HOLOSOL_PAYMENT_SIGNATURE_HEADER);
        if (!sigHeader) {
          return Promise.resolve(
            new Response(JSON.stringify({error: 'Payment Required'}), {
              status: 402,
              headers: {
                'content-type': 'application/json',
                [HOLOSOL_PAYMENT_REQUIRED_HEADER]:
                  encodeHolosolBase64Json(required),
              },
            }),
          );
        }

        const decodedPayload =
          decodeHolosolBase64Json<HolosolPaymentPayload>(sigHeader);
        expect(decodedPayload.x402Version).toBe(2);
        expect(decodedPayload.accepted.extra?.facilitator).toBe(
          'https://facilitator.payai.network',
        );
        expect(decodedPayload.payload.transaction).toBe('signed_tx_b64_mock');

        return Promise.resolve(
          new Response(
            JSON.stringify({jsonrpc: '2.0', id: 1, result: 480900000}),
            {
              status: 200,
              headers: {
                'content-type': 'application/json',
                [HOLOSOL_PAYMENT_RESPONSE_HEADER]: encodeHolosolBase64Json({
                  success: true,
                  transaction: '5xSettledSigMock',
                  network: 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp',
                  creditsCharged: 2,
                  creditsRemaining: 100,
                  sessionToken: 'holo_sess_v2_abc',
                }),
                'x-holosol-exec-us': '510',
                'x-holosol-actual-credits': '2',
                'x-holosol-credits-remaining': '100',
              },
            },
          ),
        );
      },
    ) as unknown as typeof globalThis.fetch;

    const payHandler = vi.fn((req: HolosolPaymentRequired, selected) =>
      Promise.resolve({
        x402Version: HOLOSOL_X402_VERSION,
        resource: req.resource,
        accepted: selected,
        payload: {transaction: 'signed_tx_b64_mock'},
      }),
    );

    const x402Fetch = createHolosolX402Fetch({
      appId: 'web3js-test',
      baseFetch: mockBaseFetch,
      onPaymentResponse,
      payHandler,
    });

    const res1 = await x402Fetch(HOLOSOL_MAINNET_RPC, {
      method: 'POST',
      headers: {'content-type': 'application/json'},
      body: JSON.stringify({jsonrpc: '2.0', id: 1, method: 'getSlot'}),
    });
    expect(res1.status).toBe(200);
    expect(await res1.json()).toEqual({
      jsonrpc: '2.0',
      id: 1,
      result: 480900000,
    });
    expect(payHandler).toHaveBeenCalledTimes(1);
    expect(calls[0].url).toBe('https://holosol.xyz/rpc?app=web3js-test');

    const res2 = await x402Fetch(HOLOSOL_MAINNET_RPC, {
      method: 'POST',
      headers: {'content-type': 'application/json'},
      body: JSON.stringify({jsonrpc: '2.0', id: 2, method: 'getSlot'}),
    });
    expect(res2.status).toBe(200);
    expect(await res2.json()).toEqual({
      jsonrpc: '2.0',
      id: 2,
      result: 480900001,
    });
    expect(payHandler).toHaveBeenCalledTimes(1);
    expect(calls).toHaveLength(3);
    expect(calls[2].headers.get('authorization')).toBe(
      'Bearer holo_sess_v2_abc',
    );
    expect(onPaymentResponse).toHaveBeenCalledTimes(2);
    expect(onPaymentResponse).toHaveBeenLastCalledWith(
      expect.objectContaining({sessionToken: 'holo_sess_v2_abc'}),
      {actualCredits: 2, creditsRemaining: 98, execUs: 420},
    );
  });

  it('integrates cleanly with ConnectionConfig.x402 end-to-end', async () => {
    const required = makeSamplePaymentRequired();
    let seenAuth = '';

    const mockFetch = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      const auth = headers.get('authorization');
      if (auth === 'Bearer conn_session_1') {
        seenAuth = auth;
        return Promise.resolve(
          new Response(
            JSON.stringify({jsonrpc: '2.0', id: 1, result: 480900123}),
            {status: 200, headers: {'content-type': 'application/json'}},
          ),
        );
      }
      if (!headers.has(HOLOSOL_PAYMENT_SIGNATURE_HEADER)) {
        return Promise.resolve(
          new Response(JSON.stringify({error: 'Payment Required'}), {
            status: 402,
            headers: {
              'content-type': 'application/json',
              [HOLOSOL_PAYMENT_REQUIRED_HEADER]:
                encodeHolosolBase64Json(required),
            },
          }),
        );
      }
      return Promise.resolve(
        new Response(
          JSON.stringify({jsonrpc: '2.0', id: 1, result: 480900100}),
          {
            status: 200,
            headers: {
              'content-type': 'application/json',
              [HOLOSOL_PAYMENT_RESPONSE_HEADER]: encodeHolosolBase64Json({
                success: true,
                sessionToken: 'conn_session_1',
              }),
            },
          },
        ),
      );
    }) as unknown as typeof globalThis.fetch;

    const payHandler = vi.fn((req, selected) =>
      Promise.resolve({
        x402Version: HOLOSOL_X402_VERSION,
        resource: req.resource,
        accepted: selected,
        payload: {transaction: 'signed_conn_tx'},
      }),
    );

    const connection = new Connection(HOLOSOL_MAINNET_RPC, {
      fetch: mockFetch,
      x402: {payHandler},
    });

    const slot1 = await connection.getSlot();
    const slot2 = await connection.getSlot();

    expect(slot1).toBe(480900100n);
    expect(slot2).toBe(480900123n);
    expect(payHandler).toHaveBeenCalledTimes(1);
    expect(seenAuth).toBe('Bearer conn_session_1');
  });

  it('re-negotiates cleanly when a cached sessionToken expires with HTTP 402', async () => {
    const required = makeSamplePaymentRequired();
    let seenAuthOnRetry: string | null = 'unset';

    const mockFetch = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      if (headers.get('authorization') === 'Bearer expired_tok') {
        return Promise.resolve(
          new Response(JSON.stringify({error: 'Session Expired'}), {
            status: 402,
            headers: {
              'content-type': 'application/json',
              [HOLOSOL_PAYMENT_REQUIRED_HEADER]:
                encodeHolosolBase64Json(required),
            },
          }),
        );
      }
      if (headers.has(HOLOSOL_PAYMENT_SIGNATURE_HEADER)) {
        seenAuthOnRetry = headers.get('authorization');
        return Promise.resolve(
          new Response(
            JSON.stringify({jsonrpc: '2.0', id: 1, result: 480900555}),
            {
              status: 200,
              headers: {
                'content-type': 'application/json',
                [HOLOSOL_PAYMENT_RESPONSE_HEADER]: encodeHolosolBase64Json({
                  success: true,
                  sessionToken: 'fresh_tok_2',
                }),
              },
            },
          ),
        );
      }
      if (headers.get('authorization') === 'Bearer fresh_tok_2') {
        return Promise.resolve(
          new Response(
            JSON.stringify({jsonrpc: '2.0', id: 2, result: 480900556}),
            {status: 200, headers: {'content-type': 'application/json'}},
          ),
        );
      }
      return Promise.resolve(new Response('unexpected', {status: 500}));
    }) as unknown as typeof globalThis.fetch;

    const payHandler = vi.fn((req, selected) =>
      Promise.resolve({
        x402Version: HOLOSOL_X402_VERSION,
        resource: req.resource,
        accepted: selected,
        payload: {transaction: 'reauth_tx'},
      }),
    );

    const x402Fetch = createHolosolX402Fetch({
      baseFetch: mockFetch,
      payHandler,
      sessionToken: 'expired_tok',
    });

    const r1 = await x402Fetch(HOLOSOL_MAINNET_RPC, {method: 'POST'});
    expect(r1.status).toBe(200);
    expect(seenAuthOnRetry).toBeNull();
    expect(payHandler).toHaveBeenCalledTimes(1);

    const r2 = await x402Fetch(HOLOSOL_MAINNET_RPC, {method: 'POST'});
    expect(r2.status).toBe(200);
    expect(payHandler).toHaveBeenCalledTimes(1);
  });

  it('has zero impact when ConnectionConfig.x402 is omitted', async () => {
    const required = makeSamplePaymentRequired();
    const mockFetch = vi.fn(() =>
      Promise.resolve(
        new Response(JSON.stringify({error: 'Payment Required'}), {
          status: 402,
          statusText: 'Payment Required',
          headers: {
            'content-type': 'application/json',
            [HOLOSOL_PAYMENT_REQUIRED_HEADER]:
              encodeHolosolBase64Json(required),
          },
        }),
      ),
    ) as unknown as typeof globalThis.fetch;

    const connection = new Connection(HOLOSOL_MAINNET_RPC, {
      fetch: mockFetch,
    });

    await expect(connection.getSlot()).rejects.toThrow();
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });
});
