import {
  hexlify,
  isHexString,
  randomBytes,
  solidityPackedKeccak256,
  toUtf8Bytes,
  keccak256,
} from "ethers";

export type Attributes = Record<string, string>;

/** Attributes in a fixed key order, so equal content always hashes the same. */
function canonicalize(attributes: Attributes): string {
  return JSON.stringify(
    Object.entries(attributes).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  );
}

function commitment(attributes: Attributes, salt: string): string {
  return solidityPackedKeccak256(
    ["bytes32", "bytes32"],
    [salt, keccak256(toUtf8Bytes(canonicalize(attributes)))],
  );
}

/**
 * Commits to private attributes such as a certificate number or a price. Put
 * `dataHash` in an event, and share the attributes and salt only with parties
 * allowed to see them. The salt stops others from guessing the content.
 */
export function commitData(
  attributes: Attributes,
  salt = hexlify(randomBytes(32)),
): { dataHash: string; salt: string } {
  return { dataHash: commitment(attributes, salt), salt };
}

export function matchesData(dataHash: string, attributes: Attributes, salt: string): boolean {
  return isHexString(salt, 32) && commitment(attributes, salt) === dataHash.toLowerCase();
}
