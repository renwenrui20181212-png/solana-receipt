import {
  isValidSolanaAddress,
  fetchWalletOnChain,
  connectWallet,
  signReceiptOwnership,
  buildSolanaPayUri,
} from './solana.js';
import {
  USDC_MINT,
  fetchMarketContext,
  fetchSolanaTokensMarket,
  seedBluechipFallback,
} from './coingecko.js';
import { analyzeWallet, formatCompactNumber } from './analyzer.js';
import { renderQrToCanvas } from './qr.js';
import { renderReceiptPngCanvas, formatMoney, shortAddr } from './receipt-card.js';
import {
  DEMO_WALLETS,
  FALLBACK_MARKET_CONTEXT,
  FALLBACK_WALLET_SNAPSHOTS,
} from './fallback-snapshots.js';

const STORAGE_KEYS = {
  rpc: 'solana_receipt_custom_rpc',
  cgKey: 'solana_receipt_cg_demo_key',
};

const state = {
  address: '',
  network: 'mainnet',
  currency: 'USD',
  tierFilter: 'all',
  customRpc: localStorage.getItem(STORAGE_KEYS.rpc) || '',
  demoApiKey: localStorage.getItem(STORAGE_KEYS.cgKey) || '',
  connectedWallet: null, // { name, provider, address }
  signatureProof: null,  // { message, signaturePreview, signedAt }
  lastRaw: null,         // { address, network, onChain, marketContext, tokenMarkets, isSnapshot, snapshotTimestamp }
  analysis: null,
};

const el = {
  networkToggle: document.getElementById('networkToggle'),
  currencyToggle: document.getElementById('currencyToggle'),
  connectWalletBtn: document.getElementById('connectWalletBtn'),
  openSettingsBtn: document.getElementById('openSettingsBtn'),
  lookupForm: document.getElementById('lookupForm'),
  walletInput: document.getElementById('walletInput'),
  inspectBtn: document.getElementById('inspectBtn'),
  copyShareBtn: document.getElementById('copyShareBtn'),
  demoChips: document.getElementById('demoChips'),
  statusBanner: document.getElementById('statusBanner'),

  rcAddress: document.getElementById('rcAddress'),
  rcMeta: document.getElementById('rcMeta'),
  rcSourceBadge: document.getElementById('rcSourceBadge'),
  rcCurrencyLabel: document.getElementById('rcCurrencyLabel'),
  rcTotalValue: document.getElementById('rcTotalValue'),
  rcPnl: document.getElementById('rcPnl'),
  rcScore: document.getElementById('rcScore'),
  rcGradeBadge: document.getElementById('rcGradeBadge'),
  rcVerdict: document.getElementById('rcVerdict'),
  rcPillars: document.getElementById('rcPillars'),
  rcTakeaways: document.getElementById('rcTakeaways'),
  verifyTitle: document.getElementById('verifyTitle'),
  verifySub: document.getElementById('verifySub'),
  signVerifyBtn: document.getElementById('signVerifyBtn'),
  exportPngBtn: document.getElementById('exportPngBtn'),
  openPayBtn: document.getElementById('openPayBtn'),
  rcTimestamp: document.getElementById('rcTimestamp'),

  kpiCoreShare: document.getElementById('kpiCoreShare'),
  kpiCoreSub: document.getElementById('kpiCoreSub'),
  kpiRent: document.getElementById('kpiRent'),
  kpiRentSub: document.getElementById('kpiRentSub'),
  kpiSolSpot: document.getElementById('kpiSolSpot'),
  kpiSolBal: document.getElementById('kpiSolBal'),
  kpiActivity: document.getElementById('kpiActivity'),
  kpiActivitySub: document.getElementById('kpiActivitySub'),

  chartWrap: document.getElementById('chartWrap'),
  chartSvg: document.getElementById('chartSvg'),
  chartTooltip: document.getElementById('chartTooltip'),

  holdingsSubtitle: document.getElementById('holdingsSubtitle'),
  filterTabs: document.getElementById('filterTabs'),
  holdingsBody: document.getElementById('holdingsBody'),

  payModal: document.getElementById('payModal'),
  closePayBtn: document.getElementById('closePayBtn'),
  payAmountFiat: document.getElementById('payAmountFiat'),
  payFiatCode: document.getElementById('payFiatCode'),
  payAsset: document.getElementById('payAsset'),
  payMemo: document.getElementById('payMemo'),
  payConvertedLabel: document.getElementById('payConvertedLabel'),
  payQrCanvas: document.getElementById('payQrCanvas'),
  payUriText: document.getElementById('payUriText'),
  copyPayUriBtn: document.getElementById('copyPayUriBtn'),
  openWalletPayLink: document.getElementById('openWalletPayLink'),

  settingsModal: document.getElementById('settingsModal'),
  closeSettingsBtn: document.getElementById('closeSettingsBtn'),
  customRpcInput: document.getElementById('customRpcInput'),
  cgKeyInput: document.getElementById('cgKeyInput'),
  clearSettingsBtn: document.getElementById('clearSettingsBtn'),
  saveSettingsBtn: document.getElementById('saveSettingsBtn'),
};

