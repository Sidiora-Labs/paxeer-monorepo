defmodule Explorer.Repo.Migrations.AddVerificationFailureReason do
  use Ecto.Migration

  def up do
    execute("SET LOCAL lock_timeout = '1s'")

    alter table(:smart_contract_verification_statuses) do
      add(:failure_reason, :text)
    end

    alter table(:proxy_smart_contract_verification_statuses) do
      add(:failure_reason, :text)
    end
  end

  def down do
    execute("SET LOCAL lock_timeout = '1s'")

    alter table(:smart_contract_verification_statuses) do
      remove(:failure_reason)
    end

    alter table(:proxy_smart_contract_verification_statuses) do
      remove(:failure_reason)
    end
  end
end
