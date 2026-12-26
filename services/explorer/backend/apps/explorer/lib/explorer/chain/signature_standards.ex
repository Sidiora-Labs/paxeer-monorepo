defmodule Explorer.Chain.SignatureStandards do
  @moduledoc """
  Common ABI selectors, compiled once. Calls use four bytes. Events use the
  entire signature topic and the number of remaining (indexed) topics.
  """

  alias ABI.FunctionSelector

  @user_op "(address,uint256,bytes,bytes,uint256,uint256,uint256,uint256,uint256,bytes,bytes)"
  @packed_op "(address,uint256,bytes,bytes,bytes32,uint256,bytes32,bytes,bytes)"

  @calls [
    # ERC-20, ERC-721, ERC-165
    {"name()", []},
    {"symbol()", []},
    {"decimals()", []},
    {"totalSupply()", []},
    {"balanceOf(address)", ~w(account)},
    {"allowance(address,address)", ~w(owner spender)},
    {"approve(address,uint256)", ~w(spender amount)},
    {"transfer(address,uint256)", ~w(to amount)},
    {"transferFrom(address,address,uint256)", ~w(from to amount)},
    {"increaseAllowance(address,uint256)", ~w(spender addedValue)},
    {"decreaseAllowance(address,uint256)", ~w(spender subtractedValue)},
    {"supportsInterface(bytes4)", ~w(interfaceId)},
    {"ownerOf(uint256)", ~w(tokenId)},
    {"getApproved(uint256)", ~w(tokenId)},
    {"setApprovalForAll(address,bool)", ~w(operator approved)},
    {"isApprovedForAll(address,address)", ~w(owner operator)},
    {"tokenURI(uint256)", ~w(tokenId)},
    {"tokenByIndex(uint256)", ~w(index)},
    {"tokenOfOwnerByIndex(address,uint256)", ~w(owner index)},
    {"safeTransferFrom(address,address,uint256)", ~w(from to tokenId)},
    {"safeTransferFrom(address,address,uint256,bytes)", ~w(from to tokenId data)},
    {"onERC721Received(address,address,uint256,bytes)", ~w(operator from tokenId data)},
    # ERC-1155
    {"uri(uint256)", ~w(id)},
    {"balanceOf(address,uint256)", ~w(account id)},
    {"balanceOfBatch(address[],uint256[])", ~w(accounts ids)},
    {"safeTransferFrom(address,address,uint256,uint256,bytes)", ~w(from to id value data)},
    {"safeBatchTransferFrom(address,address,uint256[],uint256[],bytes)", ~w(from to ids values data)},
    {"onERC1155Received(address,address,uint256,uint256,bytes)", ~w(operator from id value data)},
    {"onERC1155BatchReceived(address,address,uint256[],uint256[],bytes)", ~w(operator from ids values data)},
    # ERC-2612, wrapped native token and ERC-4626
    {"permit(address,address,uint256,uint256,uint8,bytes32,bytes32)", ~w(owner spender value deadline v r s)},
    {"nonces(address)", ~w(owner)},
    {"DOMAIN_SEPARATOR()", []},
    {"deposit()", []},
    {"withdraw(uint256)", ~w(wad)},
    {"asset()", []},
    {"totalAssets()", []},
    {"convertToShares(uint256)", ~w(assets)},
    {"convertToAssets(uint256)", ~w(shares)},
    {"maxDeposit(address)", ~w(receiver)},
    {"previewDeposit(uint256)", ~w(assets)},
    {"deposit(uint256,address)", ~w(assets receiver)},
    {"maxMint(address)", ~w(receiver)},
    {"previewMint(uint256)", ~w(shares)},
    {"mint(uint256,address)", ~w(shares receiver)},
    {"maxWithdraw(address)", ~w(owner)},
    {"previewWithdraw(uint256)", ~w(assets)},
    {"withdraw(uint256,address,address)", ~w(assets receiver owner)},
    {"maxRedeem(address)", ~w(owner)},
    {"previewRedeem(uint256)", ~w(shares)},
    {"redeem(uint256,address,address)", ~w(shares receiver owner)},
    # Ownable, AccessControl, UUPS and ERC-1967
    {"owner()", []},
    {"pendingOwner()", []},
    {"transferOwnership(address)", ~w(newOwner)},
    {"renounceOwnership()", []},
    {"acceptOwnership()", []},
    {"DEFAULT_ADMIN_ROLE()", []},
    {"hasRole(bytes32,address)", ~w(role account)},
    {"getRoleAdmin(bytes32)", ~w(role)},
    {"grantRole(bytes32,address)", ~w(role account)},
    {"revokeRole(bytes32,address)", ~w(role account)},
    {"renounceRole(bytes32,address)", ~w(role account)},
    {"proxiableUUID()", []},
    {"UPGRADE_INTERFACE_VERSION()", []},
    {"implementation()", []},
    {"admin()", []},
    {"changeAdmin(address)", ~w(newAdmin)},
    {"upgradeTo(address)", ~w(newImplementation)},
    {"upgradeToAndCall(address,bytes)", ~w(newImplementation data)},
    # Multicall
    {"multicall(bytes[])", ~w(data)},
    {"multicall(uint256,bytes[])", ~w(deadline data)},
    {"multicall(bytes32,bytes[])", ~w(previousBlockhash data)},
    {"aggregate((address,bytes)[])", ~w(calls)},
    {"blockAndAggregate((address,bytes)[])", ~w(calls)},
    {"tryAggregate(bool,(address,bytes)[])", ~w(requireSuccess calls)},
    {"tryBlockAndAggregate(bool,(address,bytes)[])", ~w(requireSuccess calls)},
    {"aggregate3((address,bool,bytes)[])", ~w(calls)},
    {"aggregate3Value((address,bool,uint256,bytes)[])", ~w(calls)},
    {"getEthBalance(address)", ~w(addr)},
    # Permit2
    {"allowance(address,address,address)", ~w(owner token spender)},
    {"approve(address,address,uint160,uint48)", ~w(token spender amount expiration)},
    {"permit(address,((address,uint160,uint48,uint48),address,uint256),bytes)", ~w(owner permitSingle signature)},
    {"permit(address,((address,uint160,uint48,uint48)[],address,uint256),bytes)", ~w(owner permitBatch signature)},
    {"transferFrom(address,address,uint160,address)", ~w(from to amount token)},
    {"transferFrom((address,address,uint160,address)[])", ~w(transferDetails)},
    {"lockdown((address,address)[])", ~w(approvals)},
    {"invalidateNonces(address,address,uint48)", ~w(token spender newNonce)},
    {"nonceBitmap(address,uint256)", ~w(owner wordPos)},
    {"invalidateUnorderedNonces(uint256,uint256)", ~w(wordPos mask)},
    {"permitTransferFrom(((address,uint256),uint256,uint256),(address,uint256),address,bytes)",
     ~w(permit transferDetails owner signature)},
    {"permitTransferFrom(((address,uint256)[],uint256,uint256),(address,uint256)[],address,bytes)",
     ~w(permit transferDetails owner signature)},
    {"permitWitnessTransferFrom(((address,uint256),uint256,uint256),(address,uint256),address,bytes32,string,bytes)",
     ~w(permit transferDetails owner witness witnessTypeString signature)},
    {"permitWitnessTransferFrom(((address,uint256)[],uint256,uint256),(address,uint256)[],address,bytes32,string,bytes)",
     ~w(permit transferDetails owner witness witnessTypeString signature)},
    # Uniswap V2
    {"factory()", []},
    {"WETH()", []},
    {"token0()", []},
    {"token1()", []},
    {"getPair(address,address)", ~w(tokenA tokenB)},
    {"createPair(address,address)", ~w(tokenA tokenB)},
    {"getReserves()", []},
    {"getAmountsOut(uint256,address[])", ~w(amountIn path)},
    {"getAmountsIn(uint256,address[])", ~w(amountOut path)},
    {"getAmountOut(uint256,uint256,uint256)", ~w(amountIn reserveIn reserveOut)},
    {"getAmountIn(uint256,uint256,uint256)", ~w(amountOut reserveIn reserveOut)},
    {"quote(uint256,uint256,uint256)", ~w(amountA reserveA reserveB)},
    {"swap(uint256,uint256,address,bytes)", ~w(amount0Out amount1Out to data)},
    {"mint(address)", ~w(to)},
    {"burn(address)", ~w(to)},
    {"skim(address)", ~w(to)},
    {"sync()", []},
    {"swapExactTokensForTokens(uint256,uint256,address[],address,uint256)", ~w(amountIn amountOutMin path to deadline)},
    {"swapTokensForExactTokens(uint256,uint256,address[],address,uint256)", ~w(amountOut amountInMax path to deadline)},
    {"swapExactETHForTokens(uint256,address[],address,uint256)", ~w(amountOutMin path to deadline)},
    {"swapTokensForExactETH(uint256,uint256,address[],address,uint256)", ~w(amountOut amountInMax path to deadline)},
    {"swapExactTokensForETH(uint256,uint256,address[],address,uint256)", ~w(amountIn amountOutMin path to deadline)},
    {"swapETHForExactTokens(uint256,address[],address,uint256)", ~w(amountOut path to deadline)},
    {"swapExactTokensForTokensSupportingFeeOnTransferTokens(uint256,uint256,address[],address,uint256)",
     ~w(amountIn amountOutMin path to deadline)},
    {"swapExactETHForTokensSupportingFeeOnTransferTokens(uint256,address[],address,uint256)",
     ~w(amountOutMin path to deadline)},
    {"swapExactTokensForETHSupportingFeeOnTransferTokens(uint256,uint256,address[],address,uint256)",
     ~w(amountIn amountOutMin path to deadline)},
    {"addLiquidity(address,address,uint256,uint256,uint256,uint256,address,uint256)",
     ~w(tokenA tokenB amountADesired amountBDesired amountAMin amountBMin to deadline)},
    {"addLiquidityETH(address,uint256,uint256,uint256,address,uint256)",
     ~w(token amountTokenDesired amountTokenMin amountETHMin to deadline)},
    {"removeLiquidity(address,address,uint256,uint256,uint256,address,uint256)",
     ~w(tokenA tokenB liquidity amountAMin amountBMin to deadline)},
    {"removeLiquidityETH(address,uint256,uint256,uint256,address,uint256)",
     ~w(token liquidity amountTokenMin amountETHMin to deadline)},
    {"removeLiquidityETHSupportingFeeOnTransferTokens(address,uint256,uint256,uint256,address,uint256)",
     ~w(token liquidity amountTokenMin amountETHMin to deadline)},
    {"removeLiquidityWithPermit(address,address,uint256,uint256,uint256,address,uint256,bool,uint8,bytes32,bytes32)",
     ~w(tokenA tokenB liquidity amountAMin amountBMin to deadline approveMax v r s)},
    {"removeLiquidityETHWithPermit(address,uint256,uint256,uint256,address,uint256,bool,uint8,bytes32,bytes32)",
     ~w(token liquidity amountTokenMin amountETHMin to deadline approveMax v r s)},
    {"removeLiquidityETHWithPermitSupportingFeeOnTransferTokens(address,uint256,uint256,uint256,address,uint256,bool,uint8,bytes32,bytes32)",
     ~w(token liquidity amountTokenMin amountETHMin to deadline approveMax v r s)},
    # Uniswap V3 pool, router, Router02 and position manager
    {"WETH9()", []},
    {"getPool(address,address,uint24)", ~w(tokenA tokenB fee)},
    {"createPool(address,address,uint24)", ~w(tokenA tokenB fee)},
    {"slot0()", []},
    {"liquidity()", []},
    {"fee()", []},
    {"tickSpacing()", []},
    {"ticks(int24)", ~w(tick)},
    {"observe(uint32[])", ~w(secondsAgos)},
    {"initialize(uint160)", ~w(sqrtPriceX96)},
    {"mint(address,int24,int24,uint128,bytes)", ~w(recipient tickLower tickUpper amount data)},
    {"burn(int24,int24,uint128)", ~w(tickLower tickUpper amount)},
    {"collect(address,int24,int24,uint128,uint128)",
     ~w(recipient tickLower tickUpper amount0Requested amount1Requested)},
    {"swap(address,bool,int256,uint160,bytes)", ~w(recipient zeroForOne amountSpecified sqrtPriceLimitX96 data)},
    {"flash(address,uint256,uint256,bytes)", ~w(recipient amount0 amount1 data)},
    {"increaseObservationCardinalityNext(uint16)", ~w(observationCardinalityNext)},
    {"setFeeProtocol(uint8,uint8)", ~w(feeProtocol0 feeProtocol1)},
    {"collectProtocol(address,uint128,uint128)", ~w(recipient amount0Requested amount1Requested)},
    {"uniswapV3SwapCallback(int256,int256,bytes)", ~w(amount0Delta amount1Delta data)},
    {"uniswapV3MintCallback(uint256,uint256,bytes)", ~w(amount0Owed amount1Owed data)},
    {"uniswapV3FlashCallback(uint256,uint256,bytes)", ~w(fee0 fee1 data)},
    {"exactInputSingle((address,address,uint24,address,uint256,uint256,uint256,uint160))", ~w(params)},
    {"exactInputSingle((address,address,uint24,address,uint256,uint256,uint160))", ~w(params)},
    {"exactOutputSingle((address,address,uint24,address,uint256,uint256,uint256,uint160))", ~w(params)},
    {"exactOutputSingle((address,address,uint24,address,uint256,uint256,uint160))", ~w(params)},
    {"exactInput((bytes,address,uint256,uint256,uint256))", ~w(params)},
    {"exactInput((bytes,address,uint256,uint256))", ~w(params)},
    {"exactOutput((bytes,address,uint256,uint256,uint256))", ~w(params)},
    {"exactOutput((bytes,address,uint256,uint256))", ~w(params)},
    {"swapExactTokensForTokens(uint256,uint256,address[],address)", ~w(amountIn amountOutMin path to)},
    {"swapTokensForExactTokens(uint256,uint256,address[],address)", ~w(amountOut amountInMax path to)},
    {"unwrapWETH9(uint256,address)", ~w(amountMinimum recipient)},
    {"refundETH()", []},
    {"sweepToken(address,uint256,address)", ~w(token amountMinimum recipient)},
    {"selfPermit(address,uint256,uint256,uint8,bytes32,bytes32)", ~w(token value deadline v r s)},
    {"positions(uint256)", ~w(tokenId)},
    {"mint((address,address,uint24,int24,int24,uint256,uint256,uint256,uint256,address,uint256))", ~w(params)},
    {"increaseLiquidity((uint256,uint256,uint256,uint256,uint256,uint256))", ~w(params)},
    {"decreaseLiquidity((uint256,uint128,uint256,uint256,uint256))", ~w(params)},
    {"collect((uint256,address,uint128,uint128))", ~w(params)},
    {"execute(bytes,bytes[],uint256)", ~w(commands inputs deadline)},
    {"execute(bytes,bytes[])", ~w(commands inputs)},
    # ERC-4337 EntryPoint, including the packed operation format
    {"handleOps(#{@user_op}[],address)", ~w(ops beneficiary)},
    {"handleOps(#{@packed_op}[],address)", ~w(ops beneficiary)},
    {"handleAggregatedOps((#{@user_op}[],address,bytes)[],address)", ~w(opsPerAggregator beneficiary)},
    {"handleAggregatedOps((#{@packed_op}[],address,bytes)[],address)", ~w(opsPerAggregator beneficiary)},
    {"getUserOpHash(#{@user_op})", ~w(userOp)},
    {"getUserOpHash(#{@packed_op})", ~w(userOp)},
    {"getSenderAddress(bytes)", ~w(initCode)},
    {"getNonce(address,uint192)", ~w(sender key)},
    {"incrementNonce(uint192)", ~w(key)},
    {"depositTo(address)", ~w(account)},
    {"getDepositInfo(address)", ~w(account)},
    {"withdrawTo(address,uint256)", ~w(withdrawAddress withdrawAmount)},
    {"addStake(uint32)", ~w(unstakeDelaySec)},
    {"unlockStake()", []},
    {"withdrawStake(address)", ~w(withdrawAddress)}
  ]

  # The last list contains the zero-based positions of indexed arguments.
  @events [
    {"Transfer(address,address,uint256)", ~w(from to value), [0, 1]},
    {"Transfer(address,address,uint256)", ~w(from to tokenId), [0, 1, 2]},
    {"Approval(address,address,uint256)", ~w(owner spender value), [0, 1]},
    {"Approval(address,address,uint256)", ~w(owner approved tokenId), [0, 1, 2]},
    {"ApprovalForAll(address,address,bool)", ~w(owner operator approved), [0, 1]},
    {"TransferSingle(address,address,address,uint256,uint256)", ~w(operator from to id value), [0, 1, 2]},
    {"TransferBatch(address,address,address,uint256[],uint256[])", ~w(operator from to ids values), [0, 1, 2]},
    {"URI(string,uint256)", ~w(value id), [1]},
    {"Deposit(address,uint256)", ~w(dst wad), [0]},
    {"Withdrawal(address,uint256)", ~w(src wad), [0]},
    {"Deposit(address,address,uint256,uint256)", ~w(sender owner assets shares), [0, 1]},
    {"Withdraw(address,address,address,uint256,uint256)", ~w(sender receiver owner assets shares), [0, 1, 2]},
    {"OwnershipTransferred(address,address)", ~w(previousOwner newOwner), [0, 1]},
    {"OwnershipTransferStarted(address,address)", ~w(previousOwner newOwner), [0, 1]},
    {"RoleAdminChanged(bytes32,bytes32,bytes32)", ~w(role previousAdminRole newAdminRole), [0, 1, 2]},
    {"RoleGranted(bytes32,address,address)", ~w(role account sender), [0, 1, 2]},
    {"RoleRevoked(bytes32,address,address)", ~w(role account sender), [0, 1, 2]},
    {"Upgraded(address)", ~w(implementation), [0]},
    {"AdminChanged(address,address)", ~w(previousAdmin newAdmin), []},
    {"BeaconUpgraded(address)", ~w(beacon), [0]},
    {"Approval(address,address,address,uint160,uint48)", ~w(owner token spender amount expiration), [0, 1, 2]},
    {"Permit(address,address,address,uint160,uint48,uint48)", ~w(owner token spender amount expiration nonce),
     [0, 1, 2]},
    {"Lockdown(address,address,address)", ~w(owner token spender), [0]},
    {"NonceInvalidation(address,address,address,uint48,uint48)", ~w(owner token spender newNonce oldNonce), [0, 1, 2]},
    {"UnorderedNonceInvalidation(address,uint256,uint256)", ~w(owner word mask), [0]},
    # Uniswap V2 and V3
    {"PairCreated(address,address,address,uint256)", ~w(token0 token1 pair pairCount), [0, 1]},
    {"Sync(uint112,uint112)", ~w(reserve0 reserve1), []},
    {"Mint(address,uint256,uint256)", ~w(sender amount0 amount1), [0]},
    {"Burn(address,uint256,uint256,address)", ~w(sender amount0 amount1 to), [0, 3]},
    {"Swap(address,uint256,uint256,uint256,uint256,address)", ~w(sender amount0In amount1In amount0Out amount1Out to),
     [0, 5]},
    {"PoolCreated(address,address,uint24,int24,address)", ~w(token0 token1 fee tickSpacing pool), [0, 1, 2]},
    {"Initialize(uint160,int24)", ~w(sqrtPriceX96 tick), []},
    {"Mint(address,address,int24,int24,uint128,uint256,uint256)",
     ~w(sender owner tickLower tickUpper amount amount0 amount1), [1, 2, 3]},
    {"Burn(address,int24,int24,uint128,uint256,uint256)", ~w(owner tickLower tickUpper amount amount0 amount1),
     [0, 1, 2]},
    {"Collect(address,address,int24,int24,uint128,uint128)", ~w(owner recipient tickLower tickUpper amount0 amount1),
     [0, 2, 3]},
    {"Swap(address,address,int256,int256,uint160,uint128,int24)",
     ~w(sender recipient amount0 amount1 sqrtPriceX96 liquidity tick), [0, 1]},
    {"Flash(address,address,uint256,uint256,uint256,uint256)", ~w(sender recipient amount0 amount1 paid0 paid1),
     [0, 1]},
    {"IncreaseObservationCardinalityNext(uint16,uint16)",
     ~w(observationCardinalityNextOld observationCardinalityNextNew), []},
    {"SetFeeProtocol(uint8,uint8,uint8,uint8)", ~w(feeProtocol0Old feeProtocol1Old feeProtocol0New feeProtocol1New),
     []},
    {"CollectProtocol(address,address,uint128,uint128)", ~w(sender recipient amount0 amount1), [0, 1]},
    {"IncreaseLiquidity(uint256,uint128,uint256,uint256)", ~w(tokenId liquidity amount0 amount1), [0]},
    {"DecreaseLiquidity(uint256,uint128,uint256,uint256)", ~w(tokenId liquidity amount0 amount1), [0]},
    {"Collect(uint256,address,uint256,uint256)", ~w(tokenId recipient amount0 amount1), [0]},
    # ERC-4337
    {"UserOperationEvent(bytes32,address,address,uint256,bool,uint256,uint256)",
     ~w(userOpHash sender paymaster nonce success actualGasCost actualGasUsed), [0, 1, 2]},
    {"AccountDeployed(bytes32,address,address,address)", ~w(userOpHash sender factory paymaster), [0, 1]},
    {"UserOperationRevertReason(bytes32,address,uint256,bytes)", ~w(userOpHash sender nonce revertReason), [0, 1]},
    {"PostOpRevertReason(bytes32,address,uint256,bytes)", ~w(userOpHash sender nonce revertReason), [0, 1]},
    {"UserOperationPrefundTooLow(bytes32,address,uint256)", ~w(userOpHash sender nonce), [0, 1]},
    {"BeforeExecution()", [], []},
    {"SignatureAggregatorChanged(address)", ~w(aggregator), [0]},
    {"Deposited(address,uint256)", ~w(account totalDeposit), [0]},
    {"Withdrawn(address,address,uint256)", ~w(account withdrawAddress amount), [0]},
    {"StakeLocked(address,uint256,uint256)", ~w(account totalStaked unstakeDelaySec), [0]},
    {"StakeUnlocked(address,uint256)", ~w(account withdrawTime), [0]},
    {"StakeWithdrawn(address,address,uint256)", ~w(account withdrawAddress amount), [0]}
  ]

  @functions Map.new(@calls, fn {signature, names} ->
               selector = FunctionSelector.decode(signature)
               ^signature = FunctionSelector.encode(selector)
               true = length(names) == length(selector.types)
               id = binary_part(ExKeccak.hash_256(signature), 0, 4)
               {id, %{selector | method_id: id, type: :function, input_names: names}}
             end)

  @logs Map.new(@events, fn {signature, names, indexed} ->
          selector = FunctionSelector.decode(signature)
          ^signature = FunctionSelector.encode(selector)
          true = length(names) == length(selector.types)
          id = ExKeccak.hash_256(signature)
          flags = Enum.with_index(names, fn _, i -> i in indexed end)

          {{id, length(indexed)}, %{selector | method_id: id, type: :event, input_names: names, inputs_indexed: flags}}
        end)

  true = map_size(@functions) == length(@calls)
  true = map_size(@logs) == length(@events)

  def function(id), do: Map.get(@functions, id)
  def event(topic, indexed_count), do: Map.get(@logs, {topic, indexed_count})

  @nft_names %{
    "approve" => ~w(to tokenId),
    "transferFrom" => ~w(from to tokenId),
    "balanceOf" => ~w(owner)
  }

  def needs_token_type?(id) do
    case function(id) do
      %{function: name, types: types} ->
        Map.has_key?(@nft_names, name) and length(@nft_names[name]) == length(types)

      _ ->
        false
    end
  end

  def for_token(selector, "ERC-721"),
    do: %{selector | input_names: Map.fetch!(@nft_names, selector.function)}

  def for_token(selector, _), do: selector

  def bait_name?(name) when is_binary(name),
    do: String.match?(name, ~r/(^|_)(tg|invmru|haha|direful|passphrase|branch_)/i)

  def bait_name?(_), do: false
end
