-- Apply after 06. No existing order balances are recalculated.
begin;
alter table public.orders alter column total type numeric(12,2);
alter table public.orders add column if not exists stock_used jsonb;
alter table public.dining_tables add column if not exists seats integer not null default 4,
  add column if not exists section text;
alter table public.promotions add column if not exists starts_at date, add column if not exists ends_at date;
alter table public.outbound_messages add column if not exists payload jsonb not null default '{}';
alter table public.loyalty_programs add column if not exists type text not null default 'points',
  add column if not exists earn_rate_per_visit integer not null default 10,
  add column if not exists max_redeem_paise_per_day integer,
  add column if not exists points_expiry_days integer, add column if not exists tiers jsonb;
alter table public.loyalty_ledger add column if not exists note text;
create index if not exists oca_ledger_customer on public.loyalty_ledger(customer_id,created_at);
create index if not exists oca_ledger_order on public.loyalty_ledger(order_id);
create index if not exists oca_movements_item on public.stock_movements(entity_type,entity_id,created_at);
create index if not exists oca_orders_date on public.orders(created_at,id);

create or replace function public.oca_save_dish(dish_id integer,creating boolean,fields jsonb,recipe jsonb)
returns void language plpgsql set search_path=public,pg_temp as $$
declare d menu;
begin
  if creating then
    insert into menu(id,category,name,notes,prices,available)
    values(dish_id,fields->>'category',fields->>'name',fields->>'notes',fields->'prices',true);
  end if;
  select * into strict d from menu where id=dish_id for update;
  d := jsonb_populate_record(d,fields);
  update menu set name=d.name,category=d.category,notes=d.notes,prices=d.prices,available=d.available,
    featured=d.featured,is_veg=d.is_veg,image_url=d.image_url,track_stock=d.track_stock,stock_qty=d.stock_qty,
    low_stock_threshold=d.low_stock_threshold,par_level=d.par_level,stock_updated_at=d.stock_updated_at,
    stock_updated_by=d.stock_updated_by where id=dish_id;
  if recipe is not null then
    if exists(select 1 from jsonb_array_elements(recipe) r where coalesce((r->>'qty')::numeric,0)<=0)
      then raise exception 'Recipe quantities must be positive'; end if;
    delete from recipes where menu_item_id=dish_id;
    insert into recipes(menu_item_id,stock_item_id,qty_per_item)
      select dish_id,(r->>'stockItemId')::uuid,(r->>'qty')::numeric from jsonb_array_elements(recipe) r;
  end if;
end $$;

create or replace function public.oca_stock(entries jsonb,operation text,operator_name text)
returns int language plpgsql set search_path=public,pg_temp as $$
declare r jsonb; k text; key_id text; label text; u text; q numeric; delta numeric;
  current_qty numeric; target numeric; price int; n int:=0;
