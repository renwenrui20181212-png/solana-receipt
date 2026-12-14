// CoinGecko REST API + GeckoTerminal Onchain API client
// Zero hardcoded API keys. Optional user-provided Demo key stays strictly in browser localStorage.

const COINGECKO_BASE = 'https://api.coingecko.com/api/v3';
const GECKOTERMINAL_BASE = 'https://api.geckoterminal.com/api/v2';

export const SOL_MINT = 'So11111111111111111111111111111111111111112';
export const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';

export const COINGECKO_ID_BY_MINT = {
  [SOL_MINT]: { id: 'solana', symbol: 'SOL', name: 'Solana', defaultLiq: 1_500_000_000 },
  [USDC_MINT]: { id: 'usd-coin', symbol: 'USDC', name: 'USD Coin', defaultLiq: 250_000_000 },
  'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB': { id: 'tether', symbol: 'USDT', name: 'Tether USD', defaultLiq: 80_000_000 },
  'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN': { id: 'jupiter-exchange-solana', symbol: 'JUP', name: 'Jupiter', defaultLiq: 2_500_000 },
  'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263': { id: 'bonk', symbol: 'BONK', name: 'Bonk', defaultLiq: 1_200_000 },
  'jtojtomepa8beP8AuQc6eXt5FriJwfFMwQx2v2f9mCL': { id: 'jito-governance-token', symbol: 'JTO', name: 'Jito', defaultLiq: 1_500_000 },
  'mSoLzYCxHdYgdzU16g5QSh3i5K3z3KZK7ytfqcJm7So': { id: 'msol', symbol: 'mSOL', name: 'Marinade Staked SOL', defaultLiq: 10_000_000 },
};

// Priority order when selecting top tokens per wallet so bluechips always price cleanly in <= 30-mint batches
export const BLUECHIP_MINTS = new Set([
  SOL_MINT,
  USDC_MINT,
  'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB', // USDT
  'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN', // JUP
  'jtojtomepa8beP8AuQc6eXt5FriJwfFMwQx2v2f9mCL', // JTO
  'J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn', // JitoSOL
  'mSoLzYCxHdYgdzU16g5QSh3i5K3z3KZK7ytfqcJm7So',  // mSOL
  'bSo13r4TkiE4KumL71LsHTPpL2euBYLFx6h9HP3piy1',  // bSOL
  'jupSoLaHXQiZZTSfEWMTRRgpnyFm8f6sZdosWBjx93v',  // jupSOL
  'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263', // BONK
  'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm', // WIF
  'HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3', // PYTH
  '4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R', // RAY
  'orcaEKTdK7LKz57vaAYr9QeNsVEPfiu6QeMU1kektZE',  // ORCA
  'rndrizKT3MK1iimdxRdWabcF7Zg7AR5T4nud4EkHBof',  // RENDER
  'hntyVP6YFm1Hg25TN9WGLqM12b8TQmcknKrdu1oxWux',  // HNT
  '2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo', // PYUSD
  '2zMMhcVQEXDtdE6vsFS7S7D5oUodfJHE8vd1gnBouauv', // PENGU
]);

const CACHE_TTL_MS = 120_000;
const ctxCache = new Map();
const mintCache = new Map(); // mint -> { ts, data }

