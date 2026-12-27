defmodule BlockScoutWeb.API.V2.PaxeerX.PriceRead do
  @moduledoc "Translate read backpressure into a retryable response."

  defmacro __using__(opts) do
    message = Keyword.get(opts, :message, "This data is temporarily unavailable. Try again in a moment.")

    quote do
      def action(conn, opts) do
        # Parallel preloads propagate query failures as linked task exits.
        previous = Process.flag(:trap_exit, true)

        try do
          super(conn, opts)
        rescue
          _ in [Explorer.Chain.PaxeerX.PriceGate.Unavailable, DBConnection.ConnectionError] ->
            price_read_unavailable(conn)
        catch
          :exit, {%DBConnection.ConnectionError{}, _stack} -> price_read_unavailable(conn)
        after
          Process.flag(:trap_exit, previous)
        end
      end

      defp price_read_unavailable(conn) do
        conn
        |> put_resp_header("retry-after", "1")
        |> put_status(:service_unavailable)
        |> json(%{message: unquote(message)})
      end
    end
  end
end
