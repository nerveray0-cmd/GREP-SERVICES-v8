-- GREP Services v7 - Clean Database Reset & Fresh Schema Setup
-- Keeps existing Supabase project & credentials; resets application tables cleanly.

begin;

-- 1. Drop existing application tables in dependency-safe order
drop table if exists public.audit_logs cascade;
drop table if exists public.expenses cascade;
drop table if exists public.commission_rules cascade;
drop table if exists public.balance_ledger cascade;
drop table if exists public.financial_balances cascade;
drop table if exists public.stock_movements cascade;
drop table if exists public.inventory_movements cascade;
drop table if exists public.inventory cascade;
drop table if exists public.products_services cascade;
drop table if exists public.transaction_items cascade;
drop table if exists public.transactions cascade;
drop table if exists public.notifications cascade;
drop table if exists public.request_updates cascade;
drop table if exists public.client_requests cascade;
drop table if exists public.agent_pricing cascade;
drop table if exists public.agent_services cascade;
drop table if exists public.agents cascade;
drop table if exists public.profiles cascade;

create extension if not exists pgcrypto;

-- 2. Profiles & Agents
create table public.profiles (
  id uuid primary key default gen_random_uuid(),
  auth_user_id uuid unique,
  full_name text not null,
  phone text unique,
  role text not null default 'client' check (role in ('client', 'agent', 'admin')),
  created_at timestamptz not null default now()
);

create table public.agents (
  id text primary key,
  profile_id uuid references public.profiles(id) on delete set null,
  owner_auth_id uuid,
  name text not null,
  business text not null,
  phone text unique not null,
  area text not null,
  lat double precision not null,
  lng double precision not null,
  hours text not null default '08:00-17:30',
  online boolean not null default true,
  code_hash text not null,
  created_at timestamptz not null default now()
);

-- 3. Agent Services & Authoritative Products / Services Catalogue
create table public.agent_services (
  id bigserial primary key,
  agent_id text not null references public.agents(id) on delete cascade,
  service_code text not null check (
    service_code in ('cash_out','cash_in','airtime','line_reg','line_replace','airtime_wholesale')
  ),
  enabled boolean not null default true,
  unique (agent_id, service_code)
);

