# Solana Receipt

**Turn any Solana wallet into a plain-English financial health receipt—backed by live CoinGecko market/FX data, GeckoTerminal pool liquidity depth, Solana Pay QR requests, and downloadable PNG receipts.**

Built fresh from scratch for the **CoinGecko × Superteam Long Tail Hackathon** (*Consumer Apps* track, 1–15 Dec 2026).

- **Live Web App (GitHub Pages):** https://renwenrui20181212-png.github.io/solana-receipt/
- **Public GitHub Repo:** https://github.com/renwenrui20181212-png/solana-receipt
- **Demo Video (<= 3 min):** _[Upload `demo/solana-receipt-demo.mp4` to YouTube/Loom/X and paste link here]_

---

## Screenshots

| Wallet Receipt & 7-Day Benchmark | Dust & Liquidity Checkup |
|---|---|
| ![Wallet Checkup Overview](assets/1-overview.png) | ![Holdings & Dust Checkup](assets/2-holdings-dust.png) |

| Live CoinGecko Solana Pay QR | Exported PNG Receipt Card |
|---|---|
| ![Solana Pay QR Modal](assets/3-solana-pay.png) | ![Exported Shareable PNG Receipt](assets/4-exported-receipt.png) |

---

## Why Consumer Users Need This

Newer Solana users see dozens of unfamiliar SPL tokens, airdrops, frozen scam tokens, and fragmented balances inside wallet extensions—without knowing which tokens actually have enough liquidity to sell, how much rent is locked inside empty or dust accounts, or what their portfolio is worth in their local currency.

**Solana Receipt** translates any public Solana address (or connected wallet) into an intuitive thermal-style receipt card:
- **0–100 Wallet Health Score (`A+` to `D`)** across 4 transparent pillars: Liquidity Depth, Balance & Gas Buffer, Account Hygiene, and Stability.
- **3 Plain-English Takeaways** tailored to the wallet's actual balances, concentration, gas safety, and frozen/dust accounts.
- **Reclaimable Rent Audit** estimating refundable SOL locked in closeable non-frozen dust/empty token accounts (`0.00203928 SOL` per token account).
- **One-Click Shareable PNG Receipt + Solana Pay QR** with live CoinGecko fiat-to-SOL/USDC conversion.

---

## How CoinGecko API is Used

Solana Receipt relies on **CoinGecko API v3** and **GeckoTerminal Onchain API** for every valuation, FX conversion, risk classification, and benchmark curve:

1. **Multi-Fiat Spot Prices & 24h Changes (`GET /api/v3/simple/price`)**
   - Fetches real-time prices and 24-hour percentage moves for `solana`, `usd-coin`, `tether`, `jupiter-exchange-solana`, `bonk`, `jito-governance-token`, and `msol` across `USD`, `EUR`, `CNY`, and `JPY` to compute live FX rates and 24h portfolio P&L.
2. **7-Day Market Benchmark (`GET /api/v3/coins/solana/market_chart?vs_currency=usd&days=7`)**
   - Powers the interactive 7-day SVG comparison chart ("Your Mix vs. If Held 100% SOL") using hourly historical CoinGecko market data.
3. **Batch Onchain Solana Token Pricing & Liquidity Depth (`GET https://api.geckoterminal.com/api/v2/networks/solana/tokens/multi/{mints}?include=top_pools`)**
   - Looks up SPL and Token-2022 mint addresses against live Solana DEX pools to retrieve `price_usd`, `total_reserve_in_usd` (pool depth), 24h trading volume, token icons, and base/quote-corrected 24h price change percentages.
   - Pool liquidity directly determines whether a token is classified as **Core Liquid (`>=$500K` pool depth)**, **Volatile / Long-Tail (`$10K–$499K`)**, or **Thin & Dust (`<$10K` or `<$1.00`)**.
4. **Strict Zero-Key-Leak Design**
   - Zero API keys exist in this repository. Users may optionally paste a CoinGecko Demo API key (`x-cg-demo-api-key`) into the in-browser Settings drawer, persisted strictly in local browser `localStorage`.

---

## How Solana is Used

1. **Live Mainnet & Devnet Wallet Inspection (`src/solana.js`)**
   - **Mainnet Default:** Queries SPL & Token-2022 balances (including `isFrozen` account state) via Jupiter Ultra Balances API (`https://lite-api.jup.ag/ultra/v1/balances/{address}`) alongside live Solana Mainnet JSON-RPC (`https://solana-rpc.publicnode.com`) calls for `getBalance` and `getSignaturesForAddress` (`limit: 20` for recent activity timestamps).
   - **Devnet & Custom Mainnet RPC:** Supports direct JSON-RPC `getTokenAccountsByOwner` across both `TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA` (SPL Token) and `TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb` (Token-2022), including exact detection of zero-balance empty accounts.
2. **Wallet Connect & Off-Chain Receipt Ownership Proof**
   - Connects natively to **Phantom**, **Solflare**, or **Backpack** browser extensions and calls `signMessage` (zero gas, zero asset transfer) to stamp `Owner Verified on Solana` directly onto the live receipt and exported PNG.
3. **Solana Pay Standard QR Generator (`src/qr.js`)**
   - Generates scannable ISO/IEC 18004 Byte-mode QR codes encoding standards-compliant `solana:<recipient>?amount=...&spl-token=...&label=...&message=...` URIs for both SOL and SPL USDC using live CoinGecko spot prices.

---

## Local Setup

Solana Receipt is a zero-build, pure ES-module static web app. No bundler or secrets are required:

```bash
git clone https://github.com/renwenrui20181212-png/solana-receipt.git
cd solana-receipt
cp .env.example .env   # Optional reference only; no keys needed to run
python3 -m http.server 8080
```

Then open `http://localhost:8080/` in your browser (note: ESM `type="module"` requires serving over HTTP rather than opening `index.html` directly via `file://`).

---

## Attribution

Market prices, multi-currency FX rates, 7-day charts, and Solana DEX pool liquidity depth are powered by **[CoinGecko API](https://www.coingecko.com/en/api)** and **[GeckoTerminal](https://www.geckoterminal.com/)**.
