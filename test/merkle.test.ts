import { expect } from "chai";
import { id as hashText } from "ethers";
import { MerkleTree, verifyInclusion } from "../src";

const ids = (count: number) => Array.from({ length: count }, (_, i) => hashText(`event ${i}`));

describe("MerkleTree", () => {
  it("proves every leaf at every size", () => {
    for (let size = 1; size <= 33; size++) {
      const tree = new MerkleTree(ids(size));
      tree.ids.forEach((id, i) => {
        expect(verifyInclusion(tree.root, size, id, i, tree.path(i)), `${i} of ${size}`).to.equal(
          true,
        );
      });
    }
  });

  it("rejects the wrong leaf, index, size and path", () => {
    const tree = new MerkleTree(ids(7));
    const id = tree.ids[2]!;
    const path = tree.path(2);
    expect(verifyInclusion(tree.root, 7, tree.ids[3]!, 2, path)).to.equal(false);
    expect(verifyInclusion(tree.root, 7, id, 3, path)).to.equal(false);
    expect(verifyInclusion(tree.root, 7, id, 7, path)).to.equal(false);
    expect(verifyInclusion(tree.root, 7, id, -1, path)).to.equal(false);
    expect(verifyInclusion(tree.root, 3, id, 2, path)).to.equal(false);
    expect(verifyInclusion(tree.root, 7, id, 2, path.slice(1))).to.equal(false);
    expect(verifyInclusion(tree.root, 7, id, 2, [...path, id])).to.equal(false);
  });

  it("gives a batch with a repeated last event a different root", () => {
    const [a, b, c] = ids(3) as [string, string, string];
    expect(new MerkleTree([a, b, c]).root).not.to.equal(new MerkleTree([a, b, c, c]).root);
  });

  it("refuses an empty batch and an unknown index", () => {
    expect(() => new MerkleTree([])).to.throw("at least one leaf");
    expect(() => new MerkleTree(ids(2)).path(2)).to.throw(RangeError);
  });
});
