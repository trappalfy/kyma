"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import { erc20Abi } from "viem";
import { useAccount, useReadContract, useSwitchChain } from "wagmi";
import { useWallet } from "@/lib/wallet";
import { Tween } from "@/components/motion/Live";
import { DEFAULT_PARAMS } from "@kyma/core";
import { SYSTEM } from "@kyma/sdk";
import { ArrowIcon } from "@kyma/ui";
import { APP, ERRORS } from "@/lib/copy";
import { CONTRACTS_LIVE } from "@/lib/env";
import { ELYSIUM, HYPEREVM } from "@/lib/wagmi";
import { BANK_BPS, pxFmt, usd, type LegChoice, type TicketCalc } from "@/lib/builder";
import { useRelayFee } from "@/lib/relay-fee";
import { Term } from "@/components/app/Term";
import { RelayDownError, openOnHyperEvm, openViaRelay, type OpenStage } from "@/lib/open-streak";

export interface TicketProps {
  calc: TicketCalc;
  legs: LegChoice[];
  stake: string;
  setStake: (v: string) => void;
  bankIndex: number;
  setBankIndex: (i: number) => void;
  payIndex: number;
  setPayIndex: (i: number) => void;
  onBalance?: (b: bigint | null) => void;
}

type Phase = { kind: "idle" } | { kind: "running"; stage: OpenStage } | { kind: "done"; id?: string } | { kind: "error"; message: string; relayDown?: boolean };

const SIM_STEP_MS = 1400;
const minStake = Number(DEFAULT_PARAMS.minStake6) / 1e6;
/** No stake cap (owner decision 2026-12-10); quick picks only. */
const QUICK = [...new Set([minStake, 50, 100, 250])];

