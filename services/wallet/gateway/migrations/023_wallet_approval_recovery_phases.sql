create table if not exists wallet_approval_recovery (
  domain text not null check (domain in ('evm','lx','human')),
  approval_id text not null,
  binding text not null,
  phase text not null,
  evidence jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (domain, approval_id)
);

alter table wallet_approval_recovery
  drop constraint if exists wallet_approval_recovery_phase_check,
  add constraint wallet_approval_recovery_phase_check
    check (phase in ('attempting','signed','refused','settled','rejected','absent','replaced')),
  add column if not exists signed_at timestamptz,
  add column if not exists last_warning_at timestamptz;

update wallet_approval_recovery set signed_at=updated_at
  where phase='signed' and signed_at is null;
update wallet_approval_recovery set evidence=evidence-'raw'
  where domain='human' and evidence ? 'raw';

create index if not exists wallet_human_sends_reconcile
  on wallet_approval_recovery(signed_at, approval_id)
  where domain='human' and phase='signed';

create index if not exists wallet_human_sends_outstanding
  on wallet_approval_recovery(binding)
  where domain='human' and phase='signed';
