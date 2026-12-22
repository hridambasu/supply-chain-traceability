import {
  type Domain,
  type SignedEvent,
  asAddress,
  asArray,
  asHash,
  asIndex,
  asObject,
  asText,
  parseEvent,
  serializeEvent,
  signersOf,
} from "./events";
import { type Lot, Ledger } from "./ledger";
import { MerkleTree, verifyInclusion } from "./merkle";
import type { OnChainRegistry, RegistryReader } from "./registry";

/** Locates an event within an anchored batch. */
export interface EventProof {
  anchorId: number;
  index: number;
  path: string[];
}

export interface PassportEntry extends SignedEvent {
  proof: EventProof;
}

/** The self-contained history of one lot, checkable against the registry alone. */
export interface Passport {
  version: 1;
  domain: Domain;
  lot: string;
  entries: PassportEntry[];
}

export interface PassportReport {
  lot: Lot;
  /** Registered names of everyone who signed an event, by address. */
  participants: Record<string, string>;
  /** Id, kind and anchoring time of each event, oldest first. */
  events: { id: string; kind: string; timestamp: number; anchoredAt: number }[];
}

export class PassportError extends Error {
  override readonly name = "PassportError";
}

/** Anchors a batch of event ids and returns the proof for each. */
export async function anchorEvents(
  registry: OnChainRegistry,
  ids: readonly string[],
): Promise<Map<string, EventProof>> {
  const tree = new MerkleTree(ids);
  const anchorId = await registry.anchor(tree.root, tree.size);
  return new Map(ids.map((id, index) => [id, { anchorId, index, path: tree.path(index) }]));
}

export function buildPassport(
  ledger: Ledger,
  lot: string,
  proofs: ReadonlyMap<string, EventProof>,
): Passport {
  const entries = ledger.trace(lot).map(({ id, signed }) => {
    const proof = proofs.get(id);
    if (!proof) throw new PassportError(`Event ${id} has not been anchored`);
    return { ...signed, proof };
  });
  return { version: 1, domain: ledger.domain, lot, entries };
}

/**
 * Verifies a passport from scratch. Every signature, custody link, quantity and
 * Merkle proof is checked, and nothing the passport says about itself is trusted.
 *
 * @param domain The registry the verifier trusts. Never take it from the passport.
 */
export async function verifyPassport(
  passport: Passport,
  domain: Domain,
  registry: RegistryReader,
): Promise<PassportReport> {
  if (
    passport.domain.chainId !== domain.chainId ||
    passport.domain.registry.toLowerCase() !== domain.registry.toLowerCase()
  ) {
    throw new PassportError("Passport was issued for a different registry");
  }

  const ledger = new Ledger(domain, { partial: true });
  const participants: Record<string, string> = {};
  const events: PassportReport["events"] = [];

  for (const { proof, ...signed } of passport.entries) {
    const id = ledger.apply(signed);
    const { event } = ledger.event(id);
    const signers = signersOf(event);

    const anchor = await registry.getAnchor(proof.anchorId);
    if (!verifyInclusion(anchor.root, anchor.size, id, proof.index, proof.path)) {
      throw new PassportError(`Event ${id} is not part of anchor ${proof.anchorId}`);
    }
    if (!signers.includes(anchor.participant)) {
      throw new PassportError(`Event ${id} was anchored by a third party`);
    }
    if (event.timestamp > anchor.timestamp) {
      throw new PassportError(`Event ${id} is dated after it was anchored`);
    }

    for (const signer of signers) {
      if (signer in participants) continue;
      const { name, registeredAt } = await registry.getParticipant(signer);
      if (registeredAt === 0) throw new PassportError(`${signer} is not a registered participant`);
      participants[signer] = name;
    }
    events.push({ id, kind: event.kind, timestamp: event.timestamp, anchoredAt: anchor.timestamp });
  }

  const lot = ledger.lot(passport.lot);
  if (ledger.trace(lot.id).length !== events.length) {
    throw new PassportError("Passport contains events unrelated to its lot");
  }
  return { lot, participants, events };
}

export function serializePassport(passport: Passport): string {
  const entries = passport.entries.map((entry) => ({
    ...entry,
    event: serializeEvent(entry.event),
  }));
  return JSON.stringify({ ...passport, entries }, null, 2);
}

/** Reads a passport from untrusted JSON. Checks its shape only; see `verifyPassport`. */
export function parsePassport(json: string): Passport {
  const raw = asObject(JSON.parse(json), "passport");
  if (raw.version !== 1) throw new PassportError("Unsupported passport version");
  const domain = asObject(raw.domain, "domain");
  return {
    version: 1,
    domain: {
      chainId: asIndex(domain.chainId, "domain.chainId"),
      registry: asAddress(domain.registry, "domain.registry"),
    },
    lot: asHash(raw.lot, "lot"),
    entries: asArray(raw.entries, "entries").map((item) => {
      const entry = asObject(item, "entry");
      const proof = asObject(entry.proof, "proof");
      return {
        event: parseEvent(entry.event),
        signatures: asArray(entry.signatures, "signatures").map((s) => asText(s, "signature")),
        proof: {
          anchorId: asIndex(proof.anchorId, "proof.anchorId"),
          index: asIndex(proof.index, "proof.index"),
          path: asArray(proof.path, "proof.path").map((hash) => asHash(hash, "proof.path")),
        },
      };
    }),
  };
}