function setStatus(type, msg) {
  if (!msg) {
    el.statusBanner.className = 'status-banner hidden';
    el.statusBanner.textContent = '';
    return;
  }
  el.statusBanner.className = `status-banner ${type}`;
  el.statusBanner.textContent = msg;
}

function renderDemoChips() {
  const chips = DEMO_WALLETS.map((d) => {
    const active = d.address === state.address ? ' active' : '';
    return `<button type="button" class="demo-chip${active}" data-addr="${d.address}" title="${escapeHtml(d.desc)}">${escapeHtml(d.label)}</button>`;
  }).join('');
  el.demoChips.innerHTML = `<span>Try live Mainnet wallets:</span>${chips}`;
}

function escapeHtml(str = '') {
  return String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

async function inspectWallet(address) {
  const cleanAddr = (address || '').trim();
  if (!isValidSolanaAddress(cleanAddr)) {
    setStatus('error', 'Please enter a valid Solana address (32–44 Base58 characters).');
    return;
  }

  state.address = cleanAddr;
  state.signatureProof =
    state.signatureProof && state.connectedWallet?.address === cleanAddr ? state.signatureProof : null;
  el.walletInput.value = cleanAddr;
  renderDemoChips();

  // Keep URL shareable without reload
  try {
    const url = new URL(window.location.href);
    url.searchParams.set('wallet', cleanAddr);
    window.history.replaceState({}, '', url);
  } catch { /* ignore */ }

  el.inspectBtn.disabled = true;
  el.inspectBtn.textContent = 'Checking…';
  setStatus('info', `Fetching live Solana ${state.network} balances + CoinGecko market depth…`);

  let isSnapshot = false;
  let snapshotTimestamp = '';
  let onChain = null;
  let marketContext = null;
  let tokenMarkets = {};

  try {
    const [ocRes, mcRes] = await Promise.allSettled([
      fetchWalletOnChain(cleanAddr, { network: state.network, customRpc: state.customRpc }),
      fetchMarketContext({ demoApiKey: state.demoApiKey }),
    ]);

    if (mcRes.status === 'fulfilled') {
      marketContext = mcRes.value;
    } else {
      marketContext = FALLBACK_MARKET_CONTEXT;
    }

    if (ocRes.status === 'fulfilled') {
      onChain = ocRes.value;
      const mints = onChain.tokens.map((t) => t.mint);
      if (state.network === 'mainnet' && mints.length > 0) {
        try {
          tokenMarkets = await fetchSolanaTokensMarket(mints, marketContext);
        } catch {
          tokenMarkets = seedBluechipFallback(marketContext);
        }
      } else {
        tokenMarkets = seedBluechipFallback(marketContext);
      }

      if (mcRes.status !== 'fulfilled') {
        setStatus('warn', 'CoinGecko live rate limit reached briefly; displaying live on-chain balances with cached FX baseline.');
      } else {
        setStatus(null, '');
      }
    } else {
      const snap = state.network === 'mainnet' ? FALLBACK_WALLET_SNAPSHOTS[cleanAddr] : null;
      if (snap) {
        isSnapshot = true;
        snapshotTimestamp = snap.snapshotTimestamp;
        onChain = snap.onChain;
        tokenMarkets = snap.tokenMarkets;
        setStatus(
          'warn',
          `Live RPC blocked or offline — showing verified cached Mainnet snapshot from ${snapshotTimestamp.slice(0, 16).replace('T', ' ')} UTC.`
        );
      } else {
        throw ocRes.reason || new Error('Unable to reach Solana data endpoints.');
      }
    }

    state.lastRaw = {
      address: cleanAddr,
      network: state.network,
      onChain,
      marketContext,
      tokenMarkets,
      isSnapshot,
      snapshotTimestamp,
    };
    recomputeAndRender();
  } catch (err) {
    setStatus('error', err.message || 'Failed to inspect wallet.');
  } finally {
    el.inspectBtn.disabled = false;
    el.inspectBtn.textContent = 'Inspect Wallet';
  }
}

function recomputeAndRender() {
  if (!state.lastRaw) return;
  state.analysis = analyzeWallet({
    ...state.lastRaw,
    currency: state.currency,
  });
  renderReceipt(state.analysis);
  renderKpis(state.analysis);
  renderChart(state.analysis);
  renderHoldings(state.analysis);
  updateVerifyBox();
  if (!el.payModal.classList.contains('hidden')) {
    refreshSolanaPayQr();
  }
}

function renderReceipt(a) {
  el.rcAddress.textContent = a.address;
  const activityNote = a.lastTxTime
    ? `Active ${a.lastTxTime.slice(0, 10)}`
    : `${a.recentTxCount} recent txs`;
  el.rcMeta.textContent = `${a.network.toUpperCase()} · ${a.counts.total} positions · ${activityNote}`;

  if (a.isSnapshot) {
    el.rcSourceBadge.className = 'badge warn';
    el.rcSourceBadge.textContent = 'SNAPSHOT';
  } else {
    el.rcSourceBadge.className = 'badge good';
    el.rcSourceBadge.textContent = `${a.network.toUpperCase()} LIVE`;
  }

  el.rcCurrencyLabel.textContent = `ESTIMATED LIQUID BALANCE (${a.currency})`;
  el.rcTotalValue.textContent = formatMoney(a.totalFiat, a.currency);

  const prefix = a.pnl24hFiat >= 0 ? '+' : '';
  el.rcPnl.className = `pnl-line ${a.pnl24hFiat >= 0 ? 'pos' : 'neg'}`;
  el.rcPnl.textContent = `24h: ${prefix}${formatMoney(a.pnl24hFiat, a.currency)} (${prefix}${a.pnl24hPct.toFixed(2)}%)`;

  el.rcScore.textContent = `${a.healthScore}/100`;
  el.rcGradeBadge.className = `badge ${a.tone}`;
  el.rcGradeBadge.textContent = `GRADE ${a.grade}`;
  el.rcVerdict.textContent = a.verdict;

  el.rcPillars.innerHTML = a.pillars
    .map((p) => {
      const pct = Math.max(4, Math.round((p.score / p.max) * 100));
      return `
        <div class="pillar">
          <div class="pillar-top">
            <span>${escapeHtml(p.label)}</span>
            <span>${p.score}/${p.max}</span>
          </div>
          <div class="pillar-bar"><div class="pillar-fill" style="width:${pct}%"></div></div>
        </div>`;
    })
    .join('');

  el.rcTakeaways.innerHTML = a.takeaways
    .map(
      (tk) => `
      <div class="takeaway ${tk.tone}">
        <div class="takeaway-title">${escapeHtml(tk.title)}</div>
        <div class="takeaway-body">${escapeHtml(tk.body)}</div>
      </div>`
    )
    .join('');

  const ts = a.isSnapshot ? a.snapshotTimestamp : a.generatedAt;
  el.rcTimestamp.textContent = `${ts.slice(11, 19)} UTC`;
}

function renderKpis(a) {
  const total = a.totalFiat > 0 ? (a.tierFiat.core / a.totalFiat) * 100 : 0;
  el.kpiCoreShare.textContent = `${Math.round(total)}%`;
  el.kpiCoreSub.textContent = `${formatMoney(a.tierFiat.core, a.currency, true)} in ${a.counts.core} core`;

  el.kpiRent.textContent = `${a.reclaimableSol.toFixed(4)} SOL`;
  el.kpiRentSub.textContent = `${a.counts.reclaimableAccounts} closeable (~${formatMoney(a.reclaimableFiat, a.currency)})`;

  el.kpiSolSpot.textContent = formatMoney(a.solPriceFiat, a.currency);
  const solRow = a.holdings.find((h) => h.program === 'native') || a.holdings[0];
  el.kpiSolBal.textContent = `Wallet SOL: ${(solRow?.uiAmount || 0).toFixed(3)} SOL`;

  el.kpiActivity.textContent = `${a.recentTxCount}${a.recentTxCount >= 20 ? '+' : ''} txs`;
  el.kpiActivitySub.textContent = a.counts.frozen > 0
    ? `${a.counts.frozen} frozen token${a.counts.frozen > 1 ? 's' : ''}`
    : (a.lastTxTime ? `Last tx ${a.lastTxTime.slice(0, 10)}` : 'No recent txs');
}

function renderChart(a) {
  const pts = a.curve || [];
  if (pts.length < 2) {
    el.chartSvg.innerHTML = `<text x="380" y="112" text-anchor="middle" fill="#6b7280" font-size="13" font-family="ui-monospace, monospace">No priced 7-day curve available for this wallet yet.</text>`;
    return;
  }

  const W = 760;
  const H = 220;
  const pad = { l: 58, r: 18, t: 18, b: 30 };
  const plotW = W - pad.l - pad.r;
  const plotH = H - pad.t - pad.b;

  const vals = pts.flatMap((p) => [p.portfolioEstFiat, p.solBenchmarkFiat]);
  let minV = Math.min(...vals);
  let maxV = Math.max(...vals);
  if (maxV - minV < 1e-9) {
    minV *= 0.98;
    maxV *= 1.02;
  }
  const margin = (maxV - minV) * 0.12;
  minV = Math.max(0, minV - margin);
  maxV += margin;

  const xAt = (i) => pad.l + (i / (pts.length - 1)) * plotW;
  const yAt = (v) => pad.t + (1 - (v - minV) / (maxV - minV)) * plotH;

  const mixPath = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${xAt(i).toFixed(1)},${yAt(p.portfolioEstFiat).toFixed(1)}`).join(' ');
  const solPath = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${xAt(i).toFixed(1)},${yAt(p.solBenchmarkFiat).toFixed(1)}`).join(' ');
  const areaPath = `${mixPath} L${xAt(pts.length - 1).toFixed(1)},${(pad.t + plotH).toFixed(1)} L${pad.l},${(pad.t + plotH).toFixed(1)} Z`;

  const gridLines = [0, 0.5, 1].map((ratio) => {
    const v = minV + (maxV - minV) * (1 - ratio);
    const y = pad.t + plotH * ratio;
    return `
      <line x1="${pad.l}" y1="${y.toFixed(1)}" x2="${W - pad.r}" y2="${y.toFixed(1)}" stroke="#e7e2d6" stroke-width="1" />
      <text x="${pad.l - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" fill="#6b7280" font-size="11" font-family="ui-monospace, monospace">${formatMoney(v, a.currency, true)}</text>`;
  }).join('');

  const dateLabels = [0, Math.floor((pts.length - 1) / 2), pts.length - 1].map((idx) => {
    const d = new Date(pts[idx].ts);
    const lbl = d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    return `<text x="${xAt(idx).toFixed(1)}" y="${H - 8}" text-anchor="middle" fill="#6b7280" font-size="11" font-family="ui-monospace, monospace">${lbl}</text>`;
  }).join('');

  el.chartSvg.innerHTML = `
    <defs>
      <linearGradient id="mixFill" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#0d8a5a" stop-opacity="0.18" />
        <stop offset="100%" stop-color="#0d8a5a" stop-opacity="0.01" />
      </linearGradient>
    </defs>
    ${gridLines}
    ${dateLabels}
    <path d="${areaPath}" fill="url(#mixFill)" />
    <path d="${solPath}" fill="none" stroke="#9ca3af" stroke-width="2" stroke-dasharray="5 5" />
    <path d="${mixPath}" fill="none" stroke="#0d8a5a" stroke-width="2.75" stroke-linejoin="round" />
    <line id="chartHoverLine" x1="0" y1="${pad.t}" x2="0" y2="${pad.t + plotH}" stroke="#141619" stroke-width="1" stroke-dasharray="3 3" opacity="0" />
    <circle id="chartHoverDot" cx="0" cy="0" r="4.5" fill="#0d8a5a" stroke="#ffffff" stroke-width="2" opacity="0" />
  `;

  el.chartSvg.onmousemove = (evt) => {
    const rect = el.chartSvg.getBoundingClientRect();
    const relX = ((evt.clientX - rect.left) / rect.width) * W;
    const clamped = Math.max(pad.l, Math.min(W - pad.r, relX));
    const idx = Math.round(((clamped - pad.l) / plotW) * (pts.length - 1));
    const pt = pts[idx];
    if (!pt) return;

    const hoverLine = el.chartSvg.querySelector('#chartHoverLine');
    const hoverDot = el.chartSvg.querySelector('#chartHoverDot');
    const cx = xAt(idx);
    const cy = yAt(pt.portfolioEstFiat);
    hoverLine?.setAttribute('x1', cx);
    hoverLine?.setAttribute('x2', cx);
    hoverLine?.setAttribute('opacity', '0.5');
    hoverDot?.setAttribute('cx', cx);
    hoverDot?.setAttribute('cy', cy);
    hoverDot?.setAttribute('opacity', '1');

    const dt = new Date(pt.ts).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
    el.chartTooltip.innerHTML = `
      <div>${dt}</div>
      <div>Your Mix: <strong>${formatMoney(pt.portfolioEstFiat, a.currency)}</strong></div>
      <div>100% SOL: ${formatMoney(pt.solBenchmarkFiat, a.currency)}</div>
    `;
    el.chartTooltip.style.left = `${(cx / W) * 100}%`;
    el.chartTooltip.style.top = `${(cy / H) * 100}%`;
    el.chartTooltip.classList.remove('hidden');
  };

  el.chartSvg.onmouseleave = () => {
    el.chartSvg.querySelector('#chartHoverLine')?.setAttribute('opacity', '0');
    el.chartSvg.querySelector('#chartHoverDot')?.setAttribute('opacity', '0');
    el.chartTooltip.classList.add('hidden');
  };
}

