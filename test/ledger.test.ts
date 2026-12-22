import type { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import { expect } from "chai";
import { ethers } from "hardhat";
import { type TraceEvent, Ledger, LedgerError, lotId, signEvent } from "../src";
import { DOMAIN, START, create, transfer, transform } from "./helpers";

describe("Ledger", () => {
  let farm: HardhatEthersSigner;
  let roaster: HardhatEthersSigner;
  let shop: HardhatEthersSigner;
  let ledger: Ledger;

  beforeEach(async () => {
    [farm, roaster, shop] = (await ethers.getSigners()) as [
      HardhatEthersSigner,
      HardhatEthersSigner,
      HardhatEthersSigner,
    ];
    ledger = new Ledger(DOMAIN);
  });

  const sign = (event: TraceEvent) => signEvent(DOMAIN, event, farm, roaster, shop);
  const apply = async (event: TraceEvent) => ledger.apply(await sign(event));
  const reject = async (event: TraceEvent, reason: string) => {
    const signed = await sign(event);
    expect(() => ledger.apply(signed)).to.throw(LedgerError, reason);
  };

  it("creates a lot held by its creator", async () => {
    const id = await apply(create(farm));
    expect(ledger.lot(lotId(id))).to.include({
      quantity: 1000n,
      remaining: 1000n,
      holder: farm.address,
    });
  });

  it("moves custody when both parties sign", async () => {
    const lot = lotId(await apply(create(farm)));
    const id = await apply(transfer(ledger, lot, roaster));
    expect(ledger.lot(lot)).to.include({ holder: roaster.address, custody: id });
  });

  it("treats addresses the same whatever their case", async () => {
    const lot = lotId(await apply(create(farm, 10n, { actor: farm.address.toLowerCase() })));
    await apply(transfer(ledger, lot, roaster, { from: farm.address.toLowerCase() }));
    expect(ledger.lot(lot).holder).to.equal(roaster.address);
    await reject(
      transfer(ledger, lot, roaster, { to: roaster.address.toLowerCase() }),
      "are the same",
    );
  });

  it("rejects a transfer the recipient did not sign", async () => {
    const lot = lotId(await apply(create(farm)));
    const { event, signatures } = await sign(transfer(ledger, lot, roaster));
    expect(() => ledger.apply({ event, signatures: [signatures[0]!] })).to.throw(
      "Invalid signature",
    );
    expect(() => ledger.apply({ event, signatures: [signatures[0]!, signatures[0]!] })).to.throw(
      "Invalid signature",
    );
  });

  it("rejects an event altered after signing", async () => {
    const { event, signatures } = await sign(create(farm));
    const altered = { ...event, quantity: 2000n } as TraceEvent;
    expect(() => ledger.apply({ event: altered, signatures })).to.throw("Invalid signature");
  });

  it("rejects an event signed for another registry", async () => {
    const signed = await signEvent({ ...DOMAIN, chainId: 1 }, create(farm), farm);
    expect(() => ledger.apply(signed)).to.throw("Invalid signature");
  });

  it("rejects a repeated event", async () => {
    const event = create(farm);
    await apply(event);
    await reject(event, "already recorded");
  });

  it("transforms inputs into outputs and records loss", async () => {
    const lot = lotId(await apply(create(farm)));
    const id = await apply(
      transform(
        ledger,
        farm,
        [[lot, 600n]],
        [
          { product: "Light roast", quantity: 300n },
          { product: "Dark roast", quantity: 210n },
        ],
        90n,
      ),
    );
    expect(ledger.lot(lot).remaining).to.equal(400n);
    expect(ledger.lot(lotId(id, 0))).to.include({ product: "Light roast", remaining: 300n });
    expect(ledger.lot(lotId(id, 1))).to.include({ product: "Dark roast", remaining: 210n });
  });

  it("rejects a transformation that makes or hides material", async () => {
    const lot = lotId(await apply(create(farm)));
    const output = [{ product: "Roast", quantity: 500n }];
    await reject(transform(ledger, farm, [[lot, 400n]], output), "must equal outputs plus loss");
    await reject(transform(ledger, farm, [[lot, 600n]], output), "must equal outputs plus loss");
  });

  it("rejects overdrawn, repeated and mismatched inputs without changing state", async () => {
    const lot = lotId(await apply(create(farm)));
    const before = ledger.lot(lot);
    await reject(
      transform(ledger, farm, [[lot, 1001n]], [{ product: "Roast", quantity: 1001n }]),
      "exceeds",
    );
    await reject(
      transform(
        ledger,
        farm,
        [
          [lot, 600n],
          [lot, 600n],
        ],
        [{ product: "Roast", quantity: 1200n }],
      ),
      "Duplicate input",
    );
    await reject(
      transform(ledger, farm, [[lot, 10n]], [{ product: "Roast", quantity: 10n }], 0n, {
        unit: "lb",
      }),
      "unit does not match",
    );
    expect(ledger.lot(lot)).to.deep.equal(before);
  });

  it("rejects use of a lot the actor no longer holds", async () => {
    const lot = lotId(await apply(create(farm)));
    const stale = transfer(ledger, lot, shop);
    await apply(transfer(ledger, lot, roaster));
    await reject(stale, "does not hold");
    await reject(
      transform(ledger, farm, [[lot, 1n]], [{ product: "Roast", quantity: 1n }]),
      "does not hold",
    );
  });

  it("rejects a stale custody reference after a lot returns to its holder", async () => {
    const lot = lotId(await apply(create(farm)));
    const stale = transfer(ledger, lot, shop);
    await apply(transfer(ledger, lot, roaster));
    await apply(transfer(ledger, lot, farm));
    await reject(stale, "out of date");
  });

  it("requires a transfer to state what remains", async () => {
    const lot = lotId(await apply(create(farm)));
    await reject(transfer(ledger, lot, roaster, { quantity: 900n }), "everything that remains");
    await reject(transfer(ledger, lot, roaster, { quantity: 1100n }), "exceeds");
  });

  it("rejects an event dated before the one it builds on", async () => {
    const lot = lotId(await apply(create(farm)));
    await reject(transfer(ledger, lot, roaster, { timestamp: START - 1 }), "predates");
  });

  it("traces a lot upstream and finds what it went into downstream", async () => {
    const a = lotId(await apply(create(farm)));
    const b = lotId(await apply(create(farm)));
    const unrelated = lotId(await apply(create(farm)));
    const blend = lotId(
      await apply(
        transform(
          ledger,
          farm,
          [
            [a, 100n],
            [b, 100n],
          ],
          [{ product: "Blend", quantity: 200n }],
        ),
      ),
    );
    const bag = lotId(
      await apply(transform(ledger, farm, [[blend, 50n]], [{ product: "Bag", quantity: 50n }])),
    );

    expect(ledger.trace(bag).map(({ signed }) => signed.event.kind)).to.deep.equal([
      "create",
      "create",
      "transform",
      "transform",
    ]);
    expect(ledger.descendants(a).map(({ id }) => id)).to.deep.equal([blend, bag]);
    expect(ledger.descendants(unrelated)).to.deep.equal([]);
  });
});
