import {
  type Domain,
  type SignedEvent,
  type TransferEvent,
  type TransformEvent,
  dependenciesOf,
  eventId,
  hasValidSignatures,
  lotId,
  parseEvent,
  serializeEvent,
} from "./events";

export interface Lot {
  id: string;
  product: string;
  unit: string;
  /** Quantity the lot was created with. */
  quantity: bigint;
  /** Quantity not yet used by a transformation. */
  remaining: bigint;
  holder: string;
  /** Event that gave the holder custody. */
  custody: string;
  /** Event that created the lot. */
  origin: string;
}

export interface LedgerOptions {
  /**
   * Accept a history with gaps. A passport holds only the events behind one lot,
   * so a transfer may show less remaining than the visible events account for.
   * More than that is still an error.
   */
  partial?: boolean;
}

export class LedgerError extends Error {
  override readonly name = "LedgerError";
}

function check(condition: boolean, reason: string): asserts condition {
  if (!condition) throw new LedgerError(reason);
}

/**
 * Replays signed events and enforces the rules of custody. An event is applied
 * in full or rejected with a `LedgerError`, leaving the ledger as it was.
 */
export class Ledger {
  private readonly log = new Map<string, SignedEvent>();
  private readonly lots = new Map<string, Lot>();

  constructor(
    readonly domain: Domain,
    private readonly options: LedgerOptions = {},
  ) {}

  /** Applies an event and returns its id. */
  apply(signed: SignedEvent): string {
    // Work on a normalized copy: equal addresses compare equal, and later changes
    // to the caller's object cannot reach the log.
    const event = parseEvent(serializeEvent(signed.event));
    const id = eventId(this.domain, event);
    check(!this.log.has(id), "Event already recorded");
    check(hasValidSignatures(id, signed), "Invalid signature");
    for (const dependency of dependenciesOf(event)) {
      const earlier = this.log.get(dependency);
      check(earlier !== undefined, `Unknown event ${dependency}`);
      check(earlier.event.timestamp <= event.timestamp, "Event predates one it depends on");
    }

    switch (event.kind) {
      case "create":
        check(event.quantity > 0n, "Quantity must be positive");
        this.addLot(id, 0, event.product, event.unit, event.quantity, event.actor);
        break;
      case "transform":
        this.applyTransform(id, event);
        break;
      case "transfer":
        this.applyTransfer(id, event);
        break;
    }
    this.log.set(id, { event, signatures: [...signed.signatures] });
    return id;
  }

  lot(id: string): Readonly<Lot> {
    const lot = this.lots.get(id);
    check(lot !== undefined, `Unknown lot ${id}`);
    return { ...lot };
  }

  event(id: string): SignedEvent {
    const signed = this.log.get(id);
    check(signed !== undefined, `Unknown event ${id}`);
    return signed;
  }

  /** All events in the order they were applied. */
  events(): { id: string; signed: SignedEvent }[] {
    return [...this.log].map(([id, signed]) => ({ id, signed }));
  }

  /** Every event behind a lot's current state, oldest first. */
  trace(lot: string): { id: string; signed: SignedEvent }[] {
    const needed = new Set<string>();
    const pending = [this.lot(lot).custody];
    while (pending.length > 0) {
      const id = pending.pop()!;
      if (needed.has(id)) continue;
      needed.add(id);
      pending.push(...dependenciesOf(this.event(id).event));
    }
    return this.events().filter(({ id }) => needed.has(id));
  }

  /** Every lot made, directly or indirectly, from the given lot. */
  descendants(lot: string): Readonly<Lot>[] {
    const affected = new Set([this.lot(lot).id]);
    // Inputs always precede outputs in the log, so one pass is enough.
    for (const [id, { event }] of this.log) {
      if (event.kind !== "transform") continue;
      if (!event.inputs.some((input) => affected.has(input.lot))) continue;
      event.outputs.forEach((_, i) => affected.add(lotId(id, i)));
    }
    affected.delete(lot);
    return [...affected].map((id) => this.lot(id));
  }

  private applyTransform(id: string, event: TransformEvent): void {
    check(event.inputs.length > 0, "Transformation needs an input");
    check(event.outputs.length > 0, "Transformation needs an output");
    check(
      new Set(event.inputs.map((i) => i.lot)).size === event.inputs.length,
      "Duplicate input lot",
    );

    let consumed = 0n;
    for (const input of event.inputs) {
      const lot = this.heldLot(input.lot, input.custody, event.actor);
      check(lot.unit === event.unit, "Input unit does not match");
      check(input.quantity > 0n, "Quantity must be positive");
      check(input.quantity <= lot.remaining, "Input exceeds what remains of the lot");
      consumed += input.quantity;
    }
    let produced = event.loss;
    for (const output of event.outputs) {
      check(output.quantity > 0n, "Quantity must be positive");
      produced += output.quantity;
    }
    check(produced === consumed, "Inputs must equal outputs plus loss");

    for (const input of event.inputs) this.lots.get(input.lot)!.remaining -= input.quantity;
    event.outputs.forEach((output, i) =>
      this.addLot(id, i, output.product, event.unit, output.quantity, event.actor),
    );
  }

  private applyTransfer(id: string, event: TransferEvent): void {
    const lot = this.heldLot(event.lot, event.previous, event.from);
    check(event.from !== event.to, "Sender and recipient are the same");
    check(event.quantity > 0n, "Quantity must be positive");
    check(event.quantity <= lot.remaining, "Transfer exceeds what remains of the lot");
    check(
      this.options.partial === true || event.quantity === lot.remaining,
      "Transfer must cover everything that remains of the lot",
    );
    lot.remaining = event.quantity;
    lot.holder = event.to;
    lot.custody = id;
  }

  private heldLot(id: string, custody: string, actor: string): Lot {
    const lot = this.lots.get(id);
    check(lot !== undefined, `Unknown lot ${id}`);
    check(lot.holder === actor, "Actor does not hold the lot");
    check(lot.custody === custody, "Custody reference is out of date");
    return lot;
  }

  private addLot(
    origin: string,
    output: number,
    product: string,
    unit: string,
    quantity: bigint,
    holder: string,
  ): void {
    const id = lotId(origin, output);
    this.lots.set(id, {
      id,
      product,
      unit,
      quantity,
      remaining: quantity,
      holder,
      custody: origin,
      origin,
    });
  }
}
