-- One Craving Away: POS offline idempotency, Zomato/Swiggy aggregator sales, daily token numbers (with day_close_time), and promo stats.
-- Safe to run on a live database and safe to re-run.

begin;

-- 1. Idempotent offline POS order retry key
alter table public.orders
  add column if not exists client_order_id text,
  add column if not exists token_number bigint,
  add column if not exists token_date date;

create unique index if not exists orders_client_order_id_uq
  on public.orders (client_order_id)
  where client_order_id is not null;

-- 2. Daily token numbers respecting Settings > Business day ends at (day_close_time)
create or replace function public.tt_assign_daily_token()
returns trigger
language plpgsql
as $$
declare
  next_token bigint;
  v_shift    interval := interval '0';
  v_raw      text;
begin
  if new.token_date is null then
    begin
      select value into v_raw from public.restaurant_settings where key = 'day_close_time';
      if v_raw ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' and v_raw <= '12:00' then
        v_shift := v_raw::time - time '00:00';
      end if;
    exception when others then
      v_shift := interval '0';
    end;
    new.token_date := ((coalesce(new.created_at, now()) at time zone 'Asia/Kolkata') - v_shift)::date;
  end if;

  if new.token_number is null then
    perform pg_advisory_xact_lock(hashtextextended('tt_token:' || new.token_date::text, 0));
    select coalesce(max(token_number), 0) + 1
      into next_token
      from public.orders
      where token_date = new.token_date;
    new.token_number := next_token;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_orders_daily_token on public.orders;
create trigger trg_orders_daily_token
  before insert on public.orders
  for each row
  execute function public.tt_assign_daily_token();

-- 3. Zomato / Swiggy sales entered at the POS
create table if not exists public.aggregator_sales (
  id uuid primary key default gen_random_uuid(),
  platform text not null check (platform in ('zomato', 'swiggy')),
  amount_paise integer not null check (amount_paise > 0),
  sale_date date not null default ((now() at time zone 'Asia/Kolkata')::date),
  note text,
  created_by_name text,
  created_at timestamptz not null default now()
);

create index if not exists aggregator_sales_date_idx
  on public.aggregator_sales (sale_date desc, created_at desc);

alter table public.aggregator_sales enable row level security;
revoke all on public.aggregator_sales from anon, authenticated;
grant all on public.aggregator_sales to service_role;

-- 4. Customer promotion stats (maintained automatically when outbound_messages are inserted)
alter table public.customers
  add column if not exists promo_count integer not null default 0,
  add column if not exists last_promo_at timestamptz;

create or replace function public.tt_bump_customer_promo()
returns trigger
language plpgsql
as $$
begin
  update public.customers
     set promo_count = coalesce(promo_count, 0) + 1,
         last_promo_at = greatest(coalesce(last_promo_at, new.created_at), new.created_at)
   where phone = new.phone;
  return new;
exception when others then
  return new;
end;
$$;

drop trigger if exists trg_outbound_bump_promo on public.outbound_messages;
create trigger trg_outbound_bump_promo
  after insert on public.outbound_messages
  for each row
  execute function public.tt_bump_customer_promo();

commit;
