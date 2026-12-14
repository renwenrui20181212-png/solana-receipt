// High-resolution HTML5 Canvas PNG receipt exporter (1080 x 1350)
import { drawQrOnContext } from './qr.js';

export function formatMoney(amount, currency = 'USD', compact = false) {
  if (!Number.isFinite(amount)) return '$0.00';
  if (compact && Math.abs(amount) >= 1000) {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency,
      notation: 'compact',
      maximumFractionDigits: 2,
    }).format(amount);
  }
  const abs = Math.abs(amount);
  const maxFrac = currency === 'JPY' ? 0 : abs > 0 && abs < 0.01 ? 4 : 2;
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency,
    minimumFractionDigits: currency === 'JPY' ? 0 : 2,
    maximumFractionDigits: maxFrac,
  }).format(amount);
}

export function shortAddr(addr = '') {
  if (addr.length <= 12) return addr;
  return `${addr.slice(0, 6)}…${addr.slice(-6)}`;
}

export function renderReceiptPngCanvas(analysis, { solanaPayUri, signatureProof } = {}) {
  const canvas = document.createElement('canvas');
  const W = 1080;
  const H = 1350;
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');

  // Warm ivory outer frame
  ctx.fillStyle = '#EFECE4';
  ctx.fillRect(0, 0, W, H);

  // Inner thermal receipt paper card
  const padX = 72;
  const padY = 56;
  const cardW = W - padX * 2;
  const cardH = H - padY * 2;

  ctx.save();
  ctx.shadowColor = 'rgba(20, 22, 25, 0.12)';
  ctx.shadowBlur = 32;
  ctx.shadowOffsetY = 14;
  ctx.fillStyle = '#FFFFFF';
  roundRect(ctx, padX, padY, cardW, cardH, 24);
  ctx.fill();
  ctx.restore();

  // Top perforated notches
  drawSerratedEdge(ctx, padX + 24, padY, cardW - 48, 10, '#EFECE4', true);
  drawSerratedEdge(ctx, padX + 24, padY + cardH, cardW - 48, 10, '#EFECE4', false);

  const left = padX + 56;
  const right = W - padX - 56;
  const innerW = right - left;
  let y = padY + 68;

  // Header brand + badge
  ctx.fillStyle = '#141619';
  ctx.font = '700 32px -apple-system, BlinkMacSystemFont, "Inter", sans-serif';
  ctx.fillText('SOLANA RECEIPT', left, y);

  // Network / Source pill
  const pillText = analysis.isSnapshot
    ? 'CACHED MAINNET SNAPSHOT'
    : `${analysis.network.toUpperCase()} LIVE CHECKUP`;
  ctx.font = '600 18px ui-monospace, SFMono-Regular, Menlo, monospace';
  const pw = ctx.measureText(pillText).width + 28;
  ctx.fillStyle = analysis.isSnapshot ? '#FEF3C7' : '#E6F5EF';
  roundRect(ctx, right - pw, y - 26, pw, 34, 17);
  ctx.fill();
  ctx.fillStyle = analysis.isSnapshot ? '#92400E' : '#0D8A5A';
  ctx.fillText(pillText, right - pw + 14, y - 3);

  y += 34;
  ctx.fillStyle = '#5E646E';
  ctx.font = '500 20px ui-monospace, SFMono-Regular, Menlo, monospace';
  const dateStr = new Date(analysis.generatedAt).toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
  ctx.fillText(`WALLET: ${shortAddr(analysis.address)}   ·   ${dateStr}`, left, y);

  if (signatureProof?.signaturePreview) {
    y += 32;
    ctx.fillStyle = '#0D8A5A';
    ctx.font = '600 18px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillText(`✓ OWNER VERIFIED ON SOLANA · SIG ${signatureProof.signaturePreview}`, left, y);
  }

  y += 28;
  drawDashedRule(ctx, left, y, innerW);
  y += 46;

  // Total balance + 24h P&L + Health Score badge
  ctx.fillStyle = '#5E646E';
  ctx.font = '600 20px -apple-system, BlinkMacSystemFont, "Inter", sans-serif';
  ctx.fillText(`ESTIMATED LIQUID BALANCE (${analysis.currency})`, left, y);

  y += 58;
  ctx.fillStyle = '#141619';
  ctx.font = '700 60px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.fillText(formatMoney(analysis.totalFiat, analysis.currency), left, y);

  const pnlPrefix = analysis.pnl24hFiat >= 0 ? '+' : '';
  const pnlColor = analysis.pnl24hFiat >= 0 ? '#0D8A5A' : '#C83232';
  y += 36;
  ctx.fillStyle = pnlColor;
  ctx.font = '600 24px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.fillText(
    `24h: ${pnlPrefix}${formatMoney(analysis.pnl24hFiat, analysis.currency)} (${pnlPrefix}${analysis.pnl24hPct.toFixed(2)}%)`,
    left,
    y
  );

  // Health Score box on right
  const scoreBoxW = 284;
  const scoreBoxH = 128;
  const scoreBoxX = right - scoreBoxW;
  const scoreBoxY = y - 108;
  const toneColors = {
    good: { bg: '#ECFDF5', fg: '#0D8A5A', border: '#A7F3D0' },
    warn: { bg: '#FFFBEB', fg: '#B86B00', border: '#FDE68A' },
    risk: { bg: '#FEF2F2', fg: '#C83232', border: '#FECACA' },
  }[analysis.tone];

  ctx.fillStyle = toneColors.bg;
  roundRect(ctx, scoreBoxX, scoreBoxY, scoreBoxW, scoreBoxH, 16);
  ctx.fill();
  ctx.strokeStyle = toneColors.border;
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.fillStyle = toneColors.fg;
  ctx.font = '700 44px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.fillText(`${analysis.healthScore}/100`, scoreBoxX + 22, scoreBoxY + 56);
  ctx.font = '700 18px -apple-system, BlinkMacSystemFont, "Inter", sans-serif';
  ctx.fillText(`GRADE ${analysis.grade} · ${analysis.verdict.toUpperCase()}`, scoreBoxX + 22, scoreBoxY + 94, scoreBoxW - 44);

  y += 36;
  drawDashedRule(ctx, left, y, innerW);
  y += 40;

  // Top 5 Holdings itemized
  ctx.fillStyle = '#141619';
  ctx.font = '700 22px -apple-system, BlinkMacSystemFont, "Inter", sans-serif';
  ctx.fillText(`TOP POSITIONS (${analysis.counts.total} TOTAL · ${analysis.counts.dust} DUST/THIN)`, left, y);
  y += 34;

  const top5 = analysis.holdings.slice(0, 5);
  for (const h of top5) {
    ctx.fillStyle = '#141619';
    ctx.font = '700 23px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillText(h.symbol.slice(0, 10), left, y);

    ctx.fillStyle = '#5E646E';
    ctx.font = '500 20px -apple-system, BlinkMacSystemFont, "Inter", sans-serif';
    ctx.fillText(`${formatAmount(h.uiAmount)} · ${h.label}`, left + 165, y);

    ctx.fillStyle = '#141619';
    ctx.font = '700 23px ui-monospace, SFMono-Regular, Menlo, monospace';
    const valStr = h.priceUsd > 0 ? formatMoney(h.valueFiat, analysis.currency) : 'Unpriced';
    const vw = ctx.measureText(valStr).width;
    ctx.fillText(valStr, right - vw, y);
    y += 42;
  }

  y += 10;
  drawDashedRule(ctx, left, y, innerW);
  y += 42;

  // Key Consumer Takeaways (show all 3 cleanly)
  ctx.fillStyle = '#141619';
  ctx.font = '700 22px -apple-system, BlinkMacSystemFont, "Inter", sans-serif';
  ctx.fillText('CHECKUP HIGHLIGHTS', left, y);
  y += 34;

  for (const tk of analysis.takeaways.slice(0, 3)) {
    ctx.fillStyle = '#141619';
    ctx.font = '700 20px -apple-system, BlinkMacSystemFont, "Inter", sans-serif';
    ctx.fillText(`• ${tk.title}`, left, y, innerW);
    y += 27;
    ctx.fillStyle = '#4B5563';
    ctx.font = '400 18px -apple-system, BlinkMacSystemFont, "Inter", sans-serif';
    const lines = wrapText(ctx, tk.body, innerW - 20).slice(0, 2);
    for (const line of lines) {
      ctx.fillText(line, left + 16, y);
      y += 24;
    }
    y += 10;
  }

  const qrSize = 152;
  const bottomY = padY + cardH - 46 - qrSize;
  drawDashedRule(ctx, left, bottomY - 26, innerW);
  const qrUri = solanaPayUri || `solana:${analysis.address}`;
  drawQrOnContext(ctx, qrUri, left, bottomY, qrSize);

  const infoX = left + qrSize + 28;
  ctx.fillStyle = '#141619';
  ctx.font = '700 22px -apple-system, BlinkMacSystemFont, "Inter", sans-serif';
  ctx.fillText('Scan to pay via Solana Pay', infoX, bottomY + 38);

  ctx.fillStyle = '#4B5563';
  ctx.font = '500 18px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.fillText(`Reclaimable Rent Est: ~${analysis.reclaimableSol.toFixed(4)} SOL`, infoX, bottomY + 72);
  ctx.fillText('Live Pricing & Liquidity: CoinGecko & GeckoTerminal', infoX, bottomY + 104);
  ctx.fillStyle = '#0D8A5A';
  ctx.fillText('solana-receipt · Zero API Keys Stored', infoX, bottomY + 136);

  return canvas;
}

