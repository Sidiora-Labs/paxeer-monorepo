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
        if runtime_matches?(target, source.language, answer, parts) and valid_source?(answer),
          do: publish(target, source, publisher, answer),
          else: :mismatch

      outcome ->
        outcome
    end
  end

  # Validate the fields the publishers destructure and decode before taking locks.
  defp valid_source?(%{
         "fileName" => file,
         "contractName" => name,
         "compilerVersion" => version,
         "compilerSettings" => settings,
         "sourceFiles" => files,
         "constructorArguments" => args,
         "abi" => abi
       })
       when is_binary(file) and is_binary(name) and is_binary(version) and is_binary(settings) and
              is_map(files) and is_map_key(files, file) and (is_binary(args) or is_nil(args)) and
              (is_binary(abi) or is_nil(abi)) do
    with {:ok, config} when is_map(config) <- Jason.decode(settings),
         {:ok, entries} when is_list(entries) or is_nil(entries) <- Jason.decode(abi || "null") do
      Enum.all?(files, fn {_, text} -> is_binary(text) end) and
        Enum.all?(entries || [], &is_map/1) and
        (is_map(config["optimizer"]) or is_nil(config["optimizer"])) and
        (is_map(config["libraries"]) or is_nil(config["libraries"]))
    else
      _ -> false
    end
  end

  defp valid_source?(_), do: false

  defp runtime_matches?(target, language, %{"deployedBytecodeArtifacts" => json}, [_ | _] = parts)
       when is_binary(json) do
    runtime = target.contract_code.bytes

    with {:ok, artifacts} when is_map(artifacts) <- Jason.decode(json),
         refs when is_map(refs) or is_nil(refs) <- artifacts["immutableReferences"],
         {:ok, compiled} when byte_size(compiled) == byte_size(runtime) <- decode_parts(parts) do
      matches?(compiled, runtime, refs || %{}, language, target.hash.bytes)
    else
      _ -> false
    end
  end

  defp runtime_matches?(_, _, _, _), do: false

  defp decode_parts(parts) do
    Enum.reduce_while(parts, {:ok, <<>>}, fn
      %{"data" => "0x" <> hex}, {:ok, code} when hex != "" ->
        case Base.decode16(hex, case: :mixed) do
          {:ok, bytes} -> {:cont, {:ok, code <> bytes}}
          :error -> {:halt, :error}
        end

      _, _ ->
        {:halt, :error}
    end)
  end

  # Solidity libraries patch PUSH20 0 ADDRESS EQ with their own address.
  # Neither an arbitrary address nor a linked call site is interchangeable.
  defp matches?(<<0x73, 0::160, 0x30, 0x14, rest::binary>>, runtime, refs, :solidity, address)
       when map_size(refs) == 0 do
    runtime == <<0x73, address::binary, 0x30, 0x14, rest::binary>>
  end

  defp matches?(compiled, runtime, refs, _, _) do
    ranges =
      Enum.flat_map(refs, fn
        {id, [_ | _] = locations} ->
          Enum.map(locations, fn
            %{"start" => offset, "length" => size} when is_integer(offset) and is_integer(size) and size > 0 ->
              {offset, size, id}

            _ ->
              :invalid
          end)

        _ ->
          [:invalid]
      end)

    match_ranges?(Enum.sort(ranges), compiled, runtime, 0, %{})
  end

  # Walk disjoint ranges in byte order. Compare every gap, the zero template
  # and all occurrences of a value against the original, unmodified bytes.
  defp match_ranges?([], compiled, runtime, cursor, _) do
    size = byte_size(runtime) - cursor
    binary_part(compiled, cursor, size) == binary_part(runtime, cursor, size)
  end

  defp match_ranges?([{offset, size, id} | rest], compiled, runtime, cursor, values)
       when offset >= cursor and offset + size <= byte_size(runtime) do
    gap = offset - cursor
    value = binary_part(runtime, offset, size)

    binary_part(runtime, cursor, gap) == binary_part(compiled, cursor, gap) and
      binary_part(compiled, offset, size) == :binary.copy(<<0>>, size) and
      Map.get(values, id, value) == value and
      match_ranges?(rest, compiled, runtime, offset + size, Map.put(values, id, value))
  end

  defp match_ranges?(_, _, _, _, _), do: false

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
