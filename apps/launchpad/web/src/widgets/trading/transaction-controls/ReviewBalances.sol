// SPDX-License-Identifier: Apache-2.0
pragma solidity 0.8.27;

interface BalanceAsset {
    function balanceOf(address account) external view returns (uint256);
}

// Constructor-only eth_call. Return the head and both balance hints together.
contract ReviewBalances {
    constructor(BalanceAsset usdl, BalanceAsset token, address account) {
        bytes memory result = abi.encode(block.number, usdl.balanceOf(account), token.balanceOf(account));
        assembly { return(add(result, 32), mload(result)) }
    }
}
