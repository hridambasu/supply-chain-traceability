/**
 * Coffee from two farms is blended, roasted and sold. The shop's passport is then
 * verified, tampered with and used to work out what a recall would reach.
 *
 *   npm run demo
 */
import { mkdirSync, writeFileSync } from "node:fs";
import type { Contract } from "ethers";
import { ethers } from "hardhat";
import {
  type EventProof,
  type TraceEvent,
  Ledger,
  OnChainRegistry,
  anchorEvents,
  buildPassport,
  commitData,
  common,
  lotId,
  matchesData,
  parsePassport,
  serializePassport,
  signEvent,
  verifyPassport,
} from "../src";

const OUTPUT = "out/passport.json";

async function main(): Promise<void> {
  const [operator, aurora, mirador, roaster, shop] = await ethers.getSigners();
  if (!operator || !aurora || !mirador || !roaster || !shop)
    throw new Error("Five accounts are needed");
  const members = {
    "Finca Aurora": aurora,
    "Finca Mirador": mirador,
    "Harbour Roasters": roaster,
    "Corner Shop": shop,
  };

  // 1. The operator deploys the registry and admits the participants.
  const contract = (await ethers.deployContract("AnchorRegistry", [
    operator.address,
  ])) as unknown as Contract;
  const address = await contract.getAddress();
  for (const [name, account] of Object.entries(members)) {
    await (await contract.getFunction("registerParticipant")(account.address, name)).wait();
  }
  const domain = {
    chainId: Number((await ethers.provider.getNetwork()).chainId),
    registry: address,
  };
  console.log(`Registry ${address}\n`);

  const ledger = new Ledger(domain);
  const proofs = new Map<string, EventProof>();
  const timestamp = Math.floor(Date.now() / 1000) - 3600;
  const record = async (event: TraceEvent) =>
    ledger.apply(await signEvent(domain, event, ...Object.values(members)));
  const anchor = async (signer: typeof aurora, ...ids: string[]) => {
    const batch = await anchorEvents(new OnChainRegistry(address, signer), ids);
    for (const [id, proof] of batch) proofs.set(id, proof);
  };
  const sell = (lot: string, to: string) => {
    const { custody, remaining, holder } = ledger.lot(lot);
    return record({
      kind: "transfer",
      lot,
      previous: custody,
      quantity: remaining,
      from: holder,
      to,
      ...common({ timestamp }),
    });
  };

  // 2. Each farm records a harvest and sells it. Aurora commits to its certificate privately.
  const certificate = { scheme: "Organic", number: "ORG-1182" };
  const { dataHash, salt } = commitData(certificate);
  const harvest = { kind: "create", product: "Green coffee", unit: "kg" } as const;
  const harvestA = await record({
    ...harvest,
    quantity: 600n,
    actor: aurora.address,
    ...common({ timestamp, dataHash }),
  });
  const harvestB = await record({
    ...harvest,
    quantity: 400n,
    actor: mirador.address,
    ...common({ timestamp }),
  });
  const [lotA, lotB] = [lotId(harvestA), lotId(harvestB)];
  await anchor(aurora, harvestA, await sell(lotA, roaster.address));
  await anchor(mirador, harvestB, await sell(lotB, roaster.address));

  // 3. The roaster blends both lots, loses some weight and sells the result.
  const roast = await record({
    kind: "transform",
    inputs: [lotA, lotB].map((lot) => {
      const { custody, remaining } = ledger.lot(lot);
      return { lot, custody, quantity: remaining };
    }),
    outputs: [{ product: "House blend", quantity: 840n }],
    unit: "kg",
    loss: 160n,
    actor: roaster.address,
    ...common({ timestamp }),
  });
  const blend = lotId(roast);
  await anchor(roaster, roast, await sell(blend, shop.address));

  // 4. Anyone holding the passport can check it against the chain.
  const json = serializePassport(buildPassport(ledger, blend, proofs));
  const reader = new OnChainRegistry(address, ethers.provider);
  const report = await verifyPassport(parsePassport(json), domain, reader);
  console.log(`Passport for ${report.lot.product}, ${report.lot.remaining} ${report.lot.unit}`);
  for (const { id, signed } of ledger.trace(blend)) {
    const { event } = signed;
    const who = event.kind === "transfer" ? [event.from, event.to] : [event.actor];
    console.log(
      `  ${event.kind.padEnd(9)}  ${id.slice(0, 10)}  ${who.map((a) => report.participants[a]).join(" -> ")}`,
    );
  }
  console.log(`  Held by ${report.participants[report.lot.holder]}. All checks passed.\n`);

  const shown = matchesData(dataHash, certificate, salt);
  console.log(`Certificate shown by Finca Aurora matches its commitment: ${shown}`);

  // 5. Changing one number breaks it.
  try {
    await verifyPassport(parsePassport(json.replace('"600"', '"6000"')), domain, reader);
    throw new Error("The altered passport was accepted");
  } catch (error) {
    if (!(error instanceof Error) || error.message !== "Invalid signature") throw error;
    console.log(`Passport with an inflated harvest is rejected: ${error.message}`);
  }

  // 6. A problem at one farm leads straight to the products it reached.
  const affected = ledger
    .descendants(lotB)
    .map(({ product, holder }) => `${product} at ${report.participants[holder]}`);
  console.log(`Recall of Finca Mirador's harvest reaches: ${affected.join(", ")}`);

  mkdirSync("out", { recursive: true });
  writeFileSync(OUTPUT, `${json}\n`);
  console.log(`\nWrote ${OUTPUT}`);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
