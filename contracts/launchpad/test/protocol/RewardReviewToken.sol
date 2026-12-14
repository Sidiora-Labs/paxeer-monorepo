// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

// Test-only role holder. A callback through this contract reaches the vault
// with the same msg.sender as the original authorised call.
contract ReviewRole {
    function invoke(address vault, bytes calldata data) external {
        (bool ok, bytes memory result) = vault.call(data);
        if (!ok) {
            assembly {
                revert(add(result, 32), mload(result))
            }
        }
    }
}

contract RewardReviewToken {
    uint8 public constant decimals = 6;
    mapping(address => uint256) public balanceOf;
    address private callback;
    bytes private payload;
    bool private inside;
    bytes4 public failure;
    address private earlier;
    address private later;

    function mint(address who, uint256 amount) external {
        balanceOf[who] += amount;
    }

    function hook(address target, bytes calldata data) external {
        callback = target;
        payload = data;
        failure = 0;
    }

    function clawBackOnSecondCredit(address first, address second) external {
        earlier = first;
        later = second;
    }

    function transfer(address to, uint256 amount) external returns (bool) {
        return move(msg.sender, to, amount);
    }

    function transferFrom(address from, address to, uint256 amount) external returns (bool) {
        return move(from, to, amount);
    }

    function move(address from, address to, uint256 amount) private returns (bool) {
        balanceOf[from] -= amount;
        balanceOf[to] += amount;
        if (to == later) {
            balanceOf[earlier] -= 1;
            balanceOf[address(this)] += 1;
        }
        if (!inside && callback != address(0)) {
            inside = true;
            (bool ok, bytes memory result) = callback.call(payload);
            if (!ok) failure = bytes4(result);
            inside = false;
        }
        return true;
    }
}
