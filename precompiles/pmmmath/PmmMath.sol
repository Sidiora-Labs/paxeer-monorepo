// SPDX-License-Identifier: BUSL-1.1
pragma solidity ^0.8.27;

address constant PMMMATH_PRECOMPILE_ADDRESS = 0x000000000000000000000000000000000000101f;

interface IPmmMath {
    function integrate(uint256 v0, uint256 v1, uint256 v2, uint256 piWad, uint256 kWad) external pure returns (uint256 amountDown, uint256 amountUp);
    function solveTrade(uint256 v0, uint256 v1, uint256 delta, uint256 piWad, uint256 kWad) external pure returns (uint256 v2);
    function solveTarget(uint256 v, uint256 surplus, uint256 piWad, uint256 kWad) external pure returns (uint256 v0);
    function quoteSwap(bytes calldata input) external pure returns (bytes memory result);
}