export function Ticket(p: TicketProps) {
  const { calc, legs, stake, setStake, bankIndex, setBankIndex, payIndex, setPayIndex } = p;
  const stakeId = useId();
  const { address, chainId, isConnected } = useAccount();
  const { connect: openConnectModal } = useWallet();
  const { switchChain, isPending: switching } = useSwitchChain();
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const timers = useRef<number[]>([]);
  const viaRelay = payIndex === 0;
  const payChain = viaRelay ? ELYSIUM : HYPEREVM;

  const balance = useReadContract({
    chainId: payChain.id,
    address: viaRelay ? SYSTEM.elysium.usdc : SYSTEM.hyperEvm.usdc,
    abi: erc20Abi,
    functionName: "balanceOf",
    args: address ? [address] : undefined,
    query: { enabled: !!address, refetchInterval: 30_000 },
  });
  const onBalance = p.onBalance;
  useEffect(() => {
    onBalance?.(CONTRACTS_LIVE && balance.data !== undefined ? balance.data : null);
  }, [balance.data, onBalance]);

  const relay = useRelayFee(address, calc.stake6, viaRelay && isConnected);
  useEffect(() => () => timers.current.forEach((t) => window.clearTimeout(t)), []);

  const e = calc.estimate;
  const n = legs.length;
  const stages: OpenStage[] = viaRelay ? [0, 1, 2, 3, 4] : [2, 3, 4];

  function simulate() {
    timers.current.forEach((t) => window.clearTimeout(t));
    timers.current = [];
    stages.forEach((s, k) => {
      timers.current.push(window.setTimeout(() => setPhase({ kind: "running", stage: s }), k * SIM_STEP_MS));
    });
    timers.current.push(window.setTimeout(() => setPhase({ kind: "done" }), stages.length * SIM_STEP_MS + 600));
  }

  async function openLive() {
    if (!calc.stake6) return;
    const args = { legs, bankBps: BANK_BPS[bankIndex] ?? 0n, stake6: calc.stake6, onStage: (s: OpenStage) => setPhase({ kind: "running", stage: s }) };
    setPhase({ kind: "running", stage: stages[0]! });
    try {
      const id = viaRelay ? await openViaRelay(args) : await openOnHyperEvm(args);
      setPhase({ kind: "done", id });
    } catch (err) {
      const relayDown = err instanceof RelayDownError;
      const msg = err instanceof Error ? err.message : String(err);
      setPhase({
        kind: "error",
        relayDown,
        message: /user rejected|denied/i.test(msg) ? "You cancelled in your wallet. Nothing was sent." : msg.split("\n")[0]!.slice(0, 220),
      });
    }
  }

  const running = phase.kind === "running";
  const wrongChain = isConnected && chainId !== payChain.id;

  let action: React.ReactNode;
  if (!CONTRACTS_LIVE) {
    action = (
      <button type="button" data-tour="open" className="btn btn-primary h-12 w-full" disabled={!calc.canOpen || running} onClick={simulate}>
        {APP.open}
        <ArrowIcon />
      </button>
    );
  } else if (!isConnected) {
    action = (
      <button type="button" data-tour="open" className="btn btn-primary h-12 w-full" onClick={() => openConnectModal()}>
        {APP.connect}
        <ArrowIcon />
      </button>
    );
  } else if (wrongChain) {
    action = (
      <button type="button" data-tour="open" className="btn btn-primary h-12 w-full" disabled={switching} onClick={() => switchChain({ chainId: payChain.id })}>
        {viaRelay ? APP.switchElysium : APP.switchHyperEvm}
        <ArrowIcon />
      </button>
    );
  } else {
    action = (
      <button type="button" data-tour="open" className="btn btn-primary h-12 w-full" disabled={!calc.canOpen || running} onClick={openLive}>
        {APP.open}
        <ArrowIcon />
      </button>
    );
  }

  return (
    <div className="flex flex-col gap-5 p-5">
      <h2 className="display text-[34px]">Ticket</h2>

      <div data-tour="stake">
        <label htmlFor={stakeId} className="caption flex justify-between text-ink/65">
          <Term k="stake">{APP.stake}</Term>
          <span>From {minStake} USDC</span>
        </label>
        <div className="relative mt-2">
          <input
            id={stakeId}
            className="field pr-16 text-[20px] font-semibold"
            inputMode="decimal"
            autoComplete="off"
            value={stake}
            onChange={(ev) => setStake(ev.target.value.replace(",", ".").replace(/[^\d.]/g, ""))}
            aria-describedby={`${stakeId}-hint`}
          />
          <span className="caption pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-ink/60">USDC</span>
        </div>
        <div className="mt-2 flex gap-1.5">
          {QUICK.map((v) => (
            <button key={v} type="button" className="chip h-8 flex-1 justify-center hover:bg-foam-2" onClick={() => setStake(String(v))}>
              {v}
            </button>
          ))}
        </div>
        <p id={`${stakeId}-hint`} className="mt-2 text-[13px] text-ink/60">
          {isConnected && balance.data !== undefined ? `On ${payChain.name}: ${usd(balance.data)} USDC. ` : ""}Start small.
        </p>
      </div>

      <fieldset data-tour="bank">
        <legend className="caption text-ink/65">
          <Term k="bank">{APP.bank}</Term>
        </legend>
        <div className="mt-2 grid grid-cols-3 gap-1" role="radiogroup">
          {APP.bankOptions.map((label, i) => (
            <button
              key={label}
              type="button"
              role="radio"
              aria-checked={bankIndex === i}
              onClick={() => setBankIndex(i)}
              className="chip h-10 justify-center px-1 text-[11px] hover:bg-foam-2 aria-checked:hover:bg-ink"
            >
              {label}
            </button>
          ))}
        </div>
      </fieldset>

      <fieldset data-tour="payfrom">
        <legend className="caption text-ink/65">{APP.payFrom}</legend>
        <div className="mt-2 grid grid-cols-2 gap-1" role="radiogroup">
          {APP.payOptions.map((label, i) => (
            <button
              key={label}
              type="button"
              role="radio"
              aria-checked={payIndex === i}
              onClick={() => setPayIndex(i)}
              className="chip h-10 justify-center whitespace-nowrap px-1 text-[11px] hover:bg-foam-2 aria-checked:hover:bg-ink"
            >
              <PayLabel label={label} />
            </button>
          ))}
        </div>
        <p className="mt-2 text-[13px] leading-snug text-ink/60">
          {viaRelay ? (
            <>
              Pay with USDC on <Term k="elysium">Elysium</Term>; <Term k="relay">Relay</Term> moves it to HyperEVM in seconds.
            </>
          ) : (
            <>
              Pay directly with USDC on <Term k="hyperevm">HyperEVM</Term>.
            </>
          )}
        </p>
      </fieldset>

      <dl data-tour="estimate" className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-2 border-t border-[var(--line-soft)] pt-4 text-[14px]">
        <dt className="text-ink/70">{calc.leg1Waits ? <Term k="est">{APP.leg1PriceEst}</Term> : APP.leg1Price}</dt>
        <dd className="text-right tnum">{pxFmt(calc.prices[0])}</dd>
        <dt className="text-ink/70">
          <Term k="est">{APP.legsNPrice(n)}</Term>
        </dt>
        <dd className="text-right tnum">{calc.prices.slice(1).map(pxFmt).join(" · ")}</dd>
        <dt className="mt-2 font-semibold">{APP.allHit}</dt>
        <dd className="mt-2 text-right">
          <span className="block text-[18px] font-semibold tnum">
            {e ? <Tween value={Number(e.ifAllHit6) / 1e6} format={(v) => `${v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USDC`} /> : ""}
          </span>
          <span className="num block text-[30px]">
            {calc.multipleAllHit ? <Tween value={calc.multipleAllHit} format={(v) => `${v.toFixed(2)}×`} /> : ""}
          </span>
        </dd>
        <dt className="text-ink/70">{APP.banked}</dt>
        <dd className="text-right tnum">{e ? (e.bankedBeforeLast6 === 0n ? "0.00 USDC" : `up to ${usd(e.bankedBeforeLast6)} USDC`) : ""}</dd>
        <dt className="text-ink/70">{APP.fee}</dt>
        <dd className="text-right tnum">{e ? `${usd(e.fee6)} USDC` : ""}</dd>
        <dt className="text-ink/70">{APP.settleFee}</dt>
        <dd className="text-right tnum">{e ? `${usd(e.settleFees6)} USDC` : ""}</dd>
        {viaRelay && (
          <>
            <dt className="text-ink/70">{APP.relayFee}</dt>
            <dd className="text-right tnum">
              {!isConnected ? <span className="text-ink/60">After you connect</span> : relay.data ? `${usd(relay.data.fee6)} USDC` : relay.isError ? "" : "..."}
            </dd>
          </>
        )}
        <dt className="text-ink/70">{APP.networkFee}</dt>
        <dd className="text-right text-ink/60">In your wallet</dd>
      </dl>

      {viaRelay && relay.isError && (
        <div className="border-l-2 border-miss bg-white px-3 py-2 text-[14px]" role="alert">
          {ERRORS.relayDown}{" "}
          <button type="button" className="underline underline-offset-4" onClick={() => setPayIndex(1)}>
            Pay on HyperEVM
          </button>
        </div>
      )}

      {calc.errors.length > 0 && (
        <ul className="grid gap-1.5" aria-live="polite">
          {calc.errors.map((er) => (
            <li key={er} className="border-l-2 border-miss bg-white px-3 py-2 text-[14px] leading-snug">
              {er}
            </li>
          ))}
        </ul>
      )}
      {calc.notes.map((nt) => (
        <p key={nt} className="text-[13px] leading-snug text-ink/60">
          {nt}
        </p>
      ))}

      <p className="font-semibold">{APP.risk}</p>

      {phase.kind === "idle" || phase.kind === "error" ? (
        <div className="grid gap-2">
          {action}
          {!CONTRACTS_LIVE && <p className="text-center text-[13px] text-ink/60">Preview: this runs a simulation. Nothing is sent.</p>}
          {phase.kind === "error" && (
            <div className="border-l-2 border-miss bg-white px-3 py-2 text-[14px]" role="alert">
              {phase.message}
              {phase.relayDown && (
                <button type="button" className="ml-1 underline underline-offset-4" onClick={() => setPayIndex(1)}>
                  Pay on HyperEVM
                </button>
              )}
            </div>
          )}
        </div>
      ) : (
        <OpenProgress stages={stages} phase={phase} onReset={() => setPhase({ kind: "idle" })} />
      )}
    </div>
  );
}