begin
  for r in select value from jsonb_array_elements(entries) order by value->>'kind',value->>'id' loop
    k:=r->>'kind'; key_id:=r->>'id'; price:=(r->>'cost')::int; q:=(r->>'qty')::numeric;
    if k='ingredient' then
      select name,unit,quantity,par_level into strict label,u,current_qty,target
        from ingredients where id=key_id::uuid for update;
    elsif k='menu_item' then
      select name,'pcs',stock_qty,par_level into strict label,u,current_qty,target
        from menu where id=key_id::integer for update;
    else raise exception 'Invalid stock type'; end if;
    if operation='top_up_par' then
      if target is null then raise exception 'Set a par level first'; end if;
      delta:=greatest(0,target-current_qty);
    elsif operation='stock_take' then delta:=q-current_qty;
    elsif operation='manual_adjust' then delta:=q;
    elsif operation in ('restock','waste','sale','cancel_restore') and q>0 then
      delta:=case when operation in ('waste','sale') then -q else q end;
    else raise exception 'Enter a positive quantity'; end if;
    if delta is null or delta::text in ('NaN','Infinity','-Infinity') or (k='menu_item' and delta<>trunc(delta))
      then raise exception 'Invalid stock count'; end if;
    if current_qty+delta<0 then raise exception 'Insufficient stock for %',label; end if;
    if delta=0 then continue; end if;
    if k='ingredient' then
      update ingredients set quantity=current_qty+delta,updated_at=now(),stock_updated_by=operator_name,
        cost_paise=coalesce(price,cost_paise),nearest_expiry=least(nearest_expiry,(r->>'expiry')::date)
        where id=key_id::uuid;
    else
      update menu set stock_qty=current_qty+delta,stock_updated_at=now(),stock_updated_by=operator_name where id=key_id::int;
    end if;
    insert into stock_movements(entity_type,entity_id,entity_name,reason,qty_change,balance_after,unit,
      supplier_name,cost_per_unit_paise,note,staff)
      values(k,key_id,label,operation,delta,current_qty+delta,u,r->>'supplier',price,r->>'note',operator_name);
    n:=n+1;
  end loop;
  return n;
end $$;

-- Keep the original quantities so cancellation can restore the exact recipe used.
create or replace function public.oca_order_inventory() returns trigger
language plpgsql set search_path=public,pg_temp as $$
declare items jsonb; used jsonb; operator_name text:=coalesce(new.accepted_by,new.taken_by,'Guest');
begin
  if tg_op='UPDATE' then
    if old.stock_used is null then return new; end if;
    if new.lines=old.lines and (lower(new.status)='cancelled')=(lower(old.status)='cancelled') then return new; end if;
    perform oca_stock(old.stock_used,'cancel_restore',operator_name);
  end if;
  new.stock_used:='[]';
  if lower(new.status)='cancelled' then return new; end if;
  items:=coalesce(new.lines->'items',new.lines);
  with ordered as (
    select (item->>'dish')::integer dish,(item->>'qty')::numeric qty from jsonb_array_elements(items) item
  ), parts as (
    select 'menu_item' kind,m.id::text id,o.qty from ordered o join menu m on m.id=o.dish where m.track_stock
    union all
    select 'ingredient',i.id::text,o.qty*r.qty_per_item from ordered o join menu m on m.id=o.dish
      join recipes r on r.menu_item_id=o.dish join ingredients i on i.id=r.stock_item_id
      where not m.track_stock and i.track_stock
  )
  select coalesce(jsonb_agg(to_jsonb(p)),'[]') into used from (select kind,id,sum(qty) qty from parts group by kind,id) p;
  perform oca_stock(used,'sale',operator_name);
  new.stock_used:=used;
  return new;
end $$;
drop trigger if exists oca_inventory on public.orders;
create trigger oca_inventory before insert or update of status,lines on public.orders
  for each row execute function public.oca_order_inventory();

-- One open session per table. Serialize initial QR and POS rounds on the table row.
create or replace function public.oca_session() returns trigger language plpgsql set search_path=public,pg_temp as $$
declare t dining_tables;
begin
  if new.lines->'checkout'->>'mode'='table' then
    select * into strict t from dining_tables where id=(new.lines->>'tableId')::uuid for update;
    new.table_number:=coalesce(t.table_number,nullif(regexp_replace(t.name,'[^0-9]','','g'),'')::int);
    if new.table_number is null then return new; end if;
    select id into new.table_session_id from table_sessions where table_id=t.id and status='open' order by opened_at desc limit 1;
    if new.table_session_id is null then
      insert into table_sessions(table_id,table_number,customer_name,customer_phone,opened_by)
      values(t.id,new.table_number,new.customer_name,new.customer_phone,coalesce(new.taken_by,'Website')) returning id into new.table_session_id;
    end if;
  end if;
  return new;
end $$;
drop trigger if exists oca_session_insert on public.orders;
create trigger oca_session_insert before insert on public.orders for each row execute function public.oca_session();

