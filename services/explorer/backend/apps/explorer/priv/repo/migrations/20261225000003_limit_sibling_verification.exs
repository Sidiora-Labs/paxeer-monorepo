defmodule Explorer.Repo.Migrations.LimitSiblingVerification do
  use Ecto.Migration

  def change do
    alter table(:contract_sibling_progress) do
      add(:proof_until, :utc_datetime_usec)
    end
  end
end
