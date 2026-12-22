# Supply Chain Traceability

[![CI](https://github.com/hridambasu/supply-chain-traceability/actions/workflows/ci.yml/badge.svg)](https://github.com/hridambasu/supply-chain-traceability/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

Follow goods from origin to shelf, and let anyone check the history without trusting whoever hands it over.

Companies sign an event each time a lot is created, transformed or transferred. The events stay off-chain. Only Merkle roots go on-chain, which fixes who committed to what and when. A lot's full history can then be exported as a **passport**: a JSON file that anyone can verify against the registry contract.

```mermaid
flowchart LR
    A[Signed events] --> B[Ledger<br/>checks custody and quantities]
    B --> C[Merkle tree]
    C -->|root| D[(AnchorRegistry<br/>on-chain)]
    B --> E[Passport<br/>events + proofs]
    C -->|proofs| E
    E --> F{Verifier}
    D --> F
```

## Features

- **Two-party handover.** A transfer counts only when sender and recipient have both signed it.
- **Balanced quantities.** Inputs must equal outputs plus declared loss, so material cannot appear or vanish unnoticed.
- **Portable proof.** A passport carries every upstream event, signature and Merkle proof for one lot.
- **Recall.** From any lot, find every product it ended up in.
- **Private attributes.** Commit to certificates or prices by salted hash, and reveal them only to chosen parties.
- **Constant on-chain cost.** An anchor takes the same storage for one event or a million.

## Quick start

Requires Node.js 20 or later.

```sh
git clone https://github.com/hridambasu/supply-chain-traceability.git
cd supply-chain-traceability
npm ci
npm test
npm run demo
```

The [demo](examples/coffee.ts) blends coffee from two farms, roasts it and sells it to a shop:

```text
Passport for House blend, 840 kg
  create     0x3b153764  Finca Aurora
  create     0x086e5495  Finca Mirador
  transfer   0xe6bcd2e1  Finca Aurora -> Harbour Roasters
  transfer   0xb25f1ec4  Finca Mirador -> Harbour Roasters
  transform  0xc7b5cd4c  Harbour Roasters
  transfer   0x359333ea  Harbour Roasters -> Corner Shop
  Held by Corner Shop. All checks passed.

Certificate shown by Finca Aurora matches its commitment: true
Passport with an inflated harvest is rejected: Invalid signature
Recall of Finca Mirador's harvest reaches: House blend at Corner Shop
```

### Verify a passport from the command line

Start a local chain in one terminal:

```sh
npx hardhat node
```

In another, run the demo against it, then verify the file it writes. Use the registry address the demo prints.

```sh
npm run demo -- --network localhost
npm run verify -- out/passport.json --rpc http://127.0.0.1:8545 --registry <address>
```

## Using the library

The package is not on npm. Run `npm run build` to compile it to `dist/`, or import from `src/`.

```ts
import {
  Ledger,
  OnChainRegistry,
  anchorEvents,
  buildPassport,
  common,
  lotId,
  signEvent,
  verifyPassport,
} from "./src";

const domain = { chainId: 1, registry: registryAddress };
const ledger = new Ledger(domain);

// Record a harvest
const signed = await signEvent(
  domain,
  {
    kind: "create",
    product: "Green coffee",
    unit: "kg",
    quantity: 600n,
    actor: farm.address,
    ...common(),
  },
  farm,
);
const event = ledger.apply(signed);

// Anchor it, then export and verify the lot's history
const proofs = await anchorEvents(new OnChainRegistry(registryAddress, farm), [event]);
const passport = buildPassport(ledger, lotId(event), proofs);
const report = await verifyPassport(
  passport,
  domain,
  new OnChainRegistry(registryAddress, provider),
);
```

`Ledger` keeps its state in memory. Applications are expected to store the signed events and replay them.

## Deploying the registry

```sh
RPC_URL=https://... DEPLOYER_KEY=0x... npm run deploy -- --network remote
```

Set `REGISTRY_OWNER` to give ownership to another address, such as a multisig. The owner decides who may anchor, but cannot change or remove existing anchors.

## Project layout

| Path                           | Contents                                              |
| ------------------------------ | ----------------------------------------------------- |
| `contracts/AnchorRegistry.sol` | Participants, anchors and on-chain proof verification |
| `src/events.ts`                | Event types, EIP-712 ids and signatures               |
| `src/ledger.ts`                | Custody and quantity rules, tracing and recall        |
| `src/merkle.ts`                | Merkle tree and inclusion proofs                      |
| `src/passport.ts`              | Building and verifying passports                      |
| `src/data.ts`                  | Commitments to private attributes                     |
| `src/cli.ts`                   | Command-line verifier                                 |

## What it does not prove

A valid passport shows that registered companies signed a consistent history and committed to it by a certain time. It does not show that the goods match the records, and on its own it cannot reveal events left out of it. See the [threat model](docs/threat-model.md) for details, and the [design notes](docs/design.md) for how it works.

This is a reference implementation. It has not been audited, so review it carefully before relying on it.

## License

[MIT](LICENSE)
