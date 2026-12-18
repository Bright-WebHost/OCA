-- One Craving Away Dashboard Schema Extension (Single-Restaurant, No Branches)
-- Run this in the Supabase SQL Editor after 01_schema.sql and 02_menu.sql.

begin;

-- Extend existing staff table with name, email, role, active flag
alter table public.staff
  add column if not exists name text not null default 'Staff',
  add column if not exists email text,
  add column if not exists role text not null default 'owner' check (role in ('owner', 'manager', 'staff')),
  add column if not exists is_active boolean not null default true,
  add column if not exists created_at timestamptz not null default now();

-- Extend existing dining_tables with table_number & active flag
alter table public.dining_tables
  add column if not exists table_number integer,
  add column if not exists is_active boolean not null default true;

-- Extend existing orders table with dashboard & POS fields while preserving guest menu compatibility
alter table public.orders drop constraint if exists orders_status_check;

alter table public.orders
  add column if not exists order_number serial,
  add column if not exists order_type text not null default 'pickup',
  add column if not exists source text not null default 'web',
  add column if not exists payment_method text not null default 'cash',
  add column if not exists subtotal_paise integer,
  add column if not exists gst_paise integer not null default 0,
  add column if not exists total_paise integer,
  add column if not exists discount_paise integer not null default 0,
  add column if not exists discount_reason text,
  add column if not exists loyalty_points_redeemed integer not null default 0,
  add column if not exists loyalty_discount_paise integer not null default 0,
  add column if not exists delivery_address text,
  add column if not exists delivery_pincode text,
  add column if not exists special_instructions text,
  add column if not exists updated_at timestamptz not null default now(),
  add column if not exists accepted_at timestamptz,
  add column if not exists accepted_by text,
  add column if not exists prep_minutes integer,
  add column if not exists ready_at timestamptz,
  add column if not exists delivered_at timestamptz,
  add column if not exists cancelled_at timestamptz,
  add column if not exists cancelled_by text,
  add column if not exists cancel_reason text,
  add column if not exists taken_by text,
  add column if not exists rider_id uuid,
  add column if not exists rider_assigned_at timestamptz,
  add column if not exists cash_collected boolean not null default false,
  add column if not exists cash_amount_paise integer,
  add column if not exists cash_collected_at timestamptz,
  add column if not exists payment_taken_by text,
  add column if not exists printed_at timestamptz,
  add column if not exists amendment_count integer not null default 0,
  add column if not exists table_session_id uuid,
  add column if not exists table_number integer,
  add column if not exists customer_name text,
  add column if not exists customer_phone text;

-- Extend existing menu table with dashboard metadata (featured, stock, image)
alter table public.menu
  add column if not exists sort_order integer not null default 0,
  add column if not exists featured boolean not null default false,
  add column if not exists image_url text,
  add column if not exists is_veg boolean,
  add column if not exists track_stock boolean not null default false,
  add column if not exists stock_qty integer not null default 0,
  add column if not exists low_stock_threshold integer,
  add column if not exists par_level integer,
  add column if not exists stock_updated_at timestamptz,
  add column if not exists stock_updated_by text;

-- Restaurant key/value settings
create table if not exists public.restaurant_settings (
  key text primary key,
  value text not null,
  updated_at timestamptz not null default now()
);

-- Table sessions for dine-in
create table if not exists public.table_sessions (
  id uuid primary key default gen_random_uuid(),
  table_id uuid references public.dining_tables(id) on delete set null,
  table_number integer not null,
  status text not null default 'open' check (status in ('open', 'closed')),
  customer_name text,
  customer_phone text,
  opened_by text,
  closed_by text,
  payment_method text,
  discount_paise integer not null default 0,
  discount_reason text,
  opened_at timestamptz not null default now(),
  closed_at timestamptz
);

