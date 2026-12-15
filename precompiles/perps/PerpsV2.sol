// SPDX-License-Identifier: MIT
pragma solidity ^0.8.0;

import {IPerps} from "./Perps.sol";

interface IPerpsV2 is IPerps {
    error PerpsLeaseInactive();
    error PerpsCapacity();

    event QuoteLeaseSet(address indexed user, uint64 indexed epoch, uint64 endHeight, uint64 endUnix);
    event QuoteTagged(uint256 indexed orderId, address indexed user, uint64 indexed epoch);
    event QuoteLeaseEnded(address indexed user, uint64 indexed epoch, uint8 reason, uint16 removed);
    event QuoteExpiryPass(uint64 indexed height, uint32 followingLogs);

    function setQuoteLease(uint64 expectedEpoch, uint64 expectedEnd, uint64 anchorHeight,
        uint64 endHeight, uint64 endUnix) external returns (uint64 epoch);
    function revokeQuoteLease(uint64 epoch) external;
    function getQuoteLease(address user) external view returns
        (uint64 epoch, uint64 endHeight, uint64 endUnix, uint16 count, bool active);
    function getQuoteEpoch(uint256 orderId) external view returns (uint64 epoch);
    function placeLeasedOrder(OrderParams calldata p, uint64 epoch) external returns (uint256 orderId);
}