function OpenProgress({ stages, phase, onReset }: { stages: OpenStage[]; phase: Phase; onReset: () => void }) {
  const current = phase.kind === "running" ? stages.indexOf(phase.stage) : stages.length;
  return (
    <div className="border border-ink bg-white p-4" aria-live="polite">
      <ol className="grid gap-2">
        {stages.map((s, k) => (
          <li key={s} className={`flex items-center gap-3 text-[14px] ${k > current ? "text-ink/60" : ""}`}>
            <span className={`h-3 w-3 shrink-0 border border-ink ${k < current || phase.kind === "done" ? "bg-ink" : k === current ? "animate-pulse bg-cy" : ""}`} aria-hidden />
            {APP.openStatuses[s]}
          </li>
        ))}
      </ol>
      {phase.kind === "done" && (
        <div className="mt-4 border-t border-[var(--line-soft)] pt-3 text-[14px] leading-snug">
          {CONTRACTS_LIVE && phase.id ? (
            <>
              <p className="font-semibold">{APP.streak(phase.id)} is live.</p>
              <Link href="/app/streaks" className="mt-2 inline-block text-sea underline underline-offset-4">
                See it in My streaks
              </Link>
            </>
          ) : (
            <p>
              Preview finished. Nothing was sent and no money moved. Once Kyma is live, a real streak shows up in My streaks and runs by itself from
              here.
            </p>
          )}
          <button type="button" className="btn btn-secondary mt-3 h-10 w-full" onClick={onReset}>
            Build another
            <ArrowIcon />
          </button>
        </div>
      )}
    </div>
  );
}

/** "Elysium (via Relay)" reads as one line: the route note drops the caps and brackets. */
function PayLabel({ label }: { label: string }) {
  const m = /^(.*) \((.*)\)$/.exec(label);
  if (!m) return <>{label}</>;
  return (
    <>
      {m[1]}
      <span className="normal-case tracking-normal opacity-70">{m[2]}</span>
    </>
  );
}
