// Pure deterministic wallet health & consumer receipt analyzer.
import { SOL_MINT } from './coingecko.js';

export const RENT_PER_TOKEN_ACCOUNT_SOL = 0.00203928;

export function classifyToken({ mint, priceUsd, valueUsd, liquidityUsd, change24h, isFrozen }) {
  if (mint === SOL_MINT) {
    return { tier: 'core', label: 'Core Asset', reason: 'Native Solana gas & staking asset' };
  }
  if (!priceUsd || priceUsd <= 0) {
    return { tier: 'dust', label: 'Unpriced / Long-Tail', reason: 'No active DEX price feed found on GeckoTerminal' };
  }
  if (liquidityUsd < 10_000 || valueUsd < 1.0) {
    const why = liquidityUsd < 10_000
      ? `Thin DEX liquidity ($${Math.round(liquidityUsd).toLocaleString()})`
      : 'Balance under $1.00 (dust)';
    return { tier: 'dust', label: isFrozen ? 'Frozen Dust' : 'Thin & Dust', reason: why };
  }
  if (liquidityUsd >= 500_000 && (change24h == null || Math.abs(change24h) < 18)) {
    return { tier: 'core', label: 'Core Liquid', reason: 'Deep Solana DEX liquidity ($500k+)' };
  }
  return {
    tier: 'volatile',
    label: 'Volatile / Long-Tail',
    reason: liquidityUsd < 500_000
      ? `Mid DEX depth ($${formatCompactNumber(liquidityUsd)})`
      : `High 24h move (${change24h >= 0 ? '+' : ''}${change24h.toFixed(1)}%)`,
  };
}

export function formatCompactNumber(n) {
  if (!Number.isFinite(n)) return '0';
  if (n >= 1e9) return `${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(2)}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(1)}K`;
  return n.toFixed(2);
}

function gradeFromScore(score) {
  if (score >= 90) return { grade: 'A+', verdict: 'Mint Condition', tone: 'good' };
  if (score >= 80) return { grade: 'A', verdict: 'Clean & Liquid', tone: 'good' };
  if (score >= 70) return { grade: 'B', verdict: 'Healthy Mix', tone: 'good' };
  if (score >= 55) return { grade: 'C', verdict: 'Needs Tidy-Up', tone: 'warn' };
  return { grade: 'D', verdict: 'High Friction / Dust Heavy', tone: 'risk' };
}