function renderHoldings(a) {
  const buttons = el.filterTabs.querySelectorAll('button');
  const countMap = {
    all: a.counts.total,
    core: a.counts.core,
    volatile: a.counts.volatile,
    dust: a.counts.dust,
  };
  const labelMap = { all: 'All', core: 'Core Liquid', volatile: 'Volatile', dust: 'Thin & Dust' };
  for (const btn of buttons) {
    const t = btn.dataset.tier;
    btn.textContent = `${labelMap[t]} (${countMap[t]})`;
    btn.classList.toggle('active', t === state.tierFilter);
  }

  const rows = state.tierFilter === 'all'
    ? a.holdings
    : a.holdings.filter((h) => h.tier === state.tierFilter);

  if (rows.length === 0) {
    el.holdingsBody.innerHTML = `<tr><td colspan="6" style="text-align:center;color:var(--ink-muted);padding:24px">No positions in this filter tier.</td></tr>`;
    return;
  }

  el.holdingsBody.innerHTML = rows.slice(0, 60).map((h) => {
    const toneClass = h.tier === 'core' ? 'good' : (h.tier === 'volatile' ? 'warn' : 'risk');
    const iconHtml = h.imageUrl
      ? `<img class="token-icon" src="${escapeHtml(h.imageUrl)}" alt="" loading="lazy" onerror="this.style.display='none'" />`
      : `<div class="token-icon">${escapeHtml(h.symbol.slice(0, 2).toUpperCase())}</div>`;

    const chg = h.change24h == null
      ? '<span style="color:var(--ink-muted)">—</span>'
      : `<span style="color:${h.change24h >= 0 ? 'var(--good)' : 'var(--risk)'}">${h.change24h >= 0 ? '+' : ''}${h.change24h.toFixed(2)}%</span>`;

    const valStr = h.priceUsd > 0 ? formatMoney(h.valueFiat, a.currency) : '<span style="color:var(--ink-muted)">Unpriced</span>';
    const liqStr = h.liquidityUsd > 0 ? `$${formatCompactNumber(h.liquidityUsd)}` : '—';
    const frozenTag = h.isFrozen ? `<span class="badge risk" title="Frozen by token issuer">Frozen</span> ` : '';

    return `
      <tr>
        <td>
          <div class="token-cell">
            ${iconHtml}
            <div>
              <div class="token-sym">${escapeHtml(h.symbol)}</div>
              <div class="token-name" title="${escapeHtml(h.name)}">${escapeHtml(h.name)}</div>
            </div>
          </div>
        </td>
        <td class="num">${formatQty(h.uiAmount)}</td>
        <td class="num">${valStr}</td>
        <td class="num">${chg}</td>
        <td class="num">${liqStr}</td>
        <td>${frozenTag}<span class="badge ${toneClass}" title="${escapeHtml(h.reason)}">${escapeHtml(h.label)}</span></td>
      </tr>`;
  }).join('');
}

