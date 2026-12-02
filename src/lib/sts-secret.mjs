const issuer = 'https://sts.kiloapps.io';
const secretName = 'GITHUB_TOKEN';
const workload = 'share-kilo-love';

/** @type {{ value: string, until: number } | undefined} */
let cached;
/** @type {Promise<string> | undefined} */
let refresh;

/** @param {string} token */
async function readBundle(token) {
  const exchange = await fetch('https://oidc.vercel.com/~token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token, aud: issuer }),
    redirect: 'error',
    signal: AbortSignal.timeout(10_000),
  });
  if (!exchange.ok) throw new Error('Vercel identity exchange unavailable');
  const exchanged = await exchange.json();
  if (typeof exchanged?.token !== 'string' || !exchanged.token) {
    throw new Error('Vercel identity exchange returned an invalid token');
  }
  const response = await fetch(issuer + '/v1/bundle', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer ' + exchanged.token,
    },
    body: '{}',
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(10_000),
  });
  if (response.status !== 200) throw new Error('STS bundle unavailable');
  const bundle = await response.json();
  const entry = bundle?.secrets?.[secretName];
  if (bundle?.status !== 'ok' || bundle.workload !== workload ||
      bundle.environment !== 'production' || !Array.isArray(bundle.missing) ||
      bundle.missing.includes(secretName) || typeof entry?.value !== 'string' || !entry.value ||
      !Number.isSafeInteger(entry.version) || entry.version < 0) {
    throw new Error('STS bundle does not contain the required secret');
  }
  cached = { value: entry.value, until: Date.now() + 240_000 };
  return entry.value;
}

/**
 * @param {string | null | undefined} identityToken
 * @param {() => string | undefined} readLegacy
 * @returns {Promise<string>}
 */
export async function readSecret(identityToken, readLegacy) {
  const source = process.env.SECRETS_SOURCE;
  if (source === undefined || source === 'env') {
    const value = readLegacy();
    if (!value) throw new Error('Required secret is not configured');
    return value;
  }
  if (source !== 'sts' || process.env.VERCEL_ENV !== 'production' || !identityToken) {
    throw new Error('STS requires the production function identity');
  }
  if (cached && Date.now() < cached.until) return cached.value;
  refresh ??= readBundle(identityToken).finally(() => { refresh = undefined; });
  return refresh;
}
