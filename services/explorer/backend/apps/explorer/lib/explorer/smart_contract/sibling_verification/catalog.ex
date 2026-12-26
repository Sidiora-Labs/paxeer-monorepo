defmodule Explorer.SmartContract.SiblingVerification.Catalog do
  @moduledoc """
  Maintains the small runtime index. The first fill uses a durable keyset
  cursor, then writes only changed addresses.
  """

  import Ecto.Query

  alias Explorer.Chain.{Address, Data, Hash, SmartContract}
  alias Explorer.Repo
  alias Explorer.SmartContract.SiblingVerification.{Key, Source}

  # Bound the rows examined, even when an entire range has no code. The
  # last row of a full window advances the cursor without indexing short code.
  @window 10_000
  @page """
  SELECT hash, contract_code FROM (
    SELECT hash, contract_code, row_number() OVER (ORDER BY hash) AS n
    FROM addresses WHERE hash > $1 ORDER BY hash LIMIT #{@window}
  ) page
  WHERE n = #{@window} OR octet_length(contract_code) >= 32
  ORDER BY hash LIMIT $2
  """

  def refresh_page(size) do
    {:ok, result} =
      Repo.transaction(fn ->
        Repo.insert_all("contract_sibling_progress", [%{id: 1, last_hash: <<>>}], on_conflict: :nothing)

        cursor =
          Repo.one!(from(p in "contract_sibling_progress", where: p.id == 1, select: p.last_hash, lock: "FOR UPDATE"))

        if cursor, do: fill(cursor, size), else: :complete
      end)

    result
  end

  defp fill(cursor, size) do
    %{rows: rows} = Repo.query!(@page, [cursor, size])

    addresses =
      for [hash, code] <- rows, is_binary(code), byte_size(code) >= 32 do
        {:ok, address} = Hash.Address.load(hash)
        {address, %Data{bytes: code}}
      end

    refresh(addresses)
    next = if rows != [], do: hd(List.last(rows))
    Repo.update_all(from(p in "contract_sibling_progress", where: p.id == 1), set: [last_hash: next])
    if next, do: :more, else: :complete
  end

  def refresh_hash(hash) do
    Address
    |> where([a], a.hash == ^hash)
    |> select([a], {a.hash, a.contract_code})
    |> Repo.all()
    |> refresh()
    |> List.first()
  end

  defp refresh([]), do: []

  defp refresh(addresses) do
    hashes = Enum.map(addresses, &elem(&1, 0))

    sources =
      SmartContract
      |> where([s], s.address_hash in ^hashes)
      |> preload(:smart_contract_additional_sources)
      |> Repo.all()
      |> Map.new(&{&1.address_hash, Source.id(&1)})

    rows =
      for {hash, code} <- addresses, key = Key.for_code(code && code.bytes), not is_nil(key) do
        Map.merge(key, %{address_hash: hash, source_id: sources[hash]})
      end

    excluded = hashes -- Enum.map(rows, & &1.address_hash)
    if excluded != [], do: Repo.delete_all(from(k in Key, where: k.address_hash in ^excluded))

    if rows != [] do
      Repo.insert_all(Key, rows,
        conflict_target: :address_hash,
        on_conflict: {:replace, [:metadata_key, :code_length, :source_id]}
      )
    end

    rows
  end

  def targets(bucket, cursor, size) do
    query =
      from(k in Key,
        left_join: sc in SmartContract,
        on: sc.address_hash == k.address_hash,
        where: is_nil(sc.address_hash),
        order_by: k.address_hash,
        limit: ^size,
        select: k
      )

    query |> after_cursor(cursor) |> in_bucket(bucket) |> Repo.all()
  end

  defp after_cursor(query, nil), do: query
  defp after_cursor(query, cursor), do: where(query, [k], k.address_hash > ^cursor)

  defp in_bucket(query, nil), do: query

  defp in_bucket(query, bucket),
    do: where(query, [k], k.metadata_key == ^bucket.metadata_key and k.code_length == ^bucket.code_length)

  def candidates(key) do
    failed =
      "contract_sibling_failures"
      |> where([f], f.address_hash == ^key.address_hash.bytes)
      |> select([f], f.source_id)
      |> Repo.all()
      |> MapSet.new()

    key
    |> candidate_query()
    |> Repo.all()
    |> Enum.uniq_by(&elem(&1, 1))
    |> Enum.reject(fn {_hash, source_id} -> MapSet.member?(failed, source_id) end)
    |> Enum.take(3)
  end

  def candidate_query(key) do
    from(k in Key,
      join: sc in SmartContract,
      on: sc.address_hash == k.address_hash,
      where:
        k.metadata_key == ^key.metadata_key and k.code_length == ^key.code_length and
          not is_nil(k.source_id) and k.address_hash != ^key.address_hash and
          sc.is_changed_bytecode == false,
      order_by: [desc: sc.inserted_at, desc: k.address_hash],
      select: {k.address_hash, k.source_id}
    )
  end

  # Share one background compile across replicas without holding a connection
  # during HTTP. A crashed owner's lease expires after the five-minute request
  # deadline. Only that owner may clear its deadline.
  def with_compiler_slot(fun) do
    claim = """
    INSERT INTO contract_sibling_progress AS progress (id, last_hash, proof_until)
    VALUES (1, ''::bytea, clock_timestamp() + interval '6 minutes')
    ON CONFLICT (id) DO UPDATE SET proof_until = EXCLUDED.proof_until
    WHERE progress.proof_until IS NULL OR progress.proof_until <= clock_timestamp()
    RETURNING proof_until
    """

    case Repo.query!(claim).rows do
      [[deadline]] ->
        try do
          fun.()
        after
          Repo.query!("UPDATE contract_sibling_progress SET proof_until = NULL WHERE id = 1 AND proof_until = $1", [
            deadline
          ])
        end

      [] ->
        :busy
    end
  end

  def remember(hash, id) do
    Repo.insert_all("contract_sibling_failures", [%{address_hash: hash.bytes, source_id: id}], on_conflict: :nothing)
  end
end
