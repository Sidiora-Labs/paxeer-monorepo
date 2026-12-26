defmodule Explorer.SmartContract.RustVerifierInterfaceBehaviour do
  @moduledoc """
    This behaviour module was created in order to add possibility to extend the functionality of RustVerifierInterface
  """
  defmacro __using__(_) do
    # credo:disable-for-next-line
    quote([]) do
      alias Explorer.HttpClient
      alias Explorer.Utility.Microservice
      require Logger

      @post_timeout :timer.minutes(5)
      @connect_timeout :timer.seconds(3)
      @request_error_msg "Verification service unavailable. Please retry later."

      def verify_multi_part(
            %{
              "bytecode" => _,
              "bytecodeType" => _,
              "compilerVersion" => _,
              "sourceFiles" => _,
              "evmVersion" => _,
              "optimizationRuns" => _,
              "libraries" => _
            } = body,
            metadata
          ) do
        http_post_request(solidity_multiple_files_verification_url(), append_metadata(body, metadata))
      end

      def verify_standard_json_input(
            %{
              "bytecode" => _,
              "bytecodeType" => _,
              "compilerVersion" => _,
              "input" => _
            } = body,
            metadata
          ) do
        http_post_request(solidity_standard_json_verification_url(), append_metadata(body, metadata))
      end

      def zksync_verify_standard_json_input(
            %{
              "code" => _,
              "solcCompiler" => _,
              "zkCompiler" => _,
              "input" => _
            } = body,
            metadata
          ) do
        http_post_request(solidity_standard_json_verification_url(), append_metadata(body, metadata))
      end

      def vyper_verify_multipart(
            %{
              "bytecode" => _,
              "bytecodeType" => _,
              "compilerVersion" => _,
              "sourceFiles" => _
            } = body,
            metadata
          ) do
        http_post_request(vyper_multiple_files_verification_url(), append_metadata(body, metadata))
      end

      def vyper_verify_standard_json(
            %{
              "bytecode" => _,
              "bytecodeType" => _,
              "compilerVersion" => _,
              "input" => _
            } = body,
            metadata
          ) do
        http_post_request(vyper_standard_json_verification_url(), append_metadata(body, metadata))
      end

      def http_post_request(url, body, options \\ []) do
        headers = [{"Content-Type", "application/json"}]

        case HttpClient.post(url, Jason.encode!(body), put_api_key_header(headers),
               timeout: @connect_timeout,
               recv_timeout: @post_timeout
             ) do
          {:ok, %{body: body, status_code: status}} when options == [:sibling] ->
            sibling_response(status, body)

          {:error, _} when options == [:sibling] ->
            :retry

          {:ok, %{status_code: status}} when status in [429, 502, 503, 504] ->
            {:error, @request_error_msg}

          {:ok, %{body: body}} ->
            process_verifier_response(body, options)

          {:error, _} ->
            Logger.error(@request_error_msg)
            {:error, @request_error_msg}
        end
      end

      defp sibling_response(200, body) do
        case Jason.decode(body) do
          {:ok,
           %{
             "status" => "SUCCESS",
             "source" => %{"matchType" => kind} = source,
             "extraData" => %{"localDeployedBytecodeParts" => parts}
           }}
          when kind in ["FULL", "PARTIAL"] ->
            {:ok, source, parts}

          {:ok, _} ->
            :mismatch

          {:error, _} ->
            :retry
        end
      end

      defp sibling_response(status, _) when status in [400, 413, 422], do: :mismatch
      defp sibling_response(_, _), do: :retry

      defp put_api_key_header(headers) do
        api_key = Application.get_env(:explorer, Explorer.SmartContract.RustVerifierInterfaceBehaviour)[:api_key]

        if api_key do
          [{"x-api-key", api_key} | headers]
        else
          headers
        end
      end

      def http_get_request(url) do
        case HttpClient.get(url) do
          {:ok, %{body: body, status_code: 200}} ->
            process_verifier_response(body, [])

          {:ok, %{body: body, status_code: _}} ->
            {:error, body}

          {:error, _} ->
            Logger.error(@request_error_msg)
            {:error, @request_error_msg}
        end
      end

      def get_versions_list do
        http_get_request(versions_list_url())
      end

      def vyper_get_versions_list do
        http_get_request(vyper_versions_list_url())
      end

      def process_verifier_response(body, options) when is_binary(body) do
        case Jason.decode(body) do
          {:ok, decoded} when is_map(decoded) ->
            process_verifier_response(decoded, options)

          _ ->
            invalid_response()
        end
      end

      def process_verifier_response(%{"status" => "SUCCESS", "source" => %{"contractName" => _} = source}, _) do
        {:ok, source}
      end

      # zksync
      def process_verifier_response(%{"verificationSuccess" => success}, _) do
        {:ok, success}
      end

      # zksync
      def process_verifier_response(%{"verificationFailure" => %{"message" => error}}, _) do
        {:error, error}
      end

      # zksync
      def process_verifier_response(%{"compilationFailure" => %{"message" => error}}, _) do
        {:error, error}
      end

      def process_verifier_response(%{"status" => "FAILURE", "message" => error}, _) when is_binary(error) do
        {:error, error}
      end

      def process_verifier_response(%{"compilerVersions" => versions}, _), do: {:ok, versions}

      # zksync
      def process_verifier_response(%{"solcCompilers" => solc_compilers, "zkCompilers" => zk_compilers}, _),
        do: {:ok, {solc_compilers, zk_compilers}}

      def process_verifier_response(%{"message" => message}, _) when is_binary(message), do: {:error, message}
      def process_verifier_response(_, _), do: invalid_response()

      defp invalid_response do
        {:error, "Verification service returned an invalid response. Please retry later."}
      end

      # Uses url encoded ("%3A") version of ':', as ':' symbol breaks `Bypass` library during tests.
      # https://github.com/PSPDFKit-labs/bypass/issues/122

      def solidity_multiple_files_verification_url,
        do: base_api_url() <> "/verifier/solidity/sources%3Averify-multi-part"

      def vyper_multiple_files_verification_url,
        do: base_api_url() <> "/verifier/vyper/sources%3Averify-multi-part"

      def vyper_standard_json_verification_url,
        do: base_api_url() <> "/verifier/vyper/sources%3Averify-standard-json"

      def solidity_standard_json_verification_url do
        base_api_url() <> verifier_path() <> "/solidity/sources%3Averify-standard-json"
      end

      def versions_list_url do
        base_api_url() <> verifier_path() <> "/solidity/versions"
      end

      defp verifier_path do
        if Application.get_env(:explorer, :chain_type) == :zksync do
          "/zksync-verifier"
        else
          "/verifier"
        end
      end

      def vyper_versions_list_url, do: base_api_url() <> "/verifier/vyper/versions"

      def base_api_url, do: "#{base_url()}" <> "/api/v2"

      def base_url do
        Microservice.base_url(Explorer.SmartContract.RustVerifierInterfaceBehaviour)
      end

      def enabled?, do: Application.get_env(:explorer, Explorer.SmartContract.RustVerifierInterfaceBehaviour)[:enabled]

      defp append_metadata(body, metadata) when is_map(body) do
        body
        |> Map.put("metadata", metadata)
      end
    end
  end
end