function formatQty(n) {
  if (n >= 1e6) return `${(n / 1e6).toFixed(2)}M`;
  if (n >= 1e3) return n.toLocaleString('en-US', { maximumFractionDigits: 1 });
  if (n >= 1) return n.toLocaleString('en-US', { maximumFractionDigits: 3 });
  if (n === 0) return '0';
  return n.toPrecision(3);
}

function updateVerifyBox() {
  if (state.signatureProof) {
    el.verifyTitle.textContent = '✓ Owner Verified on Solana';
    el.verifySub.textContent = `Signed ${state.signatureProof.signedAt.slice(11, 19)} UTC · Proof ${state.signatureProof.signaturePreview}`;
    el.signVerifyBtn.textContent = 'Re-sign';
    return;
  }
  el.verifyTitle.textContent = 'Verify receipt ownership';
  if (state.connectedWallet) {
    el.verifySub.textContent = `Connected ${state.connectedWallet.name} (${shortAddr(state.connectedWallet.address)}) — sign free proof for receipt & PNG.`;
  } else {
    el.verifySub.textContent = 'Connect Phantom / Solflare & sign a free off-chain message to stamp this receipt.';
  }
  el.signVerifyBtn.textContent = 'Sign Proof';
}

function refreshSolanaPayQr() {
  if (!state.analysis) return;
  const fiatVal = Number(el.payAmountFiat.value || 0);
  const asset = el.payAsset.value;
  const memo = (el.payMemo.value || 'Solana Receipt Payment').trim();

  el.payFiatCode.textContent = state.currency;
  const fx = state.analysis.fxRate || 1;
  const solUsd = state.analysis.solPriceUsd || 1;
  const usdAmount = fiatVal / fx;

  let assetAmount = 0;
  let splToken = '';
  if (asset === 'SOL') {
    assetAmount = solUsd > 0 ? usdAmount / solUsd : 0;
    el.payConvertedLabel.textContent = `${formatMoney(fiatVal, state.currency)} ≈ ${assetAmount.toFixed(4)} SOL (CoinGecko spot)`;
  } else {
    assetAmount = usdAmount;
    splToken = USDC_MINT;
    el.payConvertedLabel.textContent = `${formatMoney(fiatVal, state.currency)} ≈ ${assetAmount.toFixed(2)} USDC`;
  }

  const uri = buildSolanaPayUri({
    recipient: state.analysis.address,
    amount: assetAmount,
    splToken,
    label: 'Solana Receipt',
    message: memo,
  });

  renderQrToCanvas(el.payQrCanvas, uri, { size: 220 });
  el.payUriText.textContent = uri;
  el.openWalletPayLink.href = uri;
}

