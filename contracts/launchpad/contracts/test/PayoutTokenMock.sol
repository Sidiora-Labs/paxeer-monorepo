// SPDX-License-Identifier: LicenseRef-Paxlabs-HyperPax-OS-Protocol
pragma solidity ^0.8.27;

/// @title PayoutTokenMock
/// @author Sidiora Labs
/// @notice A six-decimal token that can fail on a specific recipient, including after earlier transfers.
contract PayoutTokenMock {
    enum Fault {
        None,
        ReturnFalse,
        RevertTransfer,
        ShortCredit,
        ExtraDebit
    }
    /// @notice Settlement precision.
    uint8 public constant DECIMALS = 6;
    /// @notice Balances in raw units.
    mapping(address => uint256) public balanceOf;
    address private _target;
    Fault private _fault;

    error Rejected();

    constructor() {
        balanceOf[msg.sender] = 1000000;
    }

    /// @notice Select a recipient and transfer failure.
    /// @param target Affected recipient.
    /// @param fault Failure mode.
    function setFault(address target, Fault fault) external {
        _target = target;
        _fault = fault;
    }

    /// @notice Exercise outgoing transfer checks.
    /// @param to Recipient.
    /// @param amount Raw USDL units.
    function transfer(address to, uint256 amount) external returns (bool) {
        return _move(msg.sender, to, amount);
    }

    /// @notice Simulate funding without an allowance.
    /// @param from Sender.
    /// @param to Recipient.
    /// @param amount Raw USDL units.
    function transferFrom(address from, address to, uint256 amount) external returns (bool) {
        return _move(from, to, amount);
    }

    /// @notice Match USDL precision.
    function decimals() external pure returns (uint8) {
        return DECIMALS;
    }

    function _move(address from, address to, uint256 amount) private returns (bool) {
        Fault fault = to == _target ? _fault : Fault.None;
        if (fault == Fault.ReturnFalse) return false;
        if (fault == Fault.RevertTransfer) revert Rejected();
        balanceOf[from] -= fault == Fault.ExtraDebit ? amount + 1 : amount;
        balanceOf[to] += fault == Fault.ShortCredit ? amount - 1 : amount;
        return true;
    }
}