export function analyzeWallet({
  address,
  network = 'mainnet',
  onChain,
  marketContext,
  tokenMarkets,
  currency = 'USD',
  isSnapshot = false,
  snapshotTimestamp = '',
}) {
  const fxRate = marketContext?.fx?.[currency] || 1;
  const solMarket = marketContext?.sol || { usd: 0, usd_24h_change: 0 };
  const solMeta = tokenMarkets?.[SOL_MINT] || {};
  const solPriceUsd = solMarket.usd || solMeta.priceUsd || 0;
  const solChange24h = Number.isFinite(solMarket.usd_24h_change)
    ? solMarket.usd_24h_change
    : (solMeta.change24h ?? 0);

  const holdings = [];

  // 1. Native SOL row
  const solUi = Number(onChain?.solUi || 0);
  const solUsd = solUi * solPriceUsd;
  const solLiquidity = solMeta.liquidityUsd || 1_000_000_000;
  const solClass = classifyToken({
    mint: SOL_MINT,
    priceUsd: solPriceUsd,
    valueUsd: solUsd,
    liquidityUsd: solLiquidity,
    change24h: solChange24h,
    isFrozen: false,
  });

  holdings.push({
    mint: SOL_MINT,
    symbol: 'SOL',
    name: 'Solana',
    imageUrl: solMeta.imageUrl || 'https://assets.coingecko.com/coins/images/4128/small/solana.png',
    uiAmount: solUi,
    priceUsd: solPriceUsd,
    valueUsd: solUsd,
    valueFiat: solUsd * fxRate,
    change24h: solChange24h,
    liquidityUsd: solLiquidity,
    volume24hUsd: solMeta.volume24hUsd || 0,
    isFrozen: false,
    program: 'native',
    ...solClass,
  });

  // 2. SPL & Token-2022 rows
  const zeroBalanceAccounts = Number(onChain?.emptyAccountCount || 0);
  const tokens = onChain?.tokens || [];

  for (const t of tokens) {
    if (Number(t.uiAmount) <= 0) continue;
    const m = tokenMarkets?.[t.mint];
    const priceUsd = m?.priceUsd || 0;
    const valueUsd = Number(t.uiAmount) * priceUsd;
    const liquidityUsd = m?.liquidityUsd || 0;
    const change24h = m?.change24h ?? null;

    const cls = classifyToken({
      mint: t.mint,
      priceUsd,
      valueUsd,
      liquidityUsd,
      change24h,
      isFrozen: Boolean(t.isFrozen),
    });

    const isWrappedSol = t.mint === SOL_MINT;
    holdings.push({
      mint: t.mint,
      symbol: isWrappedSol ? 'wSOL' : (m?.symbol || `${t.mint.slice(0, 4)}…${t.mint.slice(-3)}`),
      name: isWrappedSol ? 'Wrapped SOL (SPL)' : (m?.name || 'Unverified / Long-Tail Token'),
      imageUrl: m?.imageUrl || '',
      uiAmount: Number(t.uiAmount),
      priceUsd,
      valueUsd,
      valueFiat: valueUsd * fxRate,
      change24h,
      liquidityUsd,
      volume24hUsd: m?.volume24hUsd || 0,
      isFrozen: Boolean(t.isFrozen),
      program: t.program || 'spl',
      ...cls,
    });
  }

  holdings.sort((a, b) => b.valueUsd - a.valueUsd || b.liquidityUsd - a.liquidityUsd || b.uiAmount - a.uiAmount);

  const totalUsd = holdings.reduce((s, h) => s + h.valueUsd, 0);
  const totalFiat = totalUsd * fxRate;

  // Estimate 24h P&L across holdings with valid 24h price change
  let pnl24hUsd = 0;
  let prevTotalUsd = 0;
  for (const h of holdings) {
    if (h.valueUsd > 0 && h.change24h != null && h.change24h > -99) {
      const prev = h.valueUsd / (1 + h.change24h / 100);
      pnl24hUsd += h.valueUsd - prev;
      prevTotalUsd += prev;
    } else {
      prevTotalUsd += h.valueUsd;
    }
  }
  const pnl24hFiat = pnl24hUsd * fxRate;
  const pnl24hPct = prevTotalUsd > 0 ? (pnl24hUsd / prevTotalUsd) * 100 : 0;

  // Tier totals
  const tiers = { core: [], volatile: [], dust: [] };
  for (const h of holdings) tiers[h.tier].push(h);

  const coreUsd = tiers.core.reduce((s, h) => s + h.valueUsd, 0);
  const volatileUsd = tiers.volatile.reduce((s, h) => s + h.valueUsd, 0);
  const dustUsd = tiers.dust.reduce((s, h) => s + h.valueUsd, 0);

  const pricedShares = totalUsd > 0 ? holdings.map((h) => h.valueUsd / totalUsd) : [];
  const topHolding = holdings[0] || null;
  const topShare = totalUsd > 0 && topHolding ? topHolding.valueUsd / totalUsd : 1;

  // Rent reclaim calculation (strictly non-frozen empty RPC accounts + non-frozen <$0.05 dust accounts)
  const closeableDustCount = holdings.filter(
    (h) => h.mint !== SOL_MINT && !h.isFrozen && h.valueUsd < 0.05
  ).length;
  const frozenCount = holdings.filter((h) => h.isFrozen).length;
  const reclaimableAccounts = zeroBalanceAccounts + closeableDustCount;
  const reclaimableSol = reclaimableAccounts * RENT_PER_TOKEN_ACCOUNT_SOL;
  const reclaimableUsd = reclaimableSol * solPriceUsd;
  const reclaimableFiat = reclaimableUsd * fxRate;

  // Health Score (0..100) across 4 transparent pillars:
  // 1) Liquidity (0..35): % of value in Core Liquid assets
  const coreRatio = totalUsd > 0 ? coreUsd / totalUsd : (solUi > 0 ? 1 : 0);
  const liquidityPts = Math.round(coreRatio * 35);

  // 2) Diversification / Gas Safety (0..25): gas buffer >= 0.05 SOL + non-extreme single-meme concentration
  const hhi = pricedShares.reduce((s, p) => s + p * p, 0); // 1.0 = single asset, 0.25 = 4 equal
  const gasOk = solUi >= 0.05 ? 10 : solUi > 0.005 ? 6 : 0;
  const diversityRaw = totalUsd <= 0 ? 10 : Math.max(0, Math.min(15, Math.round((1.12 - hhi) * 18)));
  const balancePts = Math.min(25, gasOk + diversityRaw);

  // 3) Cleanliness / Low Clutter (0..20): penalized by dust & empty accounts + frozen accounts
  const clutterRatio = tokens.length > 0 ? tiers.dust.length / Math.max(1, tokens.length) : 0;
  const clutterPenalty = Math.min(16, Math.round(clutterRatio * 12 + Math.min(10, reclaimableAccounts) * 0.6));
  const frozenPenalty = Math.min(4, frozenCount * 2);
  const cleanlinessPts = Math.max(0, 20 - clutterPenalty - frozenPenalty);

  // 4) Stability / Volatility Shield (0..20): penalize high-volatility share & thin-liquidity concentration
  const volShare = totalUsd > 0 ? (volatileUsd + dustUsd) / totalUsd : 0;
  const stabilityPts = Math.max(0, Math.round(20 - volShare * 16));

  const healthScore = totalUsd <= 0 && solUi === 0 && tokens.length === 0
    ? 50
    : Math.max(5, Math.min(100, liquidityPts + balancePts + cleanlinessPts + stabilityPts));
  const gradeInfo = gradeFromScore(healthScore);

  // 7-day curve: blend token weights (stablecoins flat at 1.0, others track weighted beta vs CoinGecko SOL 7d curve)
  const solSeries = marketContext?.chartPoints || [];
  const curve = buildComparisonCurve({ holdings, totalFiat, solSeries });

  // Plain-English Consumer Takeaways (exactly 3 crisp, actionable bullets)
  const takeaways = buildTakeaways({
    address,
    network,
    totalUsd,
    solUi,
    coreRatio,
    topHolding,
    topShare,
    tiers,
    reclaimableAccounts,
    reclaimableSol,
    frozenCount,
    pnl24hPct,
    holdings,
  });

  // Top mover badge
  const pricedMovers = holdings.filter((h) => h.valueUsd >= 1 && h.change24h != null);
  const bestMover = [...pricedMovers].sort((a, b) => b.change24h - a.change24h)[0] || null;
  const worstMover = [...pricedMovers].sort((a, b) => a.change24h - b.change24h)[0] || null;

  return {
    address,
    network,
    currency,
    fxRate,
    solPriceUsd,
    solPriceFiat: solPriceUsd * fxRate,
    isSnapshot,
    snapshotTimestamp,
    generatedAt: new Date().toISOString(),
    recentTxCount: onChain?.recentTxCount || 0,
    lastTxTime: onChain?.lastTxTime || null,
    totalUsd,
    totalFiat,
    pnl24hUsd,
    pnl24hFiat,
    pnl24hPct,
    healthScore,
    ...gradeInfo,
    pillars: [
      { label: 'Liquidity Depth', score: liquidityPts, max: 35 },
      { label: 'Balance & Gas', score: balancePts, max: 25 },
      { label: 'Account Hygiene', score: cleanlinessPts, max: 20 },
      { label: 'Stability', score: stabilityPts, max: 20 },
    ],
    counts: {
      total: holdings.length,
      core: tiers.core.length,
      volatile: tiers.volatile.length,
      dust: tiers.dust.length,
      frozen: frozenCount,
      zeroBalanceAccounts,
      reclaimableAccounts,
    },
    tierFiat: {
      core: coreUsd * fxRate,
      volatile: volatileUsd * fxRate,
      dust: dustUsd * fxRate,
    },
    reclaimableSol,
    reclaimableUsd,
    reclaimableFiat,
    bestMover,
    worstMover,
    topHolding,
    topShare,
    takeaways,
    curve,
    holdings,
  };
}

