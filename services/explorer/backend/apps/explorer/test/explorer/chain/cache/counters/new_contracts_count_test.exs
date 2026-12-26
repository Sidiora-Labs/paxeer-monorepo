defmodule Explorer.Chain.Cache.Counters.NewContractsCountTest do
  use Explorer.DataCase

  alias Explorer.Chain.Cache.Counters.NewContractsCount
  alias Explorer.Chain

  test "counts distinct contracts created in the last 24 hours" do
    recent = insert(:address, contract_code: "0x" <> String.duplicate("ab", 45))
    large = insert(:address, contract_code: "0x" <> String.duplicate("cd", 5_000))

    create_contract(insert(:address), 1)
    create_contract(insert(:address, contract_code: "0x"), 1)
    create_contract(insert(:address, contract_code: "0x01"), 1)
    create_contract(recent, 23)
    create_contract(large, 1)
    create_contract(large, 2)
    create_contract(insert(:address, contract_code: "0x6000"), 25)
    create_contract(insert(:address, contract_code: "0x608060"), 1, :error)

    start_supervised!(NewContractsCount)
    NewContractsCount.consolidate()

    assert Chain.count_new_contracts_from_cache() == Decimal.new(2)
  end

  defp create_contract(address, hours_ago, status \\ :ok) do
    :transaction
    |> insert(
      created_contract_address_hash: address.hash,
      created_contract_code_indexed_at: Timex.shift(Timex.now(), hours: -hours_ago)
    )
    |> with_block(status: status)
  end
end
