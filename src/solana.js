// Solana on-chain data loader, wallet adapter integration, and Solana Pay URI builder.
// Mainnet default combines Jupiter Ultra Lite Balances (HTTP 200 + browser CORS) with
// PublicNode Solana RPC (getBalance + getSignaturesForAddress).
// Devnet or custom Mainnet RPC runs full JSON-RPC getTokenAccountsByOwner across SPL + Token-2022.

export const MAINNET_RPC = 'https://solana-rpc.publicnode.com';
export const DEVNET_RPC = 'https://api.devnet.solana.com';
const JUP_ULTRA_BALANCES = 'https://lite-api.jup.ag/ultra/v1/balances';
const SPL_TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const TOKEN_2022_PROGRAM = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
const BASE58_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export function isValidSolanaAddress(address) {
  return BASE58_RE.test((address || '').trim());
}

async function rpcCall(rpcUrl, method, params, timeoutMs = 10000) {
  const res = await fetch(rpcUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    throw new Error(`RPC HTTP ${res.status} on ${method}`);
  }
  const json = await res.json();
  if (json.error) {
    throw new Error(`RPC ${method} error: ${json.error.message || JSON.stringify(json.error)}`);
  }
  return json.result;
}

async function fetchFullRpcTokenAccounts(rpcUrl, address) {
  const [splRes, t22Res] = await Promise.all([
    rpcCall(rpcUrl, 'getTokenAccountsByOwner', [
      address,
      { programId: SPL_TOKEN_PROGRAM },
      { encoding: 'jsonParsed' },
    ]),
    rpcCall(rpcUrl, 'getTokenAccountsByOwner', [
      address,
      { programId: TOKEN_2022_PROGRAM },
      { encoding: 'jsonParsed' },
    ]).catch(() => ({ value: [] })),
  ]);

  const tokens = [];
  let emptyAccountCount = 0;

  const consume = (items, program) => {
    for (const acc of items || []) {
      const info = acc?.account?.data?.parsed?.info;
      if (!info) continue;
      const uiAmount = Number(info.tokenAmount?.uiAmount || 0);
      const isFrozen = info.state === 'frozen';
      if (uiAmount <= 0) {
        if (!isFrozen) emptyAccountCount += 1;
        continue;
      }
      tokens.push({
        mint: info.mint,
        amount: info.tokenAmount?.amount || '0',
        uiAmount,
        isFrozen,
        program,
      });
    }
  };

  consume(splRes?.value, 'spl');
  consume(t22Res?.value, 'token-2022');
  return { tokens, emptyAccountCount };
}

