-- Run only in a disposable database after 01, 03, 06 and 07.
begin;
do $$
declare ing uuid; ord uuid:=gen_random_uuid(); tab uuid:=gen_random_uuid(); cust uuid; entry jsonb; package jsonb;
begin
  insert into ingredients(name,quantity,par_level) values('Flour',12,15) returning id into ing;
  entry:=jsonb_build_object('kind','ingredient','id',ing,'qty',3,'cost',2000);
  perform oca_stock(jsonb_build_array(entry),'restock','test');
  assert (select quantity=15 and cost_paise=2000 from ingredients where id=ing);
  perform oca_stock(jsonb_build_array(entry),'waste','test');
  assert (select quantity=12 from ingredients where id=ing);
  perform oca_stock(jsonb_build_array(entry),'top_up_par','test');
  begin
    perform oca_stock(jsonb_build_array(entry,entry||'{"qty":99}'),'waste','test');
    raise exception 'Oversell accepted';
  exception when others then
    if sqlerrm not like 'Insufficient stock%' then raise; end if;
  end;
  assert (select quantity=15 from ingredients where id=ing);
  perform oca_save_dish(501,true,'{"name":"Test","category":"Test","prices":{"Regular":59},"notes":""}',jsonb_build_array(jsonb_build_object('stockItemId',ing,'qty',.5)));
  perform oca_save_dish(502,true,'{"name":"Tracked","category":"Test","prices":{"Regular":59},"notes":"","stock_qty":10,"track_stock":true}',null);
  insert into dining_tables(id,name,table_number,section,seats) values(tab,'Table 7',7,'Patio',6);
  insert into loyalty_programs(type,earn_rate_per_visit,max_redeem_paise_per_day) values('visit',7,1200);
  insert into customers(phone) values('919000000001') returning id into cust;
  insert into loyalty_accounts(customer_id,points_balance) values(cust,50);
  package:=jsonb_build_object('items','[{"dish":501,"qty":2},{"dish":502,"qty":1}]'::jsonb,'checkout','{"mode":"table"}'::jsonb,'tableId',tab);
  insert into orders(id,table_name,lines,total,status,customer_phone,total_paise,subtotal_paise,loyalty_points_redeemed,loyalty_discount_paise)
    values(ord,'Table 7',package,167,'Preparing','9000000001',16700,17700,10,1000);
  assert (select table_session_id is not null and table_number=7 and token_number>0 from orders where id=ord);
  assert (select points_balance=40 from loyalty_accounts where customer_id=cust);
  begin
    perform oca_redeem(cust,3,'test',null);
    raise exception 'Daily cap failed';
  exception when others then if sqlerrm not like 'Daily redemption%' then raise; end if; end;
  begin
    insert into orders(id,table_name,lines,total,status) values(ord,'Table 7',package,177,'New');
  exception when unique_violation then null; end;
  assert (select quantity=14 from ingredients where id=ing);
  assert (select stock_qty=9 from menu where id=502);
  update orders set lines=jsonb_set(lines,'{items,0,qty}','4') where id=ord;
  assert (select quantity=13 from ingredients where id=ing);
  update orders set status='cancelled' where id=ord;
  update orders set status='cancelled' where id=ord;
  assert (select quantity=15 from ingredients where id=ing);
  assert (select stock_qty=10 from menu where id=502);
  assert (select points_balance=50 from loyalty_accounts where customer_id=cust);
  ord:=gen_random_uuid();
  insert into orders(id,table_name,lines,total,status,customer_phone,total_paise,subtotal_paise)
    values(ord,'Pickup','[]',106.20,'Preparing','9000000001',10620,11800);
  update orders set status='Served' where id=ord;
  update orders set status='Served' where id=ord;
  assert (select total=106.20 from orders where id=ord);
  assert (select points_balance=57 from loyalty_accounts where customer_id=cust);
  update orders set status='Preparing' where id=ord;
  assert (select points_balance=50 from loyalty_accounts where customer_id=cust);
  update orders set status='Served' where id=ord;
  assert (select points_balance=57 from loyalty_accounts where customer_id=cust);
  -- OCA points program. Earn once at completion, then redeem against the next bill.
  update loyalty_programs set type='points',points_per_100_rupees=5,paise_per_point=100,
    max_redeem_pct_per_order=25,max_redeem_paise_per_day=null,min_order_paise=10000;
  ord:=gen_random_uuid();
  insert into orders(id,table_name,lines,total,status,customer_phone,total_paise,subtotal_paise)
    values(ord,'Pickup','[]',118,'Preparing','9000000002',11800,11800);
  select id into strict cust from customers where phone='919000000002';
  assert not exists(select 1 from loyalty_accounts where customer_id=cust);
  update orders set status='Served' where id=ord;
  assert (select points_balance=5 from loyalty_accounts where customer_id=cust);
  ord:=gen_random_uuid();
  insert into orders(id,table_name,lines,total,status,customer_phone,total_paise,subtotal_paise,loyalty_points_redeemed,loyalty_discount_paise)
    values(ord,'Pickup','[]',113,'Preparing','919000000002',11300,11800,5,500);
  assert (select points_balance=0 from loyalty_accounts where customer_id=cust);
  update orders set status='Served' where id=ord;
  assert (select points_balance=5 and lifetime_points=10 from loyalty_accounts where customer_id=cust);
  insert into chat_messages(phone,direction,body) values('919000000001','outbound','test');
  assert (select last_message='test' from chat_sessions where phone='919000000001');
end $$;
rollback;