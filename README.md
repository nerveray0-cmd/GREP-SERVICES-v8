# GREP Services

GREP Services is a mobile money and agent liquidity platform designed for Zimbabwe (supporting **USD** and **ZiG**), pairing instant customer-to-agent service matching with an agent workspace for balances, products and services, physical stock movements, confirmed transactions, and **CAIMEx AI** operational and reporting assistance.

## Application Architecture

* **Backend (`server.js`):** Node.js / Express HTTP API backed by Supabase PostgreSQL (`@supabase/supabase-js`) and CAIMEx AI (`https://api.caimex.ai/v1` with model `caimex/auto`).
* **Frontend (`public/index.html`):** Single-page web interface using Leaflet maps (`leaflet`) for client/agent location pinning and booth discovery, plus client and agent workspace screens.
* **Database Schema & Reset Scripts (`supabase/schema.sql`, `supabase/reset_and_setup.sql`):** PostgreSQL tables, indexes, commission rules, and Row Level Security (RLS) policies in schema `public`.
* **Automated Tests (`tests/financial.test.js`):** Node test runner (`node --test`) suite verifying key/ID normalization, stock isolation, historical transaction snapshots, currency separation, idempotency/failure guards, and schema/CAIMEx references.

## Features and Workflows

* **Customer Service Discovery & Live Request Tracking:** Clients submit service requests (cash-out, cash-in, airtime, new line registration, SIM replacement, or airtime wholesale) using typed location, GPS, or a map pin. Requests are routed to the nearest online agents offering that service, with live polling for agent offers, unavailability notices, directions notifications, cancellation, and completion.
* **Agent Registration, Authentication & Multitasking Workspace:** Agents register with booth details, services, and a confirmed map/GPS pin to receive a one-time generated private code, then sign in with phone number and private code to manage incoming requests, balances, transactions, reports, inventory, and products/services.
* **Cash & EcoCash Float Control:** Tracks `physical_cash` and `ecocash_float` per agent and currency (`USD` and `ZiG`), recording opening balances and reconciliations in `balance_ledger`.

## Products & Services Configuration

* `public.products_services` is the authoritative source for configured products and services (`id`, `agent_id`, `kind`, `item_type`, `item_key`, `name`, `description`, `currency`, `unit_cost`, `sell_price`, `is_active`, `created_at`, `updated_at`).
* Separate denominations (such as separate airtime denominations or different currencies) are stored as distinct entries per agent, type, normalized `item_key`, and currency (`USD` or `ZiG`).
* Creating or updating a physical product provisions a zero-balance `inventory` row for that `product_id` (without overwriting existing stock balances).
* `public.agent_pricing` remains in the schema for compatibility with legacy readers, while `products_services` serves as the authoritative catalogue for product/service pricing and availability.

## Inventory and Stock Movement Management

* `public.inventory` tracks physical stock balances linked per agent and `product_id` (`unique (agent_id, product_id)`), keeping denominations and items isolated from one another.
* `public.stock_movements` records auditable stock history (`opening`, `stock_in`, `sale`, `adjustment`) with `quantity_delta`, `resulting_stock`, `reference_note`, `transaction_id`, and `created_at`.
* Recording stock received in the Inventory tab increments stock for the selected product and appends a `stock_movements` entry; form inputs are cleared after a successful save and preserved if validation or submission fails.

## Transactions and Financial Calculations

* Confirmed transactions are stored in `public.transactions` with line-item snapshots in `public.transaction_items` so later price updates in `products_services` do not alter historical transaction profit or earnings snapshots.
* Financial breakdowns separate agent commission, product profit, customer fees, net agent earnings, and IMTT (`imtt_amount`, tracked separately from agent profit) by currency (`USD` and `ZiG`).
* `/api/agent/transactions` validates balance and stock sufficiency before writing, supports idempotency keys (`idempotency_key` or `x-idempotency-key`) to prevent duplicate submissions, and rolls back/compensates balance or transaction writes if a subsequent step fails.

## CAIMEx Integration

* All AI features use the CAIMEx API endpoint (`https://api.caimex.ai/v1/chat/completions`), model (`caimex/auto` by default via `CAIMEX_MODEL`), and `CAIMEX_API_KEY`.
* CAIMEx powers client request intent parsing, agent operational capability checks/responses (`/api/agent/ai-operational-assist`), natural-language transaction parsing (`/api/agent/ai-parse-transaction`), and all-time financial reporting / expense draft preparation (`/api/agent/ai-report`).
* AI enquiries read agent-scoped records without inventing prices or mutating stock or balances; operational expenses are saved only after explicit confirmation via `/api/agent/expenses`.

## Supabase Database Setup

1. Open your existing Supabase project in the Supabase SQL Editor.
2. To wipe existing application tables/test records and create the clean schema in one run, copy and execute `supabase/reset_and_setup.sql`.
3. To inspect or apply the non-destructive table/policy definitions, refer to `supabase/schema.sql`.

## Environment Variables

Create a `.env` file (or configure secrets in your deployment/Codespaces environment) based on `.env.example`:

* `SUPABASE_URL` — Your existing Supabase project URL.
* `SUPABASE_PUBLISHABLE_KEY` (or `SUPABASE_ANON_KEY`) — Public/publishable Supabase key.
* `SUPABASE_SERVICE_ROLE_KEY` — Server-side Supabase service role key.
* `CAIMEX_API_KEY` — API key for `https://api.caimex.ai/v1`.
* `CAIMEX_BASE_URL` — Optional override (defaults to `https://api.caimex.ai/v1`).
* `CAIMEX_MODEL` — Optional override (defaults to `caimex/auto`).
* `PORT` — Optional HTTP port (defaults to `3000`).

## GitHub Codespaces Setup

1. Open the existing repository in GitHub Codespaces.
2. Add `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, and `CAIMEX_API_KEY` in GitHub Codespaces secrets (or a local `.env` file excluded from version control).
3. Run `npm install` and `npm start` (or `node server.js`).

## Installation and Running Instructions

```bash
npm install
npm start
```

## Testing Instructions

```bash
node --check server.js
node --test tests/financial.test.js
```

## Security Considerations

* Never commit `.env`, API keys (`CAIMEX_API_KEY`), or `SUPABASE_SERVICE_ROLE_KEY` to source control or include them in distribution archives.
* Agent private codes are stored as SHA-256 hashes and verified using `crypto.timingSafeEqual`; agent endpoints require authentication and enforce `agent_id` ownership checks.
* Row Level Security (RLS) is enabled on application tables in `supabase/reset_and_setup.sql` and `supabase/schema.sql`.
