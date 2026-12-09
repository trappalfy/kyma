// Kyma does not offer the Base Account wallet. @wagmi/connectors imports '@base-org/account' lazily; this stub keeps
// its dependency tree (@coinbase/cdp-sdk and optional x402 packages) out of the bundle.
export function createBaseAccountSDK() {
  throw new Error("Base Account is not supported on Kyma.");
}