// Event Listeners
el.lookupForm.addEventListener('submit', (e) => {
  e.preventDefault();
  inspectWallet(el.walletInput.value);
});

el.demoChips.addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-addr]');
  if (!btn) return;
  inspectWallet(btn.dataset.addr);
});

el.networkToggle.addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-network]');
  if (!btn || btn.dataset.network === state.network) return;
  state.network = btn.dataset.network;
  for (const b of el.networkToggle.querySelectorAll('button')) {
    b.classList.toggle('active', b.dataset.network === state.network);
  }
  inspectWallet(state.address || DEMO_WALLETS[0].address);
});

el.currencyToggle.addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-currency]');
  if (!btn || btn.dataset.currency === state.currency) return;
  state.currency = btn.dataset.currency;
  for (const b of el.currencyToggle.querySelectorAll('button')) {
    b.classList.toggle('active', b.dataset.currency === state.currency);
  }
  recomputeAndRender();
});

el.filterTabs.addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-tier]');
  if (!btn) return;
  state.tierFilter = btn.dataset.tier;
  if (state.analysis) renderHoldings(state.analysis);
});

el.copyShareBtn.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(window.location.href);
    el.copyShareBtn.textContent = 'Copied!';
    setTimeout(() => { el.copyShareBtn.textContent = 'Copy Link'; }, 1400);
  } catch {
    setStatus('info', `Share URL: ${window.location.href}`);
  }
});

