/**
 * Retryable tickets HyperEVM -> Elysium (Arbitrum Orbit). Every message Kyma sends to Elysium (mint, updates, settle)
 * is a retryable ticket. If its auto-redeem fails, someone must call ArbRetryableTx.redeem(ticketId) on Elysium before
 * the ticket expires (7 days on Elysium, checked in phase 0), or the message is lost.
 *
 * Ticket id = keccak256(0x69 || rlp(fields)), same as arbitrum-sdk `calculateSubmitRetryableId`.
 * Inputs come from two events of one parent-chain tx:
 *  - Inbox  `InboxMessageDelivered(uint256 indexed messageNum, bytes data)` (the retryable params, packed)
 *  - Bridge `MessageDelivered(uint256 indexed messageIndex, bytes32 indexed beforeInboxAcc, address inbox, uint8 kind,
 *            address sender, bytes32 messageDataHash, uint256 baseFeeL1, uint64 timestamp)` (sender, base fee)
 */
import { concat, getAddress, keccak256, numberToHex, pad, toRlp, type Address, type Hex } from "viem";

export interface RetryableParams {
  to: Address;
  l2CallValue: bigint;
  deposit: bigint;
  maxSubmissionCost: bigint;
  excessFeeRefundAddress: Address;
  callValueRefundAddress: Address;
  gasLimit: bigint;
  maxFeePerGas: bigint;
  data: Hex;
}

const word = (hex: string, i: number) => BigInt("0x" + hex.slice(i * 64, i * 64 + 64));
const addr = (v: bigint) => getAddress(pad(numberToHex(v), { size: 20 }));

/** Decode the packed inbox message of a submitRetryable (kind 9). */
export function parseRetryableData(data: Hex): RetryableParams {
  const hex = data.slice(2);
  const len = Number(word(hex, 8));
  return {
    to: addr(word(hex, 0)),
    l2CallValue: word(hex, 1),
    deposit: word(hex, 2),
    maxSubmissionCost: word(hex, 3),
    excessFeeRefundAddress: addr(word(hex, 4)),
    callValueRefundAddress: addr(word(hex, 5)),
    gasLimit: word(hex, 6),
    maxFeePerGas: word(hex, 7),
    data: ("0x" + hex.slice(9 * 64, 9 * 64 + len * 2)) as Hex,
  };
}

const num = (v: bigint): Hex => (v === 0n ? "0x" : numberToHex(v));

export function retryableTicketId(args: {
  childChainId: number;
  messageNumber: bigint;
  sender: Address; // bridge MessageDelivered.sender (already aliased for contracts)
  baseFeeL1: bigint;
  p: RetryableParams;
}): Hex {
  const { p } = args;
  const fields: Hex[] = [
    num(BigInt(args.childChainId)),
    pad(numberToHex(args.messageNumber), { size: 32 }),
    args.sender,
    num(args.baseFeeL1),
    num(p.deposit),
    num(p.maxFeePerGas),
    num(p.gasLimit),
    p.to === "0x0000000000000000000000000000000000000000" ? "0x" : p.to,
    num(p.l2CallValue),
    p.callValueRefundAddress,
    num(p.maxSubmissionCost),
    p.excessFeeRefundAddress,
    p.data,
  ];
  return keccak256(concat(["0x69", toRlp(fields)]));
}
