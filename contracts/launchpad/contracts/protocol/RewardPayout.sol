// SPDX-License-Identifier: LicenseRef-Paxlabs-HyperPax-OS-Protocol
pragma solidity ^0.8.27;

import { Pausable } from "../base/Pausable.sol";
import { ReentrancyGuard } from "../base/ReentrancyGuard.sol";
import { TransferHelper } from "../libraries/TransferHelper.sol";
import { IERC20Minimal } from "../meta-ag/interfaces/IERC20Minimal.sol";

/// @title RewardPayout
/// @author Sidiora Labs
/// @notice Operator-paid USDL. The immutable owner is also the funding and recovery treasury.
/// @dev Aggregate all funded awards for a wallet, programme and UTC earning day before sending.
///      The first amount paid for an item is final. One invalid fresh item reverts the entire batch.
///      The daily cap resets at UTC midnight, so twice the cap can leave across one midnight.
///      Events record what was true at emission.
contract RewardPayout is Pausable, ReentrancyGuard {
    enum Programme {
        Cashback,
        Referral
    }

    struct Item {
        Programme programme;
        uint32 period;
        address wallet;
        uint256 amount;
    }

    /// @notice Six-decimal settlement asset.
    IERC20Minimal public immutable TOKEN;
    /// @notice Treasury and sole administrator.
    address public immutable OWNER;
    /// @notice Only signer permitted to submit items.
    address public payoutKey;
    /// @notice Maximum per new item.
    uint256 public itemCap;
    /// @notice Maximum per programme and earning day.
    uint256 public periodCap;
    /// @notice Maximum across a UTC execution day.
    uint256 public dailyCap;
    /// @notice Permanent replay protection per item.
    mapping(bytes32 id => bool) public paid;
    /// @notice Spend grouped by earning day.
    mapping(Programme programme => mapping(uint32 period => uint256)) public periodSpent;
    /// @notice Spend grouped by UTC execution day.
    mapping(uint256 day => uint256) public dailySpent;

    /// @notice A new item settled.
    /// @param id Canonical item hash.
    /// @param programme Cashback (0) or referral (1).
    /// @param period UTC earning day since Unix epoch.
    /// @param wallet Beneficiary.
    /// @param amount Raw USDL units.
    event Paid(bytes32 indexed id, Programme indexed programme, uint32 period, address indexed wallet, uint256 amount);
    /// @notice A duplicate was ignored, including within the same batch.
    /// @param id Canonical item hash.
    /// @param programme Cashback (0) or referral (1).
    /// @param period UTC earning day since Unix epoch.
    /// @param wallet Beneficiary.
    /// @param requested Ignored amount in this request.
    event Skipped(
        bytes32 indexed id,
        Programme indexed programme,
        uint32 period,
        address indexed wallet,
        uint256 requested
    );
    /// @notice Treasury deposit received.
    /// @param treasury Owner address.
    /// @param amount Raw USDL units.
    event Funded(address indexed treasury, uint256 indexed amount);
    /// @notice Funds returned to treasury.
    /// @param treasury Owner address.
    /// @param amount Raw USDL units.
    event Withdrawn(address indexed treasury, uint256 indexed amount);
    /// @notice All three effective limits.
    /// @param itemCap Maximum per new item.
    /// @param periodCap Maximum per programme and earning day.
    /// @param dailyCap Maximum across a UTC execution day.
    event CapsChanged(uint256 indexed itemCap, uint256 indexed periodCap, uint256 indexed dailyCap);
    /// @notice Signer rotation takes effect immediately.
    /// @param previous Old signer, initially zero.
    /// @param current New signer.
    event PayoutKeyChanged(address indexed previous, address indexed current);

    error Unauthorized();
    error InvalidAddress();
    error InvalidToken();
    error ZeroAmount();
    error InvalidPeriod();
    error EmptyBatch();
    error ItemCapExceeded();
    error PeriodCapExceeded();
    error DailyCapExceeded();
    error InsufficientBalance();
    error UnexpectedBalance();

    modifier onlyOwner() {
        if (msg.sender != OWNER) revert Unauthorized();
        _;
    }

    constructor(IERC20Minimal usdl, address treasury, address key, uint256 perItem, uint256 perPeriod, uint256 perDay) {
        if (address(usdl).code.length == 0 || usdl.decimals() != 6) revert InvalidToken();
        if (treasury == address(0) || treasury == address(this) || treasury == address(usdl)) revert InvalidAddress();
        TOKEN = usdl;
        OWNER = treasury;
        _setPayoutKey(key);
        _setCaps(perItem, perPeriod, perDay);
    }

    /// @notice Replace the service signer without resetting spend.
    /// @param key Service signer distinct from treasury.
    function setPayoutKey(address key) external onlyOwner nonReentrant {
        _setPayoutKey(key);
    }

    /// @notice All limits are raw USDL. A zero limit disables new payments without clearing spend.
    /// @param perItem Maximum per new item.
    /// @param perPeriod Maximum per programme and earning day.
    /// @param perDay Maximum across a UTC execution day.
    function setCaps(uint256 perItem, uint256 perPeriod, uint256 perDay) external onlyOwner nonReentrant {
        _setCaps(perItem, perPeriod, perDay);
    }

    /// @notice Halt batch execution.
    function pause() external onlyOwner nonReentrant {
        _pause();
    }

    /// @notice Resume batch execution.
    function unpause() external onlyOwner nonReentrant {
        _unpause();
    }

    /// @notice Pull approved USDL from treasury.
    /// @param amount Raw USDL units.
    function fund(uint256 amount) external onlyOwner nonReentrant {
        if (amount == 0) revert ZeroAmount();
        uint256 beforeBalance = balance();
        uint256 ownerBefore = TOKEN.balanceOf(OWNER);
        TransferHelper.safeTransferFrom(address(TOKEN), OWNER, address(this), amount);
        if (balance() != beforeBalance + amount) revert UnexpectedBalance();
        if (TOKEN.balanceOf(OWNER) != ownerBefore - amount) revert UnexpectedBalance();
        emit Funded(OWNER, amount);
    }

    /// @notice Return USDL to treasury even during a pause.
    /// @param amount Raw USDL units.
    function withdraw(uint256 amount) external onlyOwner nonReentrant {
        if (amount == 0) revert ZeroAmount();
        uint256 available = balance();
        if (amount > available) revert InsufficientBalance();
        _send(OWNER, amount);
        if (balance() != available - amount) revert UnexpectedBalance();
        emit Withdrawn(OWNER, amount);
    }

    /// @notice Reserve only first occurrences, then check liquidity before any transfer.
    /// @param items Ordered instructions. First occurrence wins.
    function pay(Item[] calldata items) external whenNotPaused nonReentrant {
        if (msg.sender != payoutKey) revert Unauthorized();
        if (items.length == 0) revert EmptyBatch();
        uint256 day = block.timestamp / 1 days;
        uint256 total;
        bool[] memory fresh = new bool[](items.length);
        for (uint256 i; i < items.length; ++i) {
            Item calldata item = items[i];
            bytes32 id = itemId(item.programme, item.period, item.wallet);
            if (paid[id]) continue;
            if (item.wallet == address(0) || item.wallet == address(this) || item.wallet == address(TOKEN)) {
                revert InvalidAddress();
            }
            if (item.period == 0 || item.period > day) revert InvalidPeriod();
            if (item.amount == 0) revert ZeroAmount();
            if (item.amount > itemCap) revert ItemCapExceeded();
            uint256 spent = periodSpent[item.programme][item.period] + item.amount;
            if (spent > periodCap) revert PeriodCapExceeded();
            periodSpent[item.programme][item.period] = spent;
            paid[id] = true;
            fresh[i] = true;
            total += item.amount;
        }
        if (total != 0) {
            uint256 spent = dailySpent[day] + total;
            if (spent > dailyCap) revert DailyCapExceeded();
            dailySpent[day] = spent;
        }
        uint256 available = balance();
        if (total > available) revert InsufficientBalance();
        for (uint256 i; i < items.length; ++i) {
            Item calldata item = items[i];
            bytes32 id = itemId(item.programme, item.period, item.wallet);
            if (fresh[i]) {
                _send(item.wallet, item.amount);
                emit Paid(id, item.programme, item.period, item.wallet, item.amount);
            } else {
                emit Skipped(id, item.programme, item.period, item.wallet, item.amount);
            }
        }
        if (balance() != available - total) revert UnexpectedBalance();
    }

    /// @notice Independent limits before liquidity and pause checks.
    /// @param programme Cashback (0) or referral (1).
    /// @param period UTC earning day since Unix epoch.
    /// @return perItem Maximum for a new item.
    /// @return perPeriod Unspent programme budget.
    /// @return today Unspent global daily budget.
    function remaining(
        Programme programme,
        uint32 period
    ) external view returns (uint256 perItem, uint256 perPeriod, uint256 today) {
        uint256 used = periodSpent[programme][period];
        uint256 spent = dailySpent[block.timestamp / 1 days];
        return (itemCap, used < periodCap ? periodCap - used : 0, spent < dailyCap ? dailyCap - spent : 0);
    }

    /// @notice Actual USDL held, including direct transfers.
    function balance() public view returns (uint256) {
        return TOKEN.balanceOf(address(this));
    }

    /// @dev Amount is deliberately excluded so a corrected or reordered replay cannot pay twice.
    /// @notice Canonical replay key for this contract.
    /// @param programme Cashback (0) or referral (1).
    /// @param period UTC earning day since Unix epoch.
    /// @param wallet Beneficiary.
    function itemId(Programme programme, uint32 period, address wallet) public pure returns (bytes32) {
        return keccak256(abi.encode(programme, period, wallet));
    }

    function _send(address wallet, uint256 amount) private {
        uint256 beforeBalance = TOKEN.balanceOf(wallet);
        TransferHelper.safeTransfer(address(TOKEN), wallet, amount);
        if (TOKEN.balanceOf(wallet) != beforeBalance + amount) revert UnexpectedBalance();
    }

    function _setPayoutKey(address key) private {
        if (key == address(0) || key == OWNER || key == address(this) || key == address(TOKEN)) revert InvalidAddress();
        emit PayoutKeyChanged(payoutKey, key);
        payoutKey = key;
    }

    function _setCaps(uint256 perItem, uint256 perPeriod, uint256 perDay) private {
        itemCap = perItem;
        periodCap = perPeriod;
        dailyCap = perDay;
        emit CapsChanged(perItem, perPeriod, perDay);
    }
}
