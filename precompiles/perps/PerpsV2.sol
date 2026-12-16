// SPDX-License-Identifier: MIT
pragma solidity ^0.8.0;

import "./Perps.sol";

interface IPerpsV2 is IPerps {
    error PerpsBatchLimit();

    event OrdersPulled(address indexed user, uint256 indexed cutoff, bytes32 filterHash,
        uint256 lastScanned, uint16 removed, bool more);

    /// Empty markets means all. Sides 1/2/3 select buys/sells/both.
    /// Scope 0 includes protection, 1 excludes reduce-only, 2 selects leased orders only. Zero throughId snapshots now.
    function cancelAllOrders(uint256[] calldata marketIds, uint8 sides, uint8 scope,
        uint256 throughId, uint16 maxScan) external returns (uint256 cutoff, uint16 removed);

    /// Use a fixed positive throughId and an exclusive cursor starting at zero.
    function cancelOrdersPage(uint256[] calldata marketIds, uint8 sides, uint8 scope,
        uint256 throughId, uint256 afterId, uint16 maxScan)
        external returns (uint256 nextAfter, uint16 removed, bool more);

    function getOrderWatermark() external view returns (uint256 lastAllocated);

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
