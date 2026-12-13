// SPDX-License-Identifier: Apache-2.0
pragma solidity 0.8.27;

interface BalanceAsset {
    function balanceOf(address account) external view returns (uint256);
}

// The eth_call overrides each proxy's code with a single slot reader.
// STATICCALL runs that code against the proxy's own, unmodified storage.
contract ReviewBalances {
    constructor(BalanceAsset usdl, BalanceAsset token, address account, address[] memory proxies) {
        bytes32[] memory slots = new bytes32[](proxies.length);
        for (uint256 i; i < proxies.length; ++i) {
            (bool ok, bytes memory word) = proxies[i].staticcall("");
            require(ok && word.length == 32);
            slots[i] = abi.decode(word, (bytes32));
        }
        bytes memory result = abi.encode(block.number, usdl.balanceOf(account), token.balanceOf(account), slots);
        assembly { return(add(result, 32), mload(result)) }
    }
}
