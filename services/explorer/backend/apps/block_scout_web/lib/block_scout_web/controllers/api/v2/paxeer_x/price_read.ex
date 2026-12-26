defmodule BlockScoutWeb.API.V2.PaxeerX.PriceRead do
  @moduledoc "Translate submission read backpressure into a retryable response."

  defmacro __using__(_) do
    quote do
      def action(conn, opts) do
        super(conn, opts)
      rescue
        _ in [Explorer.Chain.PaxeerX.PriceGate.Unavailable, DBConnection.ConnectionError] ->
          conn
          |> put_resp_header("retry-after", "1")
          |> put_status(:service_unavailable)
          |> json(%{message: "Price submissions temporarily unavailable"})
      end
    end
  end
end