function buildComparisonCurve({ holdings, totalFiat, solSeries }) {
  if (!solSeries || solSeries.length < 2 || totalFiat <= 0) {
    return [];
  }
  const latestSol = solSeries[solSeries.length - 1].priceUsd || 1;
  const stableSymbols = new Set(['USDC', 'USDT', 'PYUSD', 'USDS', 'DAI', 'USDG']);
  const totalUsd = holdings.reduce((s, h) => s + h.valueUsd, 0) || 1;

  // Estimate effective SOL-beta exposure (stables = 0, SOL/LSTs = 1.0, volatile = 1.18)
  let beta = 0;
  for (const h of holdings) {
    const w = h.valueUsd / totalUsd;
    if (stableSymbols.has((h.symbol || '').toUpperCase())) continue;
    if (h.symbol === 'SOL' || /SOL$/i.test(h.symbol || '')) beta += w * 1.0;
    else if (h.tier === 'core') beta += w * 0.9;
    else beta += w * 1.15;
  }

  // Downsample to ~36 smooth points across the 7 days
  const step = Math.max(1, Math.floor(solSeries.length / 36));
  const sampled = solSeries.filter((_, idx) => idx % step === 0 || idx === solSeries.length - 1);

  return sampled.map((pt) => {
    const solRatio = pt.priceUsd / latestSol;
    const solBenchmarkFiat = totalFiat * solRatio;
    const walletFactor = Math.max(0.15, 1 + beta * (solRatio - 1));
    const portfolioEstFiat = totalFiat * walletFactor;
    return {
      ts: pt.ts,
      solBenchmarkFiat,
      portfolioEstFiat,
    };
  });
}

