-- Fix sequence permission and status check constraint on public.orders
-- Run this in Supabase SQL Editor.

begin;
alter table public.orders drop constraint if exists orders_status_check;
grant usage, select on all sequences in schema public to service_role;
commit;
