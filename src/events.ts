import {
  type TypedDataField,
  TypedDataEncoder,
  ZeroHash,
  getAddress,
  hexlify,
  isHexString,
  randomBytes,
  recoverAddress,
  solidityPackedKeccak256,
} from "ethers";

/** Identifies the registry an event belongs to, so it cannot be replayed against another. */
export interface Domain {
  chainId: number;
  registry: string;
}

interface Common {
  /** Unix seconds, as claimed by the signer. */
  timestamp: number;
  /** Commitment to off-chain attributes, or the zero hash. See `commitData`. */
  dataHash: string;
  /** Keeps ids distinct when two events are otherwise identical. */
  salt: string;
}

/** A lot enters the supply chain. */
export interface CreateEvent extends Common {
  kind: "create";
  product: string;
  unit: string;
  quantity: bigint;
  actor: string;
}

export interface LotInput {
  lot: string;
  /** Id of the event that gave the actor custody of the lot. */
  custody: string;
  quantity: bigint;
}

export interface LotOutput {
  product: string;
  quantity: bigint;
}

/** Quantities of existing lots are processed, blended or split into new lots. */
export interface TransformEvent extends Common {
  kind: "transform";
  inputs: LotInput[];
  outputs: LotOutput[];
  unit: string;
  loss: bigint;
  actor: string;
}

/** What remains of a lot changes hands. Both parties sign. */
export interface TransferEvent extends Common {
  kind: "transfer";
  lot: string;
  /** Id of the event that gave the sender custody of the lot. */
  previous: string;
  quantity: bigint;
  from: string;
  to: string;
}

export type TraceEvent = CreateEvent | TransformEvent | TransferEvent;

export interface SignedEvent {
  event: TraceEvent;
  /** One signature per address in `signersOf(event)`, in the same order. */
  signatures: string[];
}

type Fields = Record<string, TypedDataField[]>;

const field = (type: string, name: string): TypedDataField => ({ type, name });
const COMMON = [
  field("uint64", "timestamp"),
  field("bytes32", "dataHash"),
  field("bytes32", "salt"),
];

const TYPES: Record<TraceEvent["kind"], Fields> = {
  create: {
    Create: [
      field("string", "product"),
      field("string", "unit"),
      field("uint256", "quantity"),
      field("address", "actor"),
      ...COMMON,
    ],
  },
  transform: {
    Transform: [
      field("Input[]", "inputs"),
      field("Output[]", "outputs"),
      field("string", "unit"),
      field("uint256", "loss"),
      field("address", "actor"),
      ...COMMON,
    ],
    Input: [field("bytes32", "lot"), field("bytes32", "custody"), field("uint256", "quantity")],
    Output: [field("string", "product"), field("uint256", "quantity")],
  },
  transfer: {
    Transfer: [
      field("bytes32", "lot"),
      field("bytes32", "previous"),
      field("uint256", "quantity"),
      field("address", "from"),
      field("address", "to"),
      ...COMMON,
    ],
  },
};

const typedDomain = (domain: Domain) => ({
  name: "Supply Chain Traceability",
  version: "1",
  chainId: domain.chainId,
  verifyingContract: domain.registry,
});

const message = ({ kind: _kind, ...fields }: TraceEvent): Record<string, unknown> => fields;

/** The EIP-712 digest of an event. Signatures and Merkle leaves both commit to it. */
export function eventId(domain: Domain, event: TraceEvent): string {
  return TypedDataEncoder.hash(typedDomain(domain), TYPES[event.kind], message(event));
}

/** Id of the lot an event creates at a given output position. */
export function lotId(event: string, output = 0): string {
  return solidityPackedKeccak256(["bytes32", "uint256"], [event, output]);
}

/** Ids of the events that must be known before this one can be checked. */
export function dependenciesOf(event: TraceEvent): string[] {
  switch (event.kind) {
    case "create":
      return [];
    case "transform":
      return event.inputs.map((input) => input.custody);
    case "transfer":
      return [event.previous];
  }
}

export function signersOf(event: TraceEvent): string[] {
  return event.kind === "transfer" ? [event.from, event.to] : [event.actor];
}

/** The part of an ethers signer used here. Wallets and JSON-RPC signers both satisfy it. */
export interface EventSigner {
  getAddress(): Promise<string>;
  signTypedData(
    domain: ReturnType<typeof typedDomain>,
    types: Fields,
    value: Record<string, unknown>,
  ): Promise<string>;
}