el.connectWalletBtn.addEventListener('click', async () => {
  if (state.connectedWallet) {
    inspectWallet(state.connectedWallet.address);
    return;
  }
  try {
    const connected = await connectWallet();
    state.connectedWallet = connected;
    el.connectWalletBtn.textContent = `${connected.name}: ${shortAddr(connected.address)}`;
    updateVerifyBox();
    await inspectWallet(connected.address);
  } catch (err) {
    setStatus('warn', err.message);
  }
});

el.signVerifyBtn.addEventListener('click', async () => {
  try {
    if (!state.connectedWallet) {
      state.connectedWallet = await connectWallet();
      el.connectWalletBtn.textContent = `${state.connectedWallet.name}: ${shortAddr(state.connectedWallet.address)}`;
    }
    if (state.connectedWallet.address !== state.address) {
      await inspectWallet(state.connectedWallet.address);
    }
    const summary = `${formatMoney(state.analysis?.totalFiat || 0, state.currency)} · Score ${state.analysis?.healthScore || 0}/100`;
    state.signatureProof = await signReceiptOwnership(state.connectedWallet.provider, state.connectedWallet.address, summary);
    updateVerifyBox();
    setStatus('info', `Receipt stamped with Solana signature ${state.signatureProof.signaturePreview}`);
  } catch (err) {
    setStatus('warn', err.message);
  }
});