function formatAmount(n) {
  if (n >= 1e6) return `${(n / 1e6).toFixed(2)}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(2)}K`;
  if (n >= 1) return n.toFixed(3);
  if (n === 0) return '0';
  return n.toPrecision(3);
}

function wrapText(ctx, text, maxW) {
  const words = text.split(' ');
  const lines = [];
  let cur = '';
  for (const w of words) {
    const test = cur ? `${cur} ${w}` : w;
    if (ctx.measureText(test).width > maxW && cur) {
      lines.push(cur);
      cur = w;
    } else {
      cur = test;
    }
  }
  if (cur) lines.push(cur);
  return lines;
}

function drawDashedRule(ctx, x, y, w) {
  ctx.save();
  ctx.strokeStyle = '#D5D1C7';
  ctx.lineWidth = 2;
  ctx.setLineDash([8, 8]);
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x + w, y);
  ctx.stroke();
  ctx.restore();
}

function drawSerratedEdge(ctx, startX, edgeY, width, radius, bgColor, top) {
  ctx.save();
  ctx.fillStyle = bgColor;
  const step = radius * 2.8;
  for (let x = startX; x < startX + width; x += step) {
    ctx.beginPath();
    ctx.arc(x + radius, edgeY, radius, 0, Math.PI * 2);
    ctx.fill();
  }
  void top;
  ctx.restore();
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