export async function fetchWalletOnChain(address, { network = 'mainnet', customRpc = '' } = {}) {
  const cleanAddr = (address || '').trim();
  if (!isValidSolanaAddress(cleanAddr)) {
    throw new Error('Invalid Solana address format (expected 32–44 Base58 characters).');
  }

  const useCustom = network === 'mainnet' && customRpc && customRpc.trim().startsWith('http');
  const rpcUrl = network === 'devnet' ? DEVNET_RPC : (useCustom ? customRpc.trim() : MAINNET_RPC);

  const sigPromise = rpcCall(rpcUrl, 'getSignaturesForAddress', [cleanAddr, { limit: 20 }]).catch(() => []);

  // Full JSON-RPC mode on Devnet or when user provided a custom Mainnet RPC
  if (network === 'devnet' || useCustom) {
    const [balRes, tokenData, sigs] = await Promise.all([
      rpcCall(rpcUrl, 'getBalance', [cleanAddr]),
      fetchFullRpcTokenAccounts(rpcUrl, cleanAddr),
      sigPromise,
    ]);
    const latestSig = sigs?.[0] || null;
    return {
      address: cleanAddr,
      network,
      dataMode: useCustom ? 'custom-rpc' : 'devnet-rpc',
      solUi: Number(balRes?.value || 0) / 1e9,
      emptyAccountCount: tokenData.emptyAccountCount,
      tokens: tokenData.tokens,
      recentTxCount: sigs?.length || 0,
      lastTxTime: latestSig?.blockTime ? new Date(latestSig.blockTime * 1000).toISOString() : null,
    };
  }

  // Mainnet Default Mode: Jupiter Ultra Balances + PublicNode RPC confirmation & recent signatures
  const [jupRes, balRes, sigs] = await Promise.all([
    fetch(`${JUP_ULTRA_BALANCES}/${cleanAddr}`, { signal: AbortSignal.timeout(10000) }).then(async (r) => {
      if (!r.ok) throw new Error(`Jupiter balances HTTP ${r.status}`);
      return r.json();
    }),
    rpcCall(MAINNET_RPC, 'getBalance', [cleanAddr]).catch(() => null),
    sigPromise,
  ]);

  const solUi = jupRes?.SOL?.uiAmount != null
    ? Number(jupRes.SOL.uiAmount)
    : Number(balRes?.value || 0) / 1e9;

  const tokens = [];
  for (const [key, val] of Object.entries(jupRes || {})) {
    if (key === 'SOL' || !val) continue;
    const uiAmount = Number(val.uiAmount || 0);
    if (uiAmount <= 0) continue;
    tokens.push({
      mint: key,
      amount: String(val.amount || '0'),
      uiAmount,
      isFrozen: Boolean(val.isFrozen),
      program: 'spl',
    });
  }

  const latestSig = sigs?.[0] || null;
  return {
    address: cleanAddr,
    network: 'mainnet',
    dataMode: 'jup-ultra+publicnode',
    solUi,
    emptyAccountCount: 0,
    tokens,
    recentTxCount: sigs?.length || 0,
    lastTxTime: latestSig?.blockTime ? new Date(latestSig.blockTime * 1000).toISOString() : null,
  };
}

export function detectWallets() {
  const list = [];
  if (typeof window === 'undefined') return list;
  if (window.phantom?.solana?.isPhantom) list.push({ name: 'Phantom', provider: window.phantom.solana });
  if (window.solflare?.isSolflare) list.push({ name: 'Solflare', provider: window.solflare });
  if (window.backpack?.isBackpack) list.push({ name: 'Backpack', provider: window.backpack });
  if (list.length === 0 && window.solana) list.push({ name: 'Solana Wallet', provider: window.solana });
  return list;
}

export async function connectWallet() {
  const wallets = detectWallets();
  if (wallets.length === 0) {
    throw new Error('No browser Solana wallet found (install Phantom or Solflare, or paste any address above).');
  }
  const chosen = wallets[0];
  const resp = await chosen.provider.connect();
  const pubkey = (resp?.publicKey || chosen.provider.publicKey)?.toString();
  if (!pubkey) throw new Error('Wallet connected without returning a public key.');
  return { name: chosen.name, provider: chosen.provider, address: pubkey };
}

export async function signReceiptOwnership(provider, address, summaryLine) {
  if (!provider || typeof provider.signMessage !== 'function') {
    throw new Error('Connected wallet does not support off-chain message signing.');
  }
  const message = [
    'Solana Receipt Ownership Proof',
    `Wallet: ${address}`,
    `Summary: ${summaryLine}`,
    `Timestamp: ${new Date().toISOString()}`,
    'No transaction or asset transfer is authorized by this signature.',
  ].join('\n');
  const encoded = new TextEncoder().encode(message);
  const signed = await provider.signMessage(encoded, 'utf8');
  const sigBytes = signed?.signature || signed;
  const hex = Array.from(sigBytes || [])
    .slice(0, 8)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return {
    message,
    signaturePreview: hex ? `${hex.toUpperCase()}…` : 'SIGNED',
    signedAt: new Date().toISOString(),
  };
}

export function buildSolanaPayUri({ recipient, amount, splToken = '', label = 'Solana Receipt', message = '' }) {
  const params = new URLSearchParams();
  if (amount != null && Number(amount) > 0) {
    params.set('amount', String(Number(amount.toFixed(6))));
  }
  if (splToken) params.set('spl-token', splToken);
  if (label) params.set('label', label);
  if (message) params.set('message', message);
  const qs = params.toString();
  return qs ? `solana:${recipient}?${qs}` : `solana:${recipient}`;
}
