-- Apply to the hosted Supabase project before deploying the updated
-- purchase-data Edge Function. It records the customer-entered destination
-- number in the debit transaction as part of the same atomic RPC that creates
-- the pending transaction.
begin;

create or replace function public.start_data_purchase_with_pin(
  p_user_id uuid,
  p_plan_id uuid,
  p_reference text,
  p_candidate_verifier text,
  p_phone text
)
returns table (
  ok boolean,
  error_code text,
  cooldown_until timestamptz,
  transaction_id uuid,
  api_plan_id text,
  network text,
  network_id integer,
  phone_price numeric
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_wallet_balance numeric;
  v_price numeric;
  v_api_plan_id text;
  v_network text;
  v_network_id integer;
  v_tx uuid;
  v_cost_price numeric;
  v_pin record;
begin
  if p_user_id is null then
    raise exception 'Not authorized.';
  end if;
  if p_phone is null or p_phone !~ '^0[7-9][0-9]{9}$' then
    raise exception 'Invalid phone number.';
  end if;

  select * into v_pin
    from public.transaction_pin_check(p_user_id, p_candidate_verifier);
  if not v_pin.ok then
    return query select false, v_pin.error_code, v_pin.cooldown_until,
      null::uuid, null::text, null::text, null::integer, null::numeric;
    return;
  end if;

  select dp.selling_price, dp.cost_price, dp.api_plan_id, dp.network,
         dp.network_id
    into v_price, v_cost_price, v_api_plan_id, v_network, v_network_id
    from public.data_plans as dp
   where dp.id = p_plan_id and dp.is_active = true;
  if not found then
    raise exception 'Invalid or inactive data plan';
  end if;

  select w.balance into v_wallet_balance
    from public.wallets as w
   where w.user_id = p_user_id
     for update;
  if not found then
    raise exception 'Wallet not found';
  end if;
  if v_wallet_balance < v_price then
    raise exception 'Insufficient balance';
  end if;

  update public.wallets as w
     set balance = w.balance - v_price,
         updated_at = clock_timestamp()
   where w.user_id = p_user_id;

  insert into public.transactions (
    user_id, type, category, amount, balance_before, balance_after,
    status, reference, description, metadata
  ) values (
    p_user_id, 'debit', 'data', v_price, v_wallet_balance,
    v_wallet_balance - v_price, 'pending', p_reference, 'Data purchase',
    jsonb_build_object(
      'service', 'data',
      'provider', 'gladtidings',
      'plan_name', (select dp.plan_name from public.data_plans as dp where dp.id = p_plan_id),
      'plan_network', v_network,
      'mobile_number', p_phone,
      'plan_amount', v_price,
      'cost_price', v_cost_price,
      'network_id', v_network_id,
      'api_plan_id', v_api_plan_id
    )
  ) returning id into v_tx;

  return query select true, null::text, null::timestamptz,
    v_tx, v_api_plan_id, v_network, v_network_id, v_price;
end;
$$;

revoke all on function public.start_data_purchase_with_pin(
  uuid, uuid, text, text, text
) from public, anon, authenticated;
grant execute on function public.start_data_purchase_with_pin(
  uuid, uuid, text, text, text
) to service_role;

comment on function public.start_data_purchase_with_pin(
  uuid, uuid, text, text, text
) is 'Atomically verifies PIN, debits wallet, and records the data recipient phone.';

commit;
