-- M1 performance: cover foreign keys used by joins, ownership and cleanup.
create index if not exists organizations_owner_user_idx
  on public.organizations(owner_user_id);
create index if not exists journal_entries_created_by_idx
  on public.journal_entries(created_by);
create index if not exists journal_lines_ledger_account_idx
  on public.journal_lines(ledger_account_id);
create index if not exists payment_beneficiaries_org_idx
  on public.payment_beneficiaries(organization_id);
create index if not exists payment_transactions_beneficiary_idx
  on public.payment_transactions(beneficiary_id);
create index if not exists payment_transactions_created_by_idx
  on public.payment_transactions(created_by);
create index if not exists subscription_payments_subscription_idx
  on public.subscription_payments(subscription_id);
create index if not exists subscriptions_plan_idx
  on public.subscriptions(plan_id);