function getCached(map, key) {
  const hit = map.get(key);
  if (!hit) return null;
  if (Date.now() - hit.ts > CACHE_TTL_MS) {
    map.delete(key);
    return null;
  }
  return hit.data;
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function fetchJson(url, { headers = {}, timeoutMs = 10000 } = {}) {
  const res = await fetch(url, {
    headers: { Accept: 'application/json', ...headers },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    const err = new Error(`HTTP ${res.status} from ${new URL(url).hostname}: ${body.slice(0, 140)}`);
    err.status = res.status;
    throw err;
  }
  return res.json();
}

export async function fetchMarketContext({ demoApiKey = '' } = {}) {
  const cacheKey = `market-ctx:${demoApiKey ? 'auth' : 'pub'}`;
  const hit = getCached(ctxCache, cacheKey);
  if (hit) return hit;

  const headers = demoApiKey ? { 'x-cg-demo-api-key': demoApiKey.trim() } : {};
  const ids = 'solana,usd-coin,tether,jupiter-exchange-solana,bonk,jito-governance-token,msol';
  const priceUrl = `${COINGECKO_BASE}/simple/price?ids=${ids}&vs_currencies=usd,eur,cny,jpy&include_24hr_change=true`;
  const chartUrl = `${COINGECKO_BASE}/coins/solana/market_chart?vs_currency=usd&days=7`;

  const [simplePrices, solChart] = await Promise.all([
    fetchJson(priceUrl, { headers }),
    fetchJson(chartUrl, { headers }).catch(() => ({ prices: [] })),
  ]);

  const sol = simplePrices?.solana || { usd: 0, eur: 0, cny: 0, jpy: 0, usd_24h_change: 0 };
  const usdc = simplePrices?.['usd-coin'] || { usd: 1 };
  const usdPrice = sol.usd || 1;
  const fx = {
    USD: 1,
    EUR: sol.eur && usdPrice ? sol.eur / usdPrice : (usdc.eur || 0.93),
    CNY: sol.cny && usdPrice ? sol.cny / usdPrice : (usdc.cny || 6.69),
    JPY: sol.jpy && usdPrice ? sol.jpy / usdPrice : (usdc.jpy || 162.0),
  };

  const chartPoints = (solChart?.prices || []).map(([ts, priceUsd]) => ({ ts, priceUsd }));

  const data = {
    fetchedAt: new Date().toISOString(),
    source: 'CoinGecko API v3',
    simplePrices,
    sol,
    fx,
    chartPoints,
  };
  ctxCache.set(cacheKey, { ts: Date.now(), data });
  return data;
}

export function seedBluechipFallback(marketContext) {
  const sp = marketContext?.simplePrices || {};
  const seeded = {};
  for (const [mint, info] of Object.entries(COINGECKO_ID_BY_MINT)) {
    const p = sp[info.id];
    if (!p || !p.usd) continue;
    seeded[mint] = {
      mint,
      symbol: info.symbol,
      name: info.name,
      imageUrl: '',
      priceUsd: Number(p.usd),
      fdvUsd: 0,
      liquidityUsd: info.defaultLiq,
      volume24hUsd: 0,
      change24h: Number.isFinite(p.usd_24h_change) ? p.usd_24h_change : null,
    };
  }
  return seeded;
}

export async function fetchSolanaTokensMarket(mints = [], marketContext = null) {
  const unique = [...new Set(mints.filter(Boolean))];
  const out = seedBluechipFallback(marketContext);
  if (unique.length === 0) return out;

  // Serve cached mints first to eliminate redundant network bursts
  const missing = [];
  for (const m of unique) {
    const cached = getCached(mintCache, m);
    if (cached) out[m] = cached;
    else missing.push(m);
  }

  if (missing.length === 0) return out;

  // Prioritize bluechips + up to 45 mints (1–2 sequential chunks) to stay friendly to free GeckoTerminal limits
  const prioritized = [
    ...missing.filter((m) => BLUECHIP_MINTS.has(m)),
    ...missing.filter((m) => !BLUECHIP_MINTS.has(m)),
  ].slice(0, 45);

  const chunks = [];
  for (let i = 0; i < prioritized.length; i += 30) {
    chunks.push(prioritized.slice(i, i + 30));
  }

  for (let i = 0; i < chunks.length; i++) {
    const chunk = chunks[i];
    if (i > 0) await sleep(450);

    const url = `${GECKOTERMINAL_BASE}/networks/solana/tokens/multi/${chunk.join(',')}?include=top_pools`;
    let payload = null;
    try {
      payload = await fetchJson(url);
    } catch (err) {
      if (err.status === 429) {
        // Polite retry once on 429; if still limited, return partial live + bluechip data cleanly
        await sleep(1400);
        try {
          payload = await fetchJson(url);
        } catch {
          break;
        }
      } else if (i === 0 && Object.keys(out).length === 0) {
        throw err;
      } else {
        break;
      }
    }

    const poolsById = new Map();
    for (const inc of payload?.included || []) {
      if (inc.type === 'pool') poolsById.set(inc.id, inc);
    }

    for (const item of payload?.data || []) {
      const a = item.attributes || {};
      const topPoolIds = (item.relationships?.top_pools?.data || []).map((p) => p.id);
      let bestPool = null;
      let maxLiq = -1;
      for (const pid of topPoolIds) {
        const p = poolsById.get(pid);
        if (!p) continue;
        const liq = Number(p.attributes?.reserve_in_usd || 0);
        if (liq > maxLiq) {
          maxLiq = liq;
          bestPool = p;
        }
      }

      let change24h = null;
      if (bestPool?.attributes?.price_change_percentage?.h24 != null) {
        const baseId = bestPool.relationships?.base_token?.data?.id || '';
        const quoteId = bestPool.relationships?.quote_token?.data?.id || '';
        const poolChange = Number(bestPool.attributes.price_change_percentage.h24);
        if (Number.isFinite(poolChange)) {
          if (baseId === item.id) change24h = poolChange;
          else if (quoteId === item.id && poolChange > -99) {
            change24h = ((1 / (1 + poolChange / 100)) - 1) * 100;
          }
        }
      }

      const market = {
        mint: a.address,
        symbol: a.symbol || `${a.address.slice(0, 4)}…`,
        name: a.name || 'Solana Token',
        imageUrl: a.image_url && a.image_url !== 'missing.png' ? a.image_url : '',
        priceUsd: Number(a.price_usd || 0),
        fdvUsd: Number(a.fdv_usd || 0),
        liquidityUsd: Number(a.total_reserve_in_usd || maxLiq || 0),
        volume24hUsd: Number(a.volume_usd?.h24 || 0),
        change24h,
      };
      mintCache.set(a.address, { ts: Date.now(), data: market });
      out[a.address] = market;
    }
  }

  return out;
}
