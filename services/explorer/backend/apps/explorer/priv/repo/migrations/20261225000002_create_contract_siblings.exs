defmodule Explorer.Repo.Migrations.CreateContractSiblings do
  use Ecto.Migration

  def change do
    create table(:contract_siblings, primary_key: false) do
      add(:address_hash, :bytea, primary_key: true)
      add(:metadata_key, :bytea, null: false)
      add(:code_length, :integer, null: false)
      add(:source_id, :bytea)
    end

    create(index(:contract_siblings, [:metadata_key, :code_length]))

    create table(:contract_sibling_failures, primary_key: false) do
      add(:address_hash, :bytea, primary_key: true)
      add(:source_id, :bytea, primary_key: true)
    end

    create table(:contract_sibling_progress, primary_key: false) do
      add(:id, :integer, primary_key: true)
      add(:last_hash, :bytea)
    end
  end
end