el.exportPngBtn.addEventListener('click', () => {
  if (!state.analysis) return;
  const uri = buildSolanaPayUri({ recipient: state.analysis.address, label: 'Solana Receipt' });
  const canvas = renderReceiptPngCanvas(state.analysis, {
    solanaPayUri: uri,
    signatureProof: state.signatureProof,
  });
  const link = document.createElement('a');
  link.download = `solana-receipt-${state.analysis.address.slice(0, 8)}.png`;
  link.href = canvas.toDataURL('image/png');
  link.click();
});

// Solana Pay Modal
el.openPayBtn.addEventListener('click', () => {
  if (!state.analysis) return;
  el.payModal.classList.remove('hidden');
  refreshSolanaPayQr();
});
el.closePayBtn.addEventListener('click', () => el.payModal.classList.add('hidden'));
el.payModal.addEventListener('click', (e) => {
  if (e.target === el.payModal) el.payModal.classList.add('hidden');
});
el.payAmountFiat.addEventListener('input', refreshSolanaPayQr);
el.payAsset.addEventListener('change', refreshSolanaPayQr);
el.payMemo.addEventListener('input', refreshSolanaPayQr);
el.copyPayUriBtn.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(el.payUriText.textContent);
    el.copyPayUriBtn.textContent = 'Copied URI!';
    setTimeout(() => { el.copyPayUriBtn.textContent = 'Copy Solana Pay URI'; }, 1400);
  } catch { /* ignore */ }
});

