defmodule BlockScoutWeb.API.V2.PaxeerX.PoolsView do
  use BlockScoutWeb, :view
  def render("pool.json", %{pool: pool}), do: prepare_pool(pool)

  def render("pools.json", %{items: items, next_page_params: next}) do
    %{items: Enum.map(items, &prepare_pool/1), next_page_params: next}
  end

  def render("events.json", %{items: items, next_page_params: next}) do
    %{items: Enum.map(items, &prepare_event/1), next_page_params: next}
  end

  def prepare_pool(pool) do
    %{
      id: to_string(pool.id),
      class: pool.class,
      manager: to_string(pool.manager),
      block_number: pool.block_number,
      parameters: pool.parameters
    }
  end

  def prepare_event(event) do
    %{
      pool_id: to_string(event.pool_id),
      event_name: event.event_name,
      block_number: event.block_number,
      block_hash: to_string(event.block_hash),
      transaction_hash: to_string(event.transaction_hash),
      log_index: event.log_index,
      parameters: event.parameters
    }
  end
end
