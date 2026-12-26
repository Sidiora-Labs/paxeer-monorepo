defmodule Explorer.Chain.Fetcher.ContractCodeSweep do
  @moduledoc """
  Optional, resumable pass over indexed contract bytecode.
  """

  use GenServer, restart: :transient

  import Ecto.Query
  require Logger

  alias Explorer.Chain.Address
  alias Explorer.Chain.Fetcher.CheckBytecodeMatchingOnDemand
  alias Explorer.Migrator.MigrationStatus
  alias Explorer.Repo
  alias Explorer.Utility.AddressContractCodeFetchAttempt

  @name "contract_code_sweep"
  @initial %{
    "read" => 0,
    "changed" => 0,
    "failed" => 0,
    "cursor" => nil,
    "retry_round" => 0,
    "resume_at" => 0,
    "retry_queue" => [],
    "open_failures" => []
  }

  def start_link(_), do: GenServer.start_link(__MODULE__, [], name: __MODULE__)

  @impl true
  def init(_) do
    if Application.get_env(:explorer, __MODULE__, [])[:enabled], do: init_enabled(), else: :ignore
  end

  defp init_enabled do
    case MigrationStatus.fetch(@name) do
      %{status: "completed"} ->
        :ignore

      %{meta: meta} ->
        schedule(Map.merge(@initial, meta || %{}))

      nil ->
        {:ok, _} = MigrationStatus.set_status(@name, "started")
        {:ok, _} = MigrationStatus.set_meta(@name, @initial)
        schedule(@initial)
    end
  end

  defp schedule(meta) do
    rate = Application.get_env(:explorer, __MODULE__, [])[:addresses_per_minute] || 60
    interval = ceil(60_000 / min(max(rate, 1), 60))
    delay = max(interval, meta["resume_at"] - System.system_time(:millisecond))
    Process.send_after(self(), :next, delay)
    {:ok, meta}
  end

  @impl true
  def handle_info(:next, meta) do
    case next_item(meta) do
      :done ->
        finish_or_retry(meta)

      {hash, next_meta} ->
        result = CheckBytecodeMatchingOnDemand.check(hash)
        progress = count_result(next_meta, result, hash)
        {:ok, _} = MigrationStatus.set_meta(@name, progress)
        schedule(progress)
        {:noreply, progress}
    end
  end

  defp next_item(%{"retry_queue" => [hash | rest]} = meta) do
    {:ok, parsed} = Explorer.Chain.Hash.Address.cast(hash)
    {parsed, %{meta | "retry_queue" => rest}}
  end

  defp next_item(%{"retry_round" => round}) when round > 0, do: :done

  defp next_item(%{"cursor" => cursor} = meta) do
    query =
      from(a in Address,
        where: not is_nil(a.contract_code) and fragment("octet_length(?) > 3", a.contract_code),
        order_by: a.hash,
        limit: 1,
        select: a.hash
      )

    hash =
      if cursor do
        with {:ok, parsed} <- Explorer.Chain.Hash.Address.cast(cursor),
             do: Repo.one(where(query, [a], a.hash > ^parsed))
      else
        Repo.one(query)
      end

    if hash, do: {hash, Map.put(meta, "cursor", to_string(hash))}, else: :done
  end

  defp count_result(meta, :skipped, _), do: meta
  defp count_result(meta, :deferred, hash), do: remember(meta, hash)
  defp count_result(meta, :unchanged, _), do: increment(meta, "read")
  defp count_result(meta, :changed, _), do: meta |> increment("read") |> increment("changed")
  defp count_result(meta, :failed, hash), do: meta |> increment("read") |> increment("failed") |> remember(hash)

  defp increment(meta, key), do: Map.update!(meta, key, &(&1 + 1))
  defp remember(meta, hash), do: Map.update!(meta, "open_failures", &[to_string(hash) | &1])

  defp finish_or_retry(%{"open_failures" => failures, "retry_round" => round} = meta)
       when failures != [] and round < 2 do
    # Persist the deadline too, so restarting during backoff cannot burn a retry.
    resume_at = System.system_time(:millisecond) + :timer.seconds(AddressContractCodeFetchAttempt.retry_seconds())

    progress = %{
      meta
      | "retry_queue" => Enum.reverse(failures),
        "open_failures" => [],
        "retry_round" => round + 1,
        "resume_at" => resume_at
    }

    {:ok, _} = MigrationStatus.set_meta(@name, progress)
    schedule(progress)
    {:noreply, progress}
  end

  defp finish_or_retry(meta) do
    open = Map.get(meta, "open_failures", [])
    {:ok, _} = MigrationStatus.set_status(@name, "completed")

    Logger.info(
      "Contract code sweep finished read=#{meta["read"]} changed=#{meta["changed"]} failed=#{meta["failed"]} open=#{length(open)} addresses=#{Enum.join(open, ",")}"
    )

    {:stop, :normal, meta}
  end
end