create table public.products_services (
  id text primary key,
  agent_id text not null references public.agents(id) on delete cascade,
  kind text not null default 'product' check (kind in ('product', 'service')),
  item_type text not null check (
    item_type in (
      'airtime',
      'sim_card',
      'product',
      'service',
      'line_reg',
      'line_replace',
      'cash_in',
      'cash_out',
      'airtime_wholesale'
    )
  ),
  item_key text not null,
  name text not null,
  description text,
  currency text not null default 'USD' check (currency in ('USD', 'ZiG')),
  unit_cost numeric(12,2) not null default 0 check (unit_cost >= 0),
  sell_price numeric(12,2) not null default 0 check (sell_price >= 0),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index idx_products_services_agent_kind
  on public.products_services (agent_id, kind, is_active);

create unique index uq_products_services_agent_type_key_curr
  on public.products_services (agent_id, item_type, lower(trim(item_key)), currency);

create table public.agent_pricing (
  id bigserial primary key,
  agent_id text not null references public.agents(id) on delete cascade,
  product_id text references public.products_services(id) on delete cascade,
  item_type text not null check (item_type in ('service','airtime_denomination','sim_card')),
  item_key text not null,
  currency text not null default 'USD' check (currency in ('USD','ZiG')),
  cost_price numeric(12,2) not null default 0,
  sell_price numeric(12,2) not null default 0,
  updated_at timestamptz not null default now(),
  unique (agent_id, item_type, item_key, currency)
);

-- 4. Client Requests, Offers & Notifications
create table public.client_requests (
  id text primary key,
  client_profile_id uuid references public.profiles(id) on delete set null,
  client_auth_id uuid,
  status text not null default 'open' check (status in ('open','accepted','cancelled','completed','reviewed')),
  journey_status text not null default 'searching' check (journey_status in ('searching','offers_received','client_on_way','completed','cancelled')),
  raw_query text not null,
  service_code text not null,
  service_label text not null,
  requested_amount numeric(12,2),
  currency text not null default 'USD' check (currency in ('USD','ZiG')),
  language text not null default 'en' check (language in ('en','sn','nd')),
  location_mode text not null default 'text',
  location_label text not null,
  lat double precision not null,
  lng double precision not null,
  top_count int not null default 3,
  notified_agent_ids text[] not null default '{}',
  accepted_agent_id text references public.agents(id) on delete set null,
  cancelled_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.request_updates (
  id bigserial primary key,
  request_id text not null references public.client_requests(id) on delete cascade,
  agent_id text not null references public.agents(id) on delete cascade,
  update_type text not null default 'offer' check (update_type in ('offer','unavailable','client_on_way','cancelled','completed')),
  unavailable_reason text check (unavailable_reason in ('insufficient_cash','insufficient_float','service_unavailable','insufficient_inventory')),
  available_amount numeric(12,2),
  offer_summary text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (request_id, agent_id)
);

create table public.notifications (
  id bigserial primary key,
  recipient_role text not null check (recipient_role in ('client','agent')),
  recipient_agent_id text references public.agents(id) on delete cascade,
  recipient_request_id text references public.client_requests(id) on delete cascade,
  event_type text not null,
  title text not null,
  message text not null,
  is_read boolean not null default false,
  created_at timestamptz not null default now()
);

-- 5. Transactions & Line Items (Snapshot prices preserved on confirmation)
create table public.transactions (
  id bigserial primary key,
  agent_id text not null references public.agents(id) on delete cascade,
  request_id text references public.client_requests(id) on delete set null,
  category text not null check (category in ('cash_in','cash_out','airtime_sale','line_reg','line_replace','other_service','other_product')),
  description text not null,
  currency text not null default 'USD' check (currency in ('USD','ZiG')),
  principal_amount numeric(12,2) not null default 0,
  amount_received numeric(12,2) not null default 0,
  unit_cost numeric(12,2) not null default 0,
  customer_fee numeric(12,2) not null default 0,
  commission_amount numeric(12,2) not null default 0,
  imtt_amount numeric(12,2) not null default 0,
  product_profit numeric(12,2) not null default 0,
  net_agent_earnings numeric(12,2) not null default 0,
  payment_method text not null default 'ecocash',
  status text not null default 'confirmed' check (status in ('confirmed','voided')),
  raw_ai_prompt text,
  occurred_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create table public.transaction_items (
  id bigserial primary key,
  transaction_id bigint not null references public.transactions(id) on delete cascade,
  product_id text references public.products_services(id) on delete set null,
  item_type text not null,
  item_key text not null,
  currency text not null default 'USD' check (currency in ('USD','ZiG')),
  quantity numeric(12,2) not null default 1,
  unit_cost numeric(12,2) not null default 0,
  unit_price numeric(12,2) not null default 0,
  line_profit numeric(12,2) not null default 0
);

-- 6. Physical Inventory & Auditable Stock Movements
create table public.inventory (
  id bigserial primary key,
  agent_id text not null references public.agents(id) on delete cascade,
  product_id text not null references public.products_services(id) on delete restrict,
  item_type text not null check (item_type in ('airtime','sim_card','product')),
  item_key text not null,
  label text not null,
  currency text not null default 'USD' check (currency in ('USD','ZiG')),
  initial_stock numeric(12,2) not null default 0 check (initial_stock >= 0),
  current_stock numeric(12,2) not null default 0 check (current_stock >= 0),
  alert_threshold_pct numeric(5,2) not null default 25.00,
  updated_at timestamptz not null default now(),
  unique (agent_id, product_id)
);

create index idx_inventory_agent_type
  on public.inventory (agent_id, item_type);

create table public.stock_movements (
  id bigserial primary key,
  agent_id text not null references public.agents(id) on delete cascade,
  product_id text not null references public.products_services(id) on delete restrict,
  inventory_id bigint not null references public.inventory(id) on delete cascade,
  transaction_id bigint references public.transactions(id) on delete set null,
  movement_type text not null check (movement_type in ('opening', 'stock_in', 'sale', 'adjustment')),
  quantity_delta numeric(12,2) not null,
  resulting_stock numeric(12,2) not null check (resulting_stock >= 0),
  reference_note text,
  created_at timestamptz not null default now()
);

create index idx_stock_movements_agent_product_created
  on public.stock_movements (agent_id, product_id, created_at desc);

-- 7. Financial Balances, Ledger, Commission Rules, Expenses & Audit Logs
create table public.financial_balances (
  id bigserial primary key,
  agent_id text not null references public.agents(id) on delete cascade,
  currency text not null default 'USD' check (currency in ('USD','ZiG')),
  physical_cash numeric(12,2) not null default 0,
  ecocash_float numeric(12,2) not null default 0,
  last_reconciled_at timestamptz,
  updated_at timestamptz not null default now(),
  unique (agent_id, currency)
);

create table public.balance_ledger (
  id bigserial primary key,
  agent_id text not null references public.agents(id) on delete cascade,
  transaction_id bigint references public.transactions(id) on delete set null,
  currency text not null default 'USD' check (currency in ('USD','ZiG')),
  entry_type text not null check (entry_type in ('opening','cash_in','cash_out','airtime_sale','service_fee','reconciliation')),
  cash_delta numeric(12,2) not null default 0,
  float_delta numeric(12,2) not null default 0,
  resulting_cash numeric(12,2) not null default 0,
  resulting_float numeric(12,2) not null default 0,
  note text,
  created_at timestamptz not null default now()
);

create table public.commission_rules (
  id bigserial primary key,
  rule_code text unique not null default 'ecocash_default',
  commission_rate numeric(6,5) not null default 0.01300,
  imtt_rate numeric(6,5) not null default 0.02000,
  max_fee_cap numeric(12,2) not null default 500.00,
  cap_applies_to text not null default 'configurable_rule_pending_verification',
  is_active boolean not null default true,
  updated_at timestamptz not null default now()
);

insert into public.commission_rules (rule_code, commission_rate, imtt_rate, max_fee_cap, cap_applies_to, is_active)
values ('ecocash_default', 0.01300, 0.02000, 500.00, 'configurable_rule_pending_verification', true)
on conflict (rule_code) do nothing;

create table public.expenses (
  id bigserial primary key,
  agent_id text not null references public.agents(id) on delete cascade,
  category text not null,
  amount numeric(12,2) not null,
  currency text not null default 'USD' check (currency in ('USD','ZiG')),
  note text,
  incurred_at timestamptz not null default now()
);

create table public.audit_logs (
  id bigserial primary key,
  actor_role text not null,
  actor_id text,
  action text not null,
  entity_type text not null,
  entity_id text,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

-- 8. Row Level Security Policies
alter table public.profiles enable row level security;
alter table public.agents enable row level security;
alter table public.agent_services enable row level security;
alter table public.products_services enable row level security;
alter table public.agent_pricing enable row level security;
alter table public.client_requests enable row level security;
alter table public.request_updates enable row level security;
alter table public.notifications enable row level security;
alter table public.transactions enable row level security;
alter table public.transaction_items enable row level security;
alter table public.inventory enable row level security;
alter table public.stock_movements enable row level security;
alter table public.financial_balances enable row level security;
alter table public.balance_ledger enable row level security;
alter table public.commission_rules enable row level security;
alter table public.expenses enable row level security;
alter table public.audit_logs enable row level security;

create policy "public_read_online_agents" on public.agents for select using (online = true);
create policy "public_read_enabled_services" on public.agent_services for select using (enabled = true);
create policy "public_read_active_commission_rules" on public.commission_rules for select using (is_active = true);

create policy "owner_profiles_access" on public.profiles for all
  using (auth.uid() = auth_user_id) with check (auth.uid() = auth_user_id);

create policy "owner_products_services_access" on public.products_services for all
  using (exists (select 1 from public.agents a where a.id = agent_id and a.owner_auth_id = auth.uid()))
  with check (exists (select 1 from public.agents a where a.id = agent_id and a.owner_auth_id = auth.uid()));

create policy "owner_agent_pricing_access" on public.agent_pricing for all
  using (exists (select 1 from public.agents a where a.id = agent_id and a.owner_auth_id = auth.uid()))
  with check (exists (select 1 from public.agents a where a.id = agent_id and a.owner_auth_id = auth.uid()));

create policy "owner_inventory_access" on public.inventory for all
  using (exists (select 1 from public.agents a where a.id = agent_id and a.owner_auth_id = auth.uid()))
  with check (exists (select 1 from public.agents a where a.id = agent_id and a.owner_auth_id = auth.uid()));

create policy "owner_stock_movements_access" on public.stock_movements for all
  using (exists (select 1 from public.agents a where a.id = agent_id and a.owner_auth_id = auth.uid()))
  with check (exists (select 1 from public.agents a where a.id = agent_id and a.owner_auth_id = auth.uid()));

create policy "owner_balances_access" on public.financial_balances for all
  using (exists (select 1 from public.agents a where a.id = agent_id and a.owner_auth_id = auth.uid()))
  with check (exists (select 1 from public.agents a where a.id = agent_id and a.owner_auth_id = auth.uid()));

create policy "owner_ledger_access" on public.balance_ledger for all
  using (exists (select 1 from public.agents a where a.id = agent_id and a.owner_auth_id = auth.uid()))
  with check (exists (select 1 from public.agents a where a.id = agent_id and a.owner_auth_id = auth.uid()));

create policy "owner_transactions_access" on public.transactions for all
  using (exists (select 1 from public.agents a where a.id = agent_id and a.owner_auth_id = auth.uid()))
  with check (exists (select 1 from public.agents a where a.id = agent_id and a.owner_auth_id = auth.uid()));

create policy "owner_expenses_access" on public.expenses for all
  using (exists (select 1 from public.agents a where a.id = agent_id and a.owner_auth_id = auth.uid()))
  with check (exists (select 1 from public.agents a where a.id = agent_id and a.owner_auth_id = auth.uid()));

commit;
