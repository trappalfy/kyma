// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @notice 6-decimal test token standing in for the gateway-minted Elysium USDC.
contract MockUSDC is ERC20 {
    constructor() ERC20("Test USDC", "tUSDC") {}

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    /// @notice Plays the canonical gateway's finalizeInboundTransfer (bridgeMint).
    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }
}
