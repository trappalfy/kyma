// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @notice 6-decimal test token that records every (from -> to) flow, for route invariants.
contract MockUSDC is ERC20 {
    mapping(address => mapping(address => uint256)) public flow;
    mapping(address => mapping(address => bool)) internal _seen;
    address[] internal _froms;
    address[] internal _tos;

    constructor(string memory name_, string memory symbol_) ERC20(name_, symbol_) {}

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function pairCount() external view returns (uint256) {
        return _froms.length;
    }

    function pairAt(uint256 i) external view returns (address from, address to, uint256 amount) {
        return (_froms[i], _tos[i], flow[_froms[i]][_tos[i]]);
    }

    function _update(address from, address to, uint256 value) internal override {
        super._update(from, to, value);
        if (from != address(0) && to != address(0) && value > 0) {
            flow[from][to] += value;
            if (!_seen[from][to]) {
                _seen[from][to] = true;
                _froms.push(from);
                _tos.push(to);
            }
        }
    }
}
