import type { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import { expect } from "chai";
import type { Contract } from "ethers";
import { ethers } from "hardhat";
import {
  type Domain,
  type EventProof,
  type Passport,
  type TraceEvent,
  Ledger,
  OnChainRegistry,
  anchorEvents,
  buildPassport,
  commitData,
  lotId,
  matchesData,
  parsePassport,
  serializePassport,
  signEvent,
  verifyPassport,
} from "../src";
import { create, expectRejection, transfer, transform } from "./helpers";

describe("Passport", () => {
  let farm: HardhatEthersSigner;
  let roaster: HardhatEthersSigner;
  let stranger: HardhatEthersSigner;
  let contract: Contract;
  let domain: Domain;
  let reader: OnChainRegistry;
  let ledger: Ledger;
  let proofs: Map<string, EventProof>;

  const sign = (event: TraceEvent) => signEvent(domain, event, farm, roaster, stranger);
  const apply = async (event: TraceEvent) => ledger.apply(await sign(event));
  const anchor = async (signer: HardhatEthersSigner, ...ids: string[]) => {
    const registry = new OnChainRegistry(domain.registry, signer);
    for (const [id, proof] of await anchorEvents(registry, ids)) proofs.set(id, proof);
  };

  beforeEach(async () => {
    const [owner, ...rest] = (await ethers.getSigners()) as [
      HardhatEthersSigner,
      ...HardhatEthersSigner[],
    ];
    [farm, roaster, stranger] = rest as [
      HardhatEthersSigner,
      HardhatEthersSigner,
      HardhatEthersSigner,
    ];
    contract = (await ethers.deployContract("AnchorRegistry", [
      owner.address,
    ])) as unknown as Contract;
    await contract.getFunction("registerParticipant")(farm.address, "Farm");
    await contract.getFunction("registerParticipant")(roaster.address, "Roaster");
    domain = { chainId: 31337, registry: await contract.getAddress() };
    reader = new OnChainRegistry(domain.registry, ethers.provider);
    ledger = new Ledger(domain);
    proofs = new Map();
  });

  /** Farm grows a lot, uses 200 kg itself and sells the rest to the roaster, who roasts part of it. */
  async function roast(): Promise<{ passport: Passport; roasted: string }> {
    const created = await apply(create(farm));
    const green = lotId(created);
    const sample = await apply(
      transform(ledger, farm, [[green, 200n]], [{ product: "Sample", quantity: 200n }]),
    );
    const sold = await apply(transfer(ledger, green, roaster));
    await anchor(farm, created, sample, sold);
    const made = await apply(
      transform(ledger, roaster, [[green, 500n]], [{ product: "Roast", quantity: 420n }], 80n),
    );
    await anchor(roaster, made);
    const roasted = lotId(made);
    return { passport: buildPassport(ledger, roasted, proofs), roasted };
  }

  it("verifies after a round trip through JSON", async () => {
    const { passport, roasted } = await roast();
    const report = await verifyPassport(parsePassport(serializePassport(passport)), domain, reader);
    expect(report.lot).to.include({ id: roasted, remaining: 420n, holder: roaster.address });
    expect(report.events.map(({ kind }) => kind)).to.deep.equal([
      "create",
      "transfer",
      "transform",
    ]);
    expect(report.participants).to.deep.equal({
      [farm.address]: "Farm",
      [roaster.address]: "Roaster",
    });
  });

  it("still verifies once a participant has been suspended", async () => {
    const { passport } = await roast();
    await contract.getFunction("setParticipantActive")(farm.address, false);
    await verifyPassport(passport, domain, reader);
  });

  it("rejects a changed quantity", async () => {
    const { passport } = await roast();
    const json = serializePassport(passport).replace('"1000"', '"9000"');
    await expectRejection(verifyPassport(parsePassport(json), domain, reader), "Invalid signature");
  });

  it("rejects a missing step", async () => {
    const { passport } = await roast();
    const entries = passport.entries.filter(({ event }) => event.kind !== "transfer");
    await expectRejection(
      verifyPassport({ ...passport, entries }, domain, reader),
      "Unknown event",
    );
  });

  it("rejects events unrelated to the lot", async () => {
    const { passport } = await roast();
    const lot = lotId(ledger.events()[0]!.id);
    await expectRejection(verifyPassport({ ...passport, lot }, domain, reader), "unrelated");
  });

  it("rejects a proof that points at another anchor or position", async () => {
    const { passport } = await roast();
    for (const change of [{ anchorId: 1 }, { index: 1 }]) {
      const [first, ...rest] = passport.entries;
      const entries = [{ ...first!, proof: { ...first!.proof, ...change } }, ...rest];
      await expectRejection(
        verifyPassport({ ...passport, entries }, domain, reader),
        "not part of anchor",
      );
    }
  });

  it("rejects a passport for another registry", async () => {
    const { passport } = await roast();
    const other = { ...domain, registry: farm.address };
    await expectRejection(verifyPassport(passport, other, reader), "different registry");
  });

  it("rejects an unregistered counterparty", async () => {
    const created = await apply(create(farm));
    const sold = await apply(transfer(ledger, lotId(created), stranger));
    await anchor(farm, created, sold);
    await expectRejection(
      verifyPassport(buildPassport(ledger, lotId(created), proofs), domain, reader),
      "not a registered participant",
    );
  });

  it("rejects an event anchored by someone who did not sign it", async () => {
    const created = await apply(create(farm));
    await anchor(roaster, created);
    await expectRejection(
      verifyPassport(buildPassport(ledger, lotId(created), proofs), domain, reader),
      "third party",
    );
  });

  it("rejects an event dated after its anchor", async () => {
    const created = await apply(create(farm, 1000n, { timestamp: 9_999_999_999 }));
    await anchor(farm, created);
    await expectRejection(
      verifyPassport(buildPassport(ledger, lotId(created), proofs), domain, reader),
      "dated after",
    );
  });

  it("cannot be built before every event is anchored", async () => {
    const created = await apply(create(farm));
    expect(() => buildPassport(ledger, lotId(created), proofs)).to.throw("has not been anchored");
  });

  it("refuses malformed JSON", async () => {
    const { passport } = await roast();
    const raw = JSON.parse(serializePassport(passport));
    expect(() => parsePassport("[]")).to.throw("must be an object");
    expect(() => parsePassport(JSON.stringify({ ...raw, version: 2 }))).to.throw("version");
    raw.entries[0].event.quantity = -5;
    expect(() => parsePassport(JSON.stringify(raw))).to.throw("decimal string");
    raw.entries[0].event.kind = "mystery";
    expect(() => parsePassport(JSON.stringify(raw))).to.throw("Unknown event kind");
  });
});

describe("Private data", () => {
  it("matches only the committed attributes and salt", () => {
    const attributes = { certificate: "ORG-1182", altitude: "1650 m" };
    const { dataHash, salt } = commitData(attributes);
    expect(matchesData(dataHash, { altitude: "1650 m", certificate: "ORG-1182" }, salt)).to.equal(
      true,
    );
    expect(matchesData(dataHash, { ...attributes, altitude: "900 m" }, salt)).to.equal(false);
    expect(matchesData(dataHash, attributes, commitData(attributes).salt)).to.equal(false);
  });
});