// Settings Modal
el.openSettingsBtn.addEventListener('click', () => {
  el.customRpcInput.value = state.customRpc;
  el.cgKeyInput.value = state.demoApiKey;
  el.settingsModal.classList.remove('hidden');
});
el.closeSettingsBtn.addEventListener('click', () => el.settingsModal.classList.add('hidden'));
el.settingsModal.addEventListener('click', (e) => {
  if (e.target === el.settingsModal) el.settingsModal.classList.add('hidden');
});
el.clearSettingsBtn.addEventListener('click', () => {
  localStorage.removeItem(STORAGE_KEYS.rpc);
  localStorage.removeItem(STORAGE_KEYS.cgKey);
  state.customRpc = '';
  state.demoApiKey = '';
  el.customRpcInput.value = '';
  el.cgKeyInput.value = '';
  el.settingsModal.classList.add('hidden');
  inspectWallet(state.address || DEMO_WALLETS[0].address);
});
el.saveSettingsBtn.addEventListener('click', () => {
  state.customRpc = el.customRpcInput.value.trim();
  state.demoApiKey = el.cgKeyInput.value.trim();
  if (state.customRpc) localStorage.setItem(STORAGE_KEYS.rpc, state.customRpc);
  else localStorage.removeItem(STORAGE_KEYS.rpc);
  if (state.demoApiKey) localStorage.setItem(STORAGE_KEYS.cgKey, state.demoApiKey);
  else localStorage.removeItem(STORAGE_KEYS.cgKey);
  el.settingsModal.classList.add('hidden');
  inspectWallet(state.address || DEMO_WALLETS[0].address);
});

// Expose read-only inspection & PNG export helper
window.__solanaReceipt = {
  getAnalysis: () => state.analysis,
  exportPngDataUrl: () => {
    if (!state.analysis) return null;
    const uri = buildSolanaPayUri({ recipient: state.analysis.address, label: 'Solana Receipt' });
    return renderReceiptPngCanvas(state.analysis, {
      solanaPayUri: uri,
      signatureProof: state.signatureProof,
    }).toDataURL('image/png');
  },
};

// Boot from URL query param ?wallet=... or default demo wallet
const initialParam = new URLSearchParams(window.location.search).get('wallet');
const initialAddr = isValidSolanaAddress(initialParam) ? initialParam : DEMO_WALLETS[0].address;
renderDemoChips();
inspectWallet(initialAddr);
