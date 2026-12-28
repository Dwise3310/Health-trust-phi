-- Sure Health · 32 · align combined transaction history union projections
create or replace function public.sh_admin_money_history(
  p_query text default null,
  p_from date default null,
  p_to date default null,
  p_status text default 'all'
)
returns json
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $fn$
declare
  needle text := lower(btrim(coalesce(p_query,'')));
begin
  perform public.sh_admin_require('withdrawals.manage');

  return coalesce((
    with records as (
      select
        'withdrawal'::text as record_type,
        d.id::bigint as desk_id,
        d.public_reference,
        tx.id::bigint as wallet_tx_id,
        d.user_id,
        coalesce(pr.full_name,'Member')::text as member,
        coalesce(au.email,'')::text as email,
        coalesce(pr.phone,'')::text as phone,
        coalesce(w.account_number,'')::text as account_number,
        d.amount::numeric as amount,
        case d.status when 'done' then 'successful' when 'rejected' then 'rejected' else 'processing' end::text as display_status,
        d.status::text as raw_status,
        d.created_at,
        d.handled_at,
        coalesce(hau.email,'')::text as handled_by,
        coalesce(d.detail,'')::text as detail,
        coalesce(w.bank_name,'')::text as bank_name,
        coalesce(w.bank_account,'')::text as bank_account,
        coalesce(w.bank_account_name,'')::text as bank_account_name,
        coalesce(tx.note,'')::text as note,
        refund.created_at as refund_at,
        refund.amount::numeric as refund_amount,
        'Withdrawal'::text as source
      from public.desk_requests d
      left join public.profiles pr on pr.id=d.user_id
      left join auth.users au on au.id=d.user_id
      left join public.wallets w on w.user_id=d.user_id
      left join public.wallet_tx tx on tx.id=case when d.ref_id ~ '^tx-[0-9]+$' then substring(d.ref_id from 4)::bigint else null end
      left join auth.users hau on hau.id=d.handled_by
      left join lateral (
        select x.created_at,x.amount
        from public.wallet_tx x
        where x.user_id=d.user_id and x.kind='withdraw_reject'
          and x.public_reference=d.public_reference
        order by x.created_at desc limit 1
      ) refund on true
      where d.kind='withdraw'

      union all

      select
        'deposit'::text,
        null::bigint,
        tx.public_reference,
        tx.id::bigint,
        tx.user_id,
        coalesce(pr.full_name,'Member')::text,
        coalesce(au.email,'')::text,
        coalesce(pr.phone,'')::text,
        coalesce(w.account_number,'')::text,
        tx.amount::numeric,
        case when tx.kind='test_credit' then 'test' else 'successful' end::text,
        'successful'::text,
        tx.created_at,
        null::timestamptz,
        ''::text,
        ''::text,
        ''::text,
        ''::text,
        ''::text,
        coalesce(tx.note,'')::text,
        null::timestamptz,
        null::numeric,
        case when tx.kind='test_credit' then 'Test credit' else initcap(replace(tx.kind,'_',' ')) end::text
      from public.wallet_tx tx
      left join public.profiles pr on pr.id=tx.user_id
      left join auth.users au on au.id=tx.user_id
      left join public.wallets w on w.user_id=tx.user_id
      where tx.amount>0 and tx.kind in ('deposit','wallet_deposit','bank_deposit','monnify_deposit','paystack_deposit','flutterwave_deposit','test_credit')
    )
    select json_agg(row_to_json(filtered) order by filtered.created_at desc)
    from (
      select *
      from records r
      where (p_from is null or r.created_at >= p_from::timestamptz)
        and (p_to is null or r.created_at < (p_to + 1)::timestamptz)
        and (
          coalesce(p_status,'all')='all'
          or r.display_status=lower(p_status)
          or r.raw_status=lower(p_status)
          or r.record_type=lower(p_status)
          or (lower(p_status)='test' and r.display_status='test')
        )
        and (
          needle=''
          or lower(concat_ws(' ',r.public_reference,r.account_number,r.bank_account,r.bank_account_name,
            r.member,r.email,r.phone,r.user_id::text,r.wallet_tx_id::text,r.desk_id::text,r.note,r.detail)) like '%' || needle || '%'
        )
      order by r.created_at desc
      limit 400
    ) filtered
  ),'[]'::json);
end;
$fn$;