function buildTakeaways({
  network,
  totalUsd,
  solUi,
  coreRatio,
  topHolding,
  topShare,
  tiers,
  reclaimableAccounts,
  reclaimableSol,
  frozenCount,
  pnl24hPct,
  holdings,
}) {
  const out = [];

  if (network === 'devnet') {
    out.push({
      tone: 'warn',
      title: 'Devnet test mode active',
      body: `Showing real Devnet token accounts (${holdings.length - 1} SPL) priced with Mainnet CoinGecko spot benchmarks where mints match.`,
    });
  } else if (coreRatio >= 0.8) {
    out.push({
      tone: 'good',
      title: `${Math.round(coreRatio * 100)}% in deep-liquidity assets`,
      body: `Most of your value sits in SOL or tokens with >$500K DEX liquidity, meaning low slippage if you swap or cash out.`,
    });
  } else if (totalUsd > 0) {
    out.push({
      tone: 'warn',
      title: `${Math.round((1 - coreRatio) * 100)}% sits in thin or volatile tokens`,
      body: `Watch exit liquidity before selling smaller positions—CoinGecko/GeckoTerminal shows narrower pool depth outside your core holdings.`,
    });
  } else {
    out.push({
      tone: 'warn',
      title: 'Fresh or empty wallet detected',
      body: `No priced Mainnet balances found yet. Try one of the live Mainnet demo wallets above or top up via Solana Pay.`,
    });
  }

  if (reclaimableAccounts > 0) {
    out.push({
      tone: 'warn',
      title: `Reclaim ~${reclaimableSol.toFixed(4)} SOL in locked rent`,
      body: `Found ${reclaimableAccounts} non-frozen dust/empty token account${reclaimableAccounts > 1 ? 's' : ''} holding refundable Solana storage rent (~0.00204 SOL each).`,
    });
  } else if (solUi < 0.02) {
    out.push({
      tone: 'risk',
      title: 'Low SOL gas buffer',
      body: `Only ${solUi.toFixed(4)} SOL available for transaction fees. Keep at least 0.02–0.05 SOL so swaps and transfers never stall.`,
    });
  } else {
    out.push({
      tone: 'good',
      title: `Gas buffer & hygiene look clean`,
      body: `${solUi.toFixed(3)} SOL covers hundreds of transactions, with ${tiers.dust.length} dust positions detected.`,
    });
  }

  if (frozenCount > 0) {
    out.push({
      tone: 'risk',
      title: `${frozenCount} frozen token account${frozenCount > 1 ? 's' : ''} detected`,
      body: `Frozen accounts cannot be transferred or closed for rent by your wallet; these are excluded from reclaimable rent above.`,
    });
  } else if (topHolding && totalUsd > 0 && topShare > 0.72) {
    out.push({
      tone: 'warn',
      title: `${Math.round(topShare * 100)}% concentrated in ${topHolding.symbol}`,
      body: `Your 24h move (${pnl24hPct >= 0 ? '+' : ''}${pnl24hPct.toFixed(2)}%) tracks ${topHolding.symbol} closely. Consider keeping stablecoins if you want steadier spending power.`,
    });
  } else {
    out.push({
      tone: pnl24hPct >= 0 ? 'good' : 'warn',
      title: `24h change: ${pnl24hPct >= 0 ? '+' : ''}${pnl24hPct.toFixed(2)}% across ${holdings.length} positions`,
      body: `Tracked live across CoinGecko FX rates and GeckoTerminal Solana liquidity pools with zero API key exposure.`,
    });
  }

  return out.slice(0, 3);
}
