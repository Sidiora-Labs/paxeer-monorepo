defmodule Explorer.SmartContract.SiblingVerification.Source do
  @moduledoc """
  Rebuilds a standard JSON compilation from a published source. The digest
  identifies the compiler input across deployments, excluding constructor data.
  """

  import Ecto.Query

  alias Explorer.Chain.{Address, SmartContract}
  alias Explorer.Repo
  alias Explorer.SmartContract.{Helper, RustVerifierInterface, Solidity, Vyper}

  @languages %{solidity: "Solidity", vyper: "Vyper", yul: "Yul"}

  def id(%{language: language} = source) when is_map_key(@languages, language) do
    :crypto.hash(:sha256, :erlang.term_to_binary({source.compiler_version, input(source)}, [:deterministic]))
  end

  def id(_), do: nil

  defp input(source) do
    files = Map.new(source.smart_contract_additional_sources, &{&1.file_name, %{"content" => &1.contract_source_code}})
    ext = Map.fetch!(%{solidity: "sol", vyper: "vy", yul: "yul"}, source.language)
    path = source.file_path || "#{source.name}.#{ext}"

    %{
      "language" => Map.fetch!(@languages, source.language),
      "sources" => Map.put(files, path, %{"content" => source.contract_source_code}),
      "settings" => source.compiler_settings || settings(source)
    }
  end

  defp settings(source) do
    optimizer =
      if source.language == :vyper do
        %{"optimize" => source.optimization}
      else
        %{"optimizer" => %{"enabled" => source.optimization, "runs" => source.optimization_runs || 200}}
      end

    libs = Map.new(source.external_libraries || [], &{&1.name, &1.address_hash})
    settings = if libs == %{}, do: optimizer, else: Map.put(optimizer, "libraries", %{"" => libs})

    if source.evm_version in [nil, "", "default"],
      do: settings,
      else: Map.put(settings, "evmVersion", source.evm_version)
  end

  def prove(target, source, {creation, runtime, metadata}) do
    {url, publisher} = verifier(source.language)

    body =
      %{"compilerVersion" => source.compiler_version, "input" => Jason.encode!(input(source)), "metadata" => metadata}
      |> Helper.prepare_bytecode_for_microservice(creation, runtime)

    case RustVerifierInterface.http_post_request(url, body, [:sibling]) do
      {:ok, answer, parts} ->
        # The solo endpoint checks only the submitted bytecode. A matching
        # constructor can return code other than the compiled runtime.
        if is_nil(creation) or runtime_matches?(target.contract_code.bytes, answer, parts),
          do: publish(target, source, publisher, answer),
          else: :mismatch

      outcome ->
        outcome
    end
  end

  defp runtime_matches?(runtime, %{"deployedBytecodeArtifacts" => json}, [_ | _] = parts) when is_binary(json) do
    with {:ok, artifacts} when is_map(artifacts) <- Jason.decode(json),
         refs when is_map(refs) <- artifacts["immutableReferences"] || %{},
         hex = Enum.map_join(parts, fn %{"data" => "0x" <> data} -> data end),
         {:ok, compiled} when byte_size(compiled) == byte_size(runtime) <-
           Base.decode16(hex, case: :mixed) do
      refs
      |> Enum.reduce(runtime, fn {_id, locations}, code -> clear_immutable(code, locations) end)
      |> Kernel.==(compiled)
    else
      _ -> false
    end
  end

  defp runtime_matches?(_, _, _), do: false

  # All references to one immutable must contain the same value. Only
  # compiler-declared slots may differ from the zero-filled template.
  defp clear_immutable(code, [%{"start" => start, "length" => size} | _] = locations)
       when size > 0 do
    value = binary_part(code, start, size)

    Enum.reduce(locations, code, fn %{"start" => offset, "length" => ^size}, bytes ->
      <<prefix::binary-size(offset), ^value::binary-size(size), suffix::binary>> = bytes
      <<prefix::binary, 0::size(size)-unit(8), suffix::binary>>
    end)
  end

  defp verifier(:vyper),
    do: {RustVerifierInterface.vyper_standard_json_verification_url(), Vyper.Publisher}

  defp verifier(_),
    do: {RustVerifierInterface.solidity_standard_json_verification_url(), Solidity.Publisher}

  # The network request must never hold a database lock. Serialize with the
  # normal publisher's address update only after the verifier has answered.
  defp publish(target, source, publisher, answer) do
    Repo.transaction(fn ->
      current = Repo.one(from(a in Address, where: a.hash == ^target.hash, lock: "FOR UPDATE"))

      eligible =
        source.address_hash
        |> SmartContract.get_by_address_hash_query()
        |> where([s], s.is_changed_bytecode == false)
        |> lock("FOR SHARE")
        |> Repo.one()
        |> Repo.preload(:smart_contract_additional_sources)

      if eligible && id(eligible) == id(source) && current &&
           current.contract_code == target.contract_code && !current.verified &&
           !Repo.exists?(SmartContract.get_by_address_hash_query(target.hash)) do
        save(publisher, answer, target.hash, %{"license_type" => eligible.license_type})
      end
    end)
  end

  defp save(publisher, answer, hash, params) do
    case publisher.process_rust_verifier_response(answer, hash, params, true, true, false) do
      {:ok, contract} -> contract
      {:error, _} -> Repo.rollback(:publish_failed)
    end
  end
end
