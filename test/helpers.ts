import { expect } from "chai";
import type { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import {
  type CreateEvent,
  type Domain,
  type Ledger,
  type LotOutput,
  type TransferEvent,
  type TransformEvent,
  common,
} from "../src";

/** A fixed moment in the past, so events always predate the test chain's blocks. */
export const START = 1_700_000_000;

export const DOMAIN: Domain = {
  chainId: 31337,
  registry: "0x5FbDB2315678afecb367f032d93F642f64180aa3",
};

export const create = (
  actor: HardhatEthersSigner,
  quantity = 1000n,
  overrides: Partial<CreateEvent> = {},
): CreateEvent => ({
  kind: "create",
  product: "Green coffee",
  unit: "kg",
  quantity,
  actor: actor.address,
  ...common({ timestamp: START }),
  ...overrides,
});

/** Transfers all that remains of a lot. */
export const transfer = (
  ledger: Ledger,
  lot: string,
  to: HardhatEthersSigner,
  overrides: Partial<TransferEvent> = {},
): TransferEvent => {
  const current = ledger.lot(lot);
  return {
    kind: "transfer",
    lot,
    previous: current.custody,
    quantity: current.remaining,
    from: current.holder,
    to: to.address,
    ...common({ timestamp: START }),
    ...overrides,
  };
};

export const transform = (
  ledger: Ledger,
  actor: HardhatEthersSigner,
  inputs: [lot: string, quantity: bigint][],
  outputs: LotOutput[],
  loss = 0n,
  overrides: Partial<TransformEvent> = {},
): TransformEvent => ({
  kind: "transform",
  inputs: inputs.map(([lot, quantity]) => ({ lot, custody: ledger.lot(lot).custody, quantity })),
  outputs,
  unit: "kg",
  loss,
  actor: actor.address,
  ...common({ timestamp: START }),
  ...overrides,
});

export async function expectRejection(
  promise: Promise<unknown>,
  reason: string | RegExp,
): Promise<void> {
  let error: unknown;
  try {
    await promise;
  } catch (caught) {
    error = caught;
  }
  expect(error, "expected a rejection").to.be.instanceOf(Error);
  expect((error as Error).message).to.match(new RegExp(reason));
}