create or replace function public.oca_redeem(customer uuid,points int,operator_name text,memo text)
returns int language plpgsql set search_path=public,pg_temp as $$
declare prog loyalty_programs; acct loyalty_accounts; used bigint; cost int;
begin
  select * into strict prog from loyalty_programs where is_active limit 1;
  select * into strict acct from loyalty_accounts where customer_id=customer for update;
  if points is null or points<=0 or points>acct.points_balance then raise exception 'Insufficient points'; end if;
  cost:=points*prog.paise_per_point;
  if prog.points_expiry_days is not null and acct.updated_at < now()-make_interval(days=>prog.points_expiry_days)
    then raise exception 'Points expired'; end if;
  if prog.max_redeem_paise_per_day is not null then
    select coalesce(-sum(delta),0) into used from loyalty_ledger where customer_id=customer and reason in ('redeem','refund')
      and created_at >= date_trunc('day',now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata';
    if greatest(0,used)*prog.paise_per_point+cost>prog.max_redeem_paise_per_day then raise exception 'Daily redemption limit reached'; end if;
  end if;
  update loyalty_accounts set points_balance=points_balance-points,updated_at=now() where customer_id=customer;
  insert into loyalty_ledger(customer_id,delta,balance_after,reason,staff,note)
    values(customer,-points,acct.points_balance-points,'redeem',operator_name,memo);
  return cost;
end $$;

create or replace function public.oca_rewards() returns trigger language plpgsql set search_path=public,pg_temp as $$
declare prog loyalty_programs; customer uuid; digits text; earned int; balance int; lifetime int;
begin
  digits:=right(regexp_replace(coalesce(new.customer_phone,''),'[^0-9]','','g'),10);
  if length(digits)<>10 then
    if new.loyalty_points_redeemed>0 then raise exception 'Customer phone required'; end if;
    return new;
  end if;
  select id into customer from customers where phone in ('91'||digits,digits,'+91'||digits)
    order by (phone='91'||digits) desc limit 1;
  if customer is null then
    insert into customers(phone,name,source) values('91'||digits,new.customer_name,new.source)
      on conflict(phone) do update set phone=excluded.phone returning id into customer;
  end if;
  select * into prog from loyalty_programs where is_active limit 1;
  if tg_op='INSERT' and new.loyalty_points_redeemed>0 then
    if prog.id is null or new.loyalty_discount_paise>floor((new.subtotal_paise-new.discount_paise)::numeric*prog.max_redeem_pct_per_order/100)
      then raise exception 'Redemption exceeds order limit'; end if;
    if oca_redeem(customer,new.loyalty_points_redeemed,new.taken_by,null)<>new.loyalty_discount_paise then raise exception 'Rewards changed'; end if;
    update loyalty_ledger set order_id=new.id where id=(select id from loyalty_ledger where customer_id=customer and reason='redeem'
      and order_id is null order by created_at desc limit 1);
  end if;
  if tg_op='UPDATE' and lower(new.status)='cancelled' and lower(old.status)<>'cancelled' and new.loyalty_points_redeemed>0
    and exists(select 1 from loyalty_ledger where order_id=new.id and reason='redeem')
    and not exists(select 1 from loyalty_ledger where order_id=new.id and reason='refund') then
    update loyalty_accounts set points_balance=points_balance+new.loyalty_points_redeemed,updated_at=now()
      where customer_id=customer returning points_balance into balance;
    insert into loyalty_ledger(customer_id,delta,balance_after,reason,order_id,staff)
      values(customer,new.loyalty_points_redeemed,balance,'refund',new.id,new.cancelled_by);
  end if;
  if tg_op='UPDATE' and lower(old.status) in ('served','delivered') and lower(new.status) not in ('served','delivered') then
    select coalesce(sum(delta),0) into earned from loyalty_ledger where order_id=new.id and reason in ('earn','reversal');
    if earned>0 then
      update loyalty_accounts set points_balance=points_balance-earned,lifetime_points=lifetime_points-earned
        where customer_id=customer and points_balance>=earned returning points_balance into balance;
      if not found then raise exception 'Reconcile already spent rewards before undoing this sale'; end if;
      insert into loyalty_ledger(customer_id,delta,balance_after,reason,order_id,staff)
        values(customer,-earned,balance,'reversal',new.id,new.cancelled_by);
    end if;
    update customers set total_orders=greatest(0,total_orders-1) where id=customer;
  end if;
  if lower(new.status) not in ('served','delivered') or lower(old.status) in ('served','delivered') then return new; end if;
  update customers set total_orders=total_orders+1,last_order_at=now() where id=customer;
  if prog.id is null or new.total_paise<prog.min_order_paise or (select coalesce(sum(delta),0) from loyalty_ledger where order_id=new.id and reason in ('earn','reversal'))>0
    then return new; end if;
  earned:=case when prog.type='visit' then prog.earn_rate_per_visit else floor(new.total_paise::numeric*prog.points_per_100_rupees/10000) end;
  if earned<=0 then return new; end if;
  insert into loyalty_accounts(customer_id,points_balance,lifetime_points) values(customer,earned,earned)
    on conflict(customer_id) do update set points_balance=earned+case when prog.points_expiry_days is not null
      and loyalty_accounts.updated_at<now()-make_interval(days=>prog.points_expiry_days) then 0 else loyalty_accounts.points_balance end,
      lifetime_points=loyalty_accounts.lifetime_points+earned,updated_at=now()
    returning points_balance,lifetime_points into balance,lifetime;
  update loyalty_accounts set tier=coalesce((select t->>'name' from jsonb_array_elements(prog.tiers) t
      where (t->>'min_lifetime_points')::int<=lifetime order by (t->>'min_lifetime_points')::int desc limit 1),
      case when lifetime>=500 then 'Gold' else 'Silver' end) where customer_id=customer;
  insert into loyalty_ledger(customer_id,delta,balance_after,reason,order_id,staff)
    values(customer,earned,balance,'earn',new.id,new.taken_by);
  return new;
end $$;
drop trigger if exists oca_points on public.orders;
create trigger oca_points after insert or update of status on public.orders for each row execute function public.oca_rewards();

revoke execute on function public.oca_save_dish,public.oca_stock,public.oca_redeem,public.oca_order_inventory,public.oca_session,public.oca_rewards from public,anon,authenticated;
grant execute on function public.oca_save_dish,public.oca_stock,public.oca_redeem to service_role;
-- Internal shift reports should not count as marketing messages.
drop trigger if exists trg_outbound_bump_promo on public.outbound_messages;
create trigger trg_outbound_bump_promo after insert on public.outbound_messages for each row
  when (new.template_name is not null) execute function public.tt_bump_customer_promo();

alter table public.chat_sessions add column if not exists last_message text;
create or replace function public.oca_chat_preview() returns trigger language plpgsql set search_path=public,pg_temp as $$
begin
  insert into chat_sessions(phone,last_message,last_message_at,last_inbound_at)
    values(new.phone,new.body,new.created_at,case when new.direction='inbound' then new.created_at end)
    on conflict(phone) do update set last_message=excluded.last_message,last_message_at=excluded.last_message_at,
      last_inbound_at=coalesce(excluded.last_inbound_at,chat_sessions.last_inbound_at)
      where excluded.last_message_at>=chat_sessions.last_message_at;
  return new;
end $$;
revoke execute on function public.oca_chat_preview from public,anon,authenticated;
drop trigger if exists oca_chat_update on public.chat_messages;
create trigger oca_chat_update after insert on public.chat_messages for each row execute function public.oca_chat_preview();
notify pgrst,'reload schema';
commit;
