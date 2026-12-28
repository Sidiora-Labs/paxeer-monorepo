defmodule Explorer.Market.TokenFigures.Catalog do
  @moduledoc false
  import Ecto.Query
  import Explorer.Market.TokenFigures.Values
  alias Explorer.{Chain, Market}
  alias Explorer.Chain.{Address, Block, Token, Transaction}
  alias Explorer.Chain.Address.CurrentTokenBalance
  alias Explorer.Market.Source.Chainflow

  @sid "0x21f7b20a555199fa73a238b1a91fd0f549068fee"

  defp repo, do: Chain.select_repo(api?: true)

  def load do
    creation =
      from(tx in Transaction,
        where:
          tx.created_contract_address_hash == parent_as(:token).contract_address_hash and tx.block_consensus == true,
        order_by: [desc_nulls_last: tx.block_number],
        limit: 1,
        select: %{time: tx.block_timestamp}
      )

    # The limit belongs inside the lateral join so each token can use its balance index.
    balances =
      from(b in CurrentTokenBalance,
        where: b.token_contract_address_hash == parent_as(:token).contract_address_hash,
        where: b.value > 0 and b.address_hash != ^Explorer.Chain.SmartContract.burn_address_hash_string(),
        order_by: [desc: b.value, desc: b.address_hash],
        limit: 50,
        select: %{hash: b.address_hash, amount: b.value}
      )

    query =
      from(t in Token,
        as: :token,
        left_join: a in Address,
        on: a.hash == t.contract_address_hash,
        left_lateral_join: tx in subquery(creation),
        on: true,
        left_lateral_join: b in subquery(balances),
        on: true,
        left_join: holder in Address,
        on: holder.hash == b.hash,
        where: t.type == "ERC-20",
        order_by: [asc: t.contract_address_hash, desc: b.amount, desc: b.hash],
        select:
          {%{
             address: t.contract_address_hash,
             name: t.name,
             symbol: t.symbol,
             icon_url: t.icon_url,
             decimals: t.decimals,
             holders: t.holder_count,
             total_supply: t.total_supply,
             stored_price_usd: type(fragment("?::numeric", t.fiat_value), :decimal),
             verified: a.verified,
             created_at: tx.time
           },
           %{
             hash: b.hash,
             amount: b.amount,
             is_contract: not is_nil(holder.contract_code),
             name:
               fragment(
                 "(SELECT name FROM address_names WHERE address_hash = ? ORDER BY \"primary\" DESC NULLS LAST, id LIMIT 1)",
                 b.hash
               )
           }}
      )

    rows = repo().all(query) |> Enum.group_by(&elem(&1, 0), &elem(&1, 1))

    tokens =
      Map.new(rows, fn {row, _} ->
        decimals = row.decimals && Decimal.to_integer(row.decimals)
        address = to_string(row.address)

        {address,
         %{
           row
           | address: Address.checksum(row.address),
             decimals: decimals,
             total_supply: scaled(row.total_supply, decimals),
             created_at: unix(row.created_at),
             stored_price_usd: string(row.stored_price_usd)
         }}
      end)

    holders =
      Map.new(rows, fn {row, balances} ->
        address = to_string(row.address)

        {address,
         for(b <- balances, b.hash, do: holder(b.hash, b.name, b.is_contract, b.amount, tokens[address].decimals))}
      end)

    {:ok, {Map.put(tokens, "native", native()), holders}}
  end

  def accounts do
    options = [
      api?: true,
      paging_options: %Explorer.PagingOptions{page_size: 50},
      necessity_by_association: %{names: :optional}
    ]

    entries =
      for a <- Address.list_top_addresses(options) |> Enum.take(50) do
        name = Enum.find(a.names, & &1.primary) || List.first(a.names)
        holder(a.hash, name && name.name, not is_nil(a.contract_code), a.fetched_coin_balance.value, 18)
      end

    {:ok, entries}
  end

  defp holder(hash, name, contract, raw, decimals) do
    %{address: Address.checksum(hash), name: name, is_contract: contract, amount: scaled(raw, decimals)}
  end

  def shares(entries, supply) do
    Enum.map(entries, fn item ->
      share =
        if item.amount && supply && Decimal.gt?(supply, 0) do
          item.amount |> Decimal.mult(100) |> Decimal.div(supply) |> Decimal.round(4) |> string()
        end

      Map.put(item, :share, share)
    end)
  end

  def native do
    %{
      address: "native",
      name: "PAX",
      symbol: "PAX",
      decimals: 18,
      holders: nil,
      verified: nil,
      icon_url: nil,
      total_supply: nil,
      created_at: nil,
      stored_price_usd: nil
    }
  end

  # Compare consensus block times, not a guessed blocks-per-minute constant.
  def current?(%{"height" => height, "integrity" => "healthy", "observedAt" => observed}) do
    with h when is_integer(h) and h >= 0 <- integer(height),
         t when is_integer(t) <- unix(observed) do
      query =
        from(b in Block,
          left_join: w in Block,
          on: w.consensus and w.number == ^h,
          where: b.consensus,
          order_by: [desc: b.number],
          limit: 1,
          select: {b.number, b.timestamp, w.timestamp}
        )

      case repo().one(query) do
        {number, _, _} when h >= number -> true
        {_, head, %DateTime{} = block} -> DateTime.diff(head, block) <= 120
        _ -> false
      end
    else
      _ -> false
    end
  end

  def current?(_), do: false

  def feeds do
    settings = Application.get_env(:explorer, Chainflow, [])

    sid =
      Enum.find_value(settings[:tokens] || [], @sid, fn
        [address, symbol] -> if symbol == settings[:secondary_coin_symbol], do: String.downcase(address)
        _ -> nil
      end)

    %{"native" => :native, sid => :secondary}
  end

  def wrappers do
    settings = Application.get_env(:explorer, Chainflow, [])

    for [address, symbol] <- settings[:tokens] || [],
        is_binary(address),
        symbol == settings[:coin_symbol],
        Market.Source.native_coin_source() == Chainflow,
        into: MapSet.new(),
        do: String.downcase(address)
  end

  # As in Chainflow.fetch_tokens/2 only the unit price is shared with PAX.
  def wrapper_figures(row, {coin, time, received}) do
    price = string(coin.fiat_value)
    valuation = if row.total_supply, do: string(Decimal.mult(price, row.total_supply))

    %{
      row
      | price_usd: price,
        price_source: "chainflow",
        stored_price_usd: nil,
        updated_at: time,
        observed_at: received,
        source_observed_at: unix(coin.last_updated),
        market_cap_usd: valuation,
        fdv_usd: valuation
    }
  end

  def received(feed), do: Explorer.Market.Fetcher.Coin.received(feed == :secondary)

  def quote(:native), do: Market.get_coin_exchange_rate()
  def quote(:secondary), do: Market.get_secondary_coin_exchange_rate()

  def supply(token, quote) do
    %{
      circulating_supply: string(quote.available_supply),
      total_supply: token.total_supply || string(quote.total_supply),
      icon_url: token.icon_url || quote.image_url,
      stored_price_usd: nil
    }
  end

  def figures(token, {quote, timestamp, received}) do
    native? = token.address == "native"
    supply = supply(token, quote)
    total = supply.total_supply
    price = string(quote.fiat_value)
    fdv = if total && price, do: Decimal.mult(price, total)

    cap =
      cond do
        native? and not is_nil(quote.available_supply) -> Decimal.mult(price, quote.available_supply)
        not native? and not is_nil(fdv) and not is_nil(quote.market_cap) -> Decimal.min(fdv, quote.market_cap)
        true -> quote.market_cap
      end

    Map.merge(supply, %{
      price_usd: price,
      price_source: "chainflow",
      updated_at: timestamp,
      observed_at: received,
      source_observed_at: unix(quote.last_updated),
      market_cap_usd: string(cap),
      fdv_usd: string(fdv),
      volume_24h_usd: nil
    })
  end
end