-- Riders & rider cash settlements
create table if not exists public.riders (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  phone text not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.rider_payments (
  id uuid primary key default gen_random_uuid(),
  rider_id uuid not null references public.riders(id) on delete cascade,
  amount_paise integer not null,
  note text,
  received_by text,
  created_at timestamptz not null default now()
);

-- Expenses for P&L
create table if not exists public.expenses (
  id uuid primary key default gen_random_uuid(),
  category text not null,
  description text not null,
  amount_paise integer not null,
  expense_date date not null default current_date,
  created_by text,
  created_at timestamptz not null default now()
);

-- Inventory: ingredients, recipes, movements
create table if not exists public.ingredients (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  category text,
  unit text not null default 'kg',
  quantity numeric not null default 0,
  reorder_level numeric,
  par_level numeric,
  cost_paise integer,
  track_stock boolean not null default true,
  nearest_expiry date,
  updated_at timestamptz not null default now(),
  stock_updated_by text
);

create table if not exists public.recipes (
  id uuid primary key default gen_random_uuid(),
  menu_item_id integer not null references public.menu(id) on delete cascade,
  stock_item_id uuid not null references public.ingredients(id) on delete cascade,
  qty_per_item numeric not null,
  unique (menu_item_id, stock_item_id)
);

create table if not exists public.stock_movements (
  id uuid primary key default gen_random_uuid(),
  entity_type text not null check (entity_type in ('menu_item', 'ingredient')),
  entity_id text not null,
  entity_name text not null,
  reason text not null,
  qty_change numeric not null,
  balance_after numeric not null,
  unit text,
  supplier_name text,
  cost_per_unit_paise integer,
  note text,
  staff text,
  created_at timestamptz not null default now()
);

-- Customers & Loyalty
create table if not exists public.customers (
  id uuid primary key default gen_random_uuid(),
  phone text not null unique,
  name text,
  opted_out boolean not null default false,
  source text not null default 'web',
  total_orders integer not null default 0,
  last_order_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.loyalty_programs (
  id uuid primary key default gen_random_uuid(),
  name text not null default 'One Craving Away Rewards',
  currency_name text not null default 'points',
  is_active boolean not null default true,
  points_per_100_rupees integer not null default 5,
  paise_per_point integer not null default 100,
  max_redeem_pct_per_order integer not null default 25,
  min_order_paise integer not null default 10000,
  updated_at timestamptz not null default now()
);

create table if not exists public.loyalty_accounts (
  customer_id uuid primary key references public.customers(id) on delete cascade,
  points_balance integer not null default 0,
  lifetime_points integer not null default 0,
  tier text default 'Silver',
  updated_at timestamptz not null default now()
);

create table if not exists public.loyalty_ledger (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.customers(id) on delete cascade,
  delta integer not null,
  balance_after integer not null,
  reason text not null,
  order_id uuid,
  staff text,
  created_at timestamptz not null default now()
);

-- WhatsApp Chat, Promotions & Outbox for n8n
create table if not exists public.chat_sessions (
  phone text primary key,
  customer_name text,
  ai_enabled boolean not null default true,
  last_message_at timestamptz not null default now(),
  last_inbound_at timestamptz,
  unread_count integer not null default 0
);

create table if not exists public.chat_messages (
  id uuid primary key default gen_random_uuid(),
  phone text not null,
  direction text not null check (direction in ('inbound', 'outbound')),
  body text not null,
  sender text,
  delivery_status text not null default 'sent',
  created_at timestamptz not null default now()
);

create table if not exists public.promotions (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  description text,
  image_url text,
  is_active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);

create table if not exists public.outbound_messages (
  id uuid primary key default gen_random_uuid(),
  phone text not null,
  template_name text,
  body text,
  status text not null default 'pending',
  campaign_id uuid,
  created_at timestamptz not null default now()
);

create table if not exists public.order_events (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null,
  event_type text not null,
  status text not null default 'pending' check (status in ('pending', 'claimed', 'done', 'failed')),
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.order_audit (
  id uuid primary key default gen_random_uuid(),
  order_id uuid,
  order_number integer,
  action text not null,
  from_value text,
  to_value text,
  detail text,
  staff text,
  created_at timestamptz not null default now()
);

-- Grant service_role full access and enable RLS on all new tables
do $$
declare
  tbl text;
begin
  foreach tbl in array array[
    'restaurant_settings', 'table_sessions', 'riders', 'rider_payments',
    'expenses', 'ingredients', 'recipes', 'stock_movements',
    'customers', 'loyalty_programs', 'loyalty_accounts', 'loyalty_ledger',
    'chat_sessions', 'chat_messages', 'promotions', 'outbound_messages',
    'order_events', 'order_audit'
  ] loop
    execute format('alter table public.%I enable row level security', tbl);
    execute format('revoke all on public.%I from anon, authenticated', tbl);
    execute format('grant all on public.%I to service_role', tbl);
  end loop;
  grant usage, select on all sequences in schema public to service_role;
end $$;

commit;
