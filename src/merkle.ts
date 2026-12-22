import { concat, keccak256 } from "ethers";

const LEAF_PREFIX = "0x00";
const NODE_PREFIX = "0x01";

const hashLeaf = (id: string) => keccak256(concat([LEAF_PREFIX, id]));
const hashNode = (left: string, right: string) => keccak256(concat([NODE_PREFIX, left, right]));

/**
 * Merkle tree over event ids. Leaves keep their order, and the last node of an
 * odd layer moves up unchanged instead of being paired with itself. Duplicating
 * it would let two different batches share a root.
 */
export class MerkleTree {
  private readonly layers: string[][];

  constructor(readonly ids: readonly string[]) {
    if (ids.length === 0) throw new Error("A Merkle tree needs at least one leaf");
    let layer = ids.map(hashLeaf);
    this.layers = [layer];
    while (layer.length > 1) {
      const next: string[] = [];
      for (let i = 0; i < layer.length; i += 2) {
        const right = layer[i + 1];
        next.push(right === undefined ? layer[i]! : hashNode(layer[i]!, right));
      }
      this.layers.push(next);
      layer = next;
    }
  }

  get root(): string {
    return this.layers.at(-1)![0]!;
  }

  get size(): number {
    return this.ids.length;
  }

  /** Sibling hashes from leaf to root. */
  path(index: number): string[] {
    if (!Number.isInteger(index) || index < 0 || index >= this.size) {
      throw new RangeError(`No leaf at index ${index}`);
    }
    const path: string[] = [];
    for (const layer of this.layers.slice(0, -1)) {
      const sibling = layer[index ^ 1];
      if (sibling !== undefined) path.push(sibling);
      index >>= 1;
    }
    return path;
  }
}

/** Mirrors `AnchorRegistry.verify`. */
export function verifyInclusion(
  root: string,
  size: number,
  id: string,
  index: number,
  path: readonly string[],
): boolean {
  if (!Number.isInteger(index) || index < 0 || index >= size) return false;
  let hash = hashLeaf(id);
  let used = 0;
  while (size > 1) {
    if (index % 2 === 1 || index + 1 < size) {
      const sibling = path[used++];
      if (sibling === undefined) return false;
      hash = index % 2 === 1 ? hashNode(sibling, hash) : hashNode(hash, sibling);
    }
    index = Math.floor(index / 2);
    size = Math.ceil(size / 2);
  }
  return used === path.length && hash === root.toLowerCase();
}
