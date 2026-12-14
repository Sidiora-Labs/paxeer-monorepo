// SPDX-License-Identifier: Apache-2.0
pragma solidity 0.8.27;

interface Pool {
    function tokenAddress() external view returns (Asset);
    function opticalAddress() external view returns (address);
}

interface Registry {
    function isRegisteredPool(Pool) external view returns (bool);
    function getPoolByToken(Asset) external view returns (Pool);
}

interface Asset {
    function decimals() external view returns (uint8);
    function allowance(address, address) external view returns (uint256);
    function balanceOf(address) external view returns (uint256);
}

interface Quoter {
    function quoteExactInput(Pool, uint256, bool) external view returns (uint256, uint256, uint256);
}

// Init code for pool and receipt reads. For orders use this code as a temporary
// sender override in eth_call, so the router sees the actual sender and origin.
// Return the observations directly instead of deploying runtime code.
contract TradeInspection {
    struct Result {
        uint256 chainId;
        uint256 height;
        bytes32[] hashes;
        bool registered;
        address owner;
        Asset token;
        uint256 tokenSize;
        uint8 decimals;
        uint8 usdlDecimals;
        address optical;
        bytes32 opticalHash;
        bytes[6] limits;
        uint256 allowance;
        uint256 balance;
        uint256 output;
        uint256 actionGas;
        uint256 nextGas;
    }

    constructor(
        Registry registry, Pool pool, Asset usdl, address[] memory pins,
        Quoter quoter, address spender, uint256 amount, bool buy, address target, bytes memory action,
        address nextTarget, bytes memory nextAction, uint256 reviewBps
    ) {
        Result memory r;
        r.chainId = block.chainid;
        r.height = block.number;
        r.hashes = new bytes32[](pins.length);
        for (uint256 i; i < pins.length; ++i) r.hashes[i] = pins[i].codehash;
        r.registered = registry.isRegisteredPool(pool);
        r.token = pool.tokenAddress();
        r.owner = address(registry.getPoolByToken(r.token));
        r.tokenSize = address(r.token).code.length;
        r.decimals = r.token.decimals();
        r.usdlDecimals = usdl.decimals();
        r.optical = pool.opticalAddress();
        if (r.optical != address(0)) {
            r.opticalHash = keccak256(r.optical.code);
            bytes4[6] memory selectors = [
                bytes4(keccak256("cooldownSeconds()")), bytes4(keccak256("maxWalletBps()")),
                bytes4(keccak256("maxBuyBps()")), bytes4(keccak256("protectionBlocks()")),
                bytes4(keccak256("buyTaxBps()")), bytes4(keccak256("sellTaxBps()"))
            ];
            for (uint256 i; i < selectors.length; ++i) {
                (bool ok, bytes memory data) = r.optical.staticcall{gas: 100000}(abi.encodeWithSelector(selectors[i]));
                if (ok && data.length == 32) r.limits[i] = data;
            }
        }
        uint256 fee;
        uint256 impact;
        if (amount != 0) {
            Asset input = buy ? usdl : r.token;
            if (spender != address(0)) r.allowance = input.allowance(msg.sender, spender);
            r.balance = input.balanceOf(msg.sender);
            (r.output, fee, impact) = quoter.quoteExactInput(pool, amount, buy);
        }
        // Price and execute the reviewed calldata in the same sender snapshot.
        if (reviewBps != 0) {
            require(reviewBps <= 5000);
            uint256 minimum = r.output * (10000 - reviewBps) / 10000;
            uint256 deadline = abi.decode(action, (uint256));
            action = abi.encodeWithSignature(
                buy ? "buy(address,uint256,uint256,uint256)" : "sell(address,uint256,uint256,uint256)",
                pool, amount, minimum, deadline
            );
            if (r.balance < amount || (spender != address(0) && r.allowance < amount)) target = address(0);
        }
        if (target != address(0)) {
            require(address(this) == msg.sender && msg.sender == tx.origin);
            r.actionGas = simulate(target, action);
            if (nextTarget != address(0)) r.nextGas = simulate(nextTarget, nextAction);
        }
        bytes memory result = abi.encode(r, fee, impact);
        assembly { return(add(result, 32), mload(result)) }
    }

    function simulate(address target, bytes memory action) private returns (uint256) {
        uint256 start = gasleft();
        (bool success, bytes memory reason) = target.call(action);
        if (!success) assembly { revert(add(reason, 32), mload(reason)) }
        return start - gasleft();
    }
}
