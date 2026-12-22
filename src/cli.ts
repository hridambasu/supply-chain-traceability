#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { JsonRpcProvider, getAddress } from "ethers";
import { parsePassport, verifyPassport } from "./passport";
import { OnChainRegistry } from "./registry";

const USAGE = "Usage: npm run verify -- <passport.json> --rpc <url> --registry <address>";

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { rpc: { type: "string" }, registry: { type: "string" } },
  });
  const [file] = positionals;
  if (!file || !values.rpc || !values.registry) throw new Error(USAGE);

  const passport = parsePassport(readFileSync(file, "utf8"));
  const provider = new JsonRpcProvider(values.rpc);
  try {
    const registry = getAddress(values.registry);
    const { chainId } = await provider.getNetwork();
    const report = await verifyPassport(
      passport,
      { chainId: Number(chainId), registry },
      new OnChainRegistry(registry, provider),
    );
    const { lot, participants, events } = report;
    console.log(`VALID  ${lot.product}, ${lot.remaining} ${lot.unit}`);
    console.log(`Lot     ${lot.id}`);
    console.log(`Holder  ${participants[lot.holder]} (${lot.holder})`);
    for (const event of events) {
      console.log(
        `${new Date(event.timestamp * 1000).toISOString()}  ${event.kind.padEnd(9)}  ${event.id}`,
      );
    }
  } finally {
    provider.destroy();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