/** Signs an event with every required party. */
export async function signEvent(
  domain: Domain,
  event: TraceEvent,
  ...signers: EventSigner[]
): Promise<SignedEvent> {
  const byAddress = new Map<string, EventSigner>();
  for (const signer of signers) byAddress.set(getAddress(await signer.getAddress()), signer);
  const signatures: string[] = [];
  for (const address of signersOf(event)) {
    const signer = byAddress.get(getAddress(address));
    if (!signer) throw new Error(`Missing signer for ${address}`);
    signatures.push(
      await signer.signTypedData(typedDomain(domain), TYPES[event.kind], message(event)),
    );
  }
  return { event, signatures };
}

export function hasValidSignatures(id: string, { event, signatures }: SignedEvent): boolean {
  const signers = signersOf(event);
  if (signatures.length !== signers.length) return false;
  return signers.every((address, i) => {
    try {
      return recoverAddress(id, signatures[i]!) === getAddress(address);
    } catch {
      return false;
    }
  });
}

/** Fills in the fields most callers do not care about. */
export function common(options: Partial<Common> = {}): Common {
  return {
    timestamp: options.timestamp ?? Math.floor(Date.now() / 1000),
    dataHash: options.dataHash ?? ZeroHash,
    salt: options.salt ?? hexlify(randomBytes(32)),
  };
}

export function serializeEvent(event: TraceEvent): unknown {
  return JSON.parse(
    JSON.stringify(event, (_key, value) => (typeof value === "bigint" ? value.toString() : value)),
  );
}

/** Reads an event from untrusted JSON. Throws if any field is missing or malformed. */
export function parseEvent(value: unknown): TraceEvent {
  const raw = asObject(value, "event");
  const shared: Common = {
    timestamp: asIndex(raw.timestamp, "timestamp"),
    dataHash: asHash(raw.dataHash, "dataHash"),
    salt: asHash(raw.salt, "salt"),
  };
  switch (raw.kind) {
    case "create":
      return {
        kind: "create",
        product: asText(raw.product, "product"),
        unit: asText(raw.unit, "unit"),
        quantity: asQuantity(raw.quantity, "quantity"),
        actor: asAddress(raw.actor, "actor"),
        ...shared,
      };
    case "transform":
      return {
        kind: "transform",
        inputs: asArray(raw.inputs, "inputs").map((item) => {
          const input = asObject(item, "input");
          return {
            lot: asHash(input.lot, "input.lot"),
            custody: asHash(input.custody, "input.custody"),
            quantity: asQuantity(input.quantity, "input.quantity"),
          };
        }),
        outputs: asArray(raw.outputs, "outputs").map((item) => {
          const output = asObject(item, "output");
          return {
            product: asText(output.product, "output.product"),
            quantity: asQuantity(output.quantity, "output.quantity"),
          };
        }),
        unit: asText(raw.unit, "unit"),
        loss: asQuantity(raw.loss, "loss"),
        actor: asAddress(raw.actor, "actor"),
        ...shared,
      };
    case "transfer":
      return {
        kind: "transfer",
        lot: asHash(raw.lot, "lot"),
        previous: asHash(raw.previous, "previous"),
        quantity: asQuantity(raw.quantity, "quantity"),
        from: asAddress(raw.from, "from"),
        to: asAddress(raw.to, "to"),
        ...shared,
      };
    default:
      throw new Error("Unknown event kind");
  }
}

export function asObject(value: unknown, name: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error(`${name} must be an object`);
  }
  return value as Record<string, unknown>;
}

export function asArray(value: unknown, name: string): unknown[] {
  if (!Array.isArray(value)) throw new Error(`${name} must be an array`);
  return value;
}

export function asText(value: unknown, name: string): string {
  if (typeof value !== "string") throw new Error(`${name} must be a string`);
  return value;
}

export function asHash(value: unknown, name: string): string {
  if (!isHexString(value, 32)) throw new Error(`${name} must be a 32-byte hex string`);
  return value.toLowerCase();
}

export function asIndex(value: unknown, name: string): number {
  if (!Number.isSafeInteger(value) || (value as number) < 0) {
    throw new Error(`${name} must be a non-negative integer`);
  }
  return value as number;
}

export function asAddress(value: unknown, name: string): string {
  return getAddress(asText(value, name));
}

function asQuantity(value: unknown, name: string): bigint {
  if (typeof value !== "string" || !/^\d{1,78}$/.test(value)) {
    throw new Error(`${name} must be a decimal string`);
  }
  return BigInt(value);
}
