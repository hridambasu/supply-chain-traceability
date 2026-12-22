import type { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import { expect } from "chai";
import { type Contract, ZeroAddress, ZeroHash, id as hashText } from "ethers";
import { ethers } from "hardhat";
import { MerkleTree } from "../src";
import { expectRejection } from "./helpers";

describe("AnchorRegistry", () => {
  let owner: HardhatEthersSigner;
  let member: HardhatEthersSigner;
  let outsider: HardhatEthersSigner;
  let registry: Contract;

  const as = (signer: HardhatEthersSigner) => registry.connect(signer) as Contract;
  const call = (signer: HardhatEthersSigner, name: string, ...args: unknown[]) =>
    as(signer).getFunction(name)(...args);

  beforeEach(async () => {
    [owner, member, outsider] = (await ethers.getSigners()) as [
      HardhatEthersSigner,
      HardhatEthersSigner,
      HardhatEthersSigner,
    ];
    registry = (await ethers.deployContract("AnchorRegistry", [
      owner.address,
    ])) as unknown as Contract;
    await call(owner, "registerParticipant", member.address, "Finca Aurora");
  });

  it("lets only the owner manage participants", async () => {
    await expectRejection(
      call(outsider, "registerParticipant", outsider.address, "Me"),
      "OwnableUnauthorizedAccount",
    );
    await expectRejection(
      call(outsider, "setParticipantActive", member.address, false),
      "OwnableUnauthorizedAccount",
    );
  });

  it("rejects invalid and duplicate participants", async () => {
    await expectRejection(
      call(owner, "registerParticipant", ZeroAddress, "Nobody"),
      "InvalidParticipant",
    );
    await expectRejection(
      call(owner, "registerParticipant", outsider.address, ""),
      "InvalidParticipant",
    );
    await expectRejection(
      call(owner, "registerParticipant", member.address, "Again"),
      "AlreadyRegistered",
    );
    await expectRejection(
      call(owner, "setParticipantActive", outsider.address, true),
      "NotRegistered",
    );
  });

  it("records who anchored what, and when", async () => {
    const root = hashText("root");
    const receipt = await (await call(member, "anchor", root, 3)).wait();
    const block = await ethers.provider.getBlock(receipt.blockNumber);
    const anchor = await call(owner, "getAnchor", 0);
    expect(anchor.root).to.equal(root);
    expect(anchor.participant).to.equal(member.address);
    expect(anchor.size).to.equal(3n);
    expect(anchor.timestamp).to.equal(BigInt(block!.timestamp));
    expect(await call(owner, "anchorCount")).to.equal(1n);
  });

  it("refuses anchors from outsiders and suspended participants", async () => {
    const root = hashText("root");
    await expectRejection(call(outsider, "anchor", root, 1), "NotActive");
    await call(member, "anchor", root, 1);
    await call(owner, "setParticipantActive", member.address, false);
    await expectRejection(call(member, "anchor", root, 1), "NotActive");
    expect((await call(owner, "getAnchor", 0)).root).to.equal(root);
    await call(owner, "setParticipantActive", member.address, true);
    await call(member, "anchor", root, 1);
  });

  it("refuses empty anchors and unknown ids", async () => {
    await expectRejection(call(member, "anchor", ZeroHash, 1), "EmptyAnchor");
    await expectRejection(call(member, "anchor", hashText("root"), 0), "EmptyAnchor");
    await expectRejection(call(owner, "getAnchor", 0), "UnknownAnchor");
  });

  it("agrees with the TypeScript Merkle tree at every size", async () => {
    for (let size = 1; size <= 17; size++) {
      const tree = new MerkleTree(Array.from({ length: size }, (_, i) => hashText(`${size}/${i}`)));
      await call(member, "anchor", tree.root, size);
      const anchorId = size - 1;
      for (let i = 0; i < size; i++) {
        const path = tree.path(i);
        expect(await call(owner, "verify", anchorId, tree.ids[i], i, path)).to.equal(true);
        expect(await call(owner, "verify", anchorId, hashText("other"), i, path)).to.equal(false);
        expect(await call(owner, "verify", anchorId, tree.ids[i], i, [...path, ZeroHash])).to.equal(
          false,
        );
        expect(await call(owner, "verify", anchorId, tree.ids[i], i + size, path)).to.equal(false);
        if (path.length > 0) {
          expect(await call(owner, "verify", anchorId, tree.ids[i], i, path.slice(1))).to.equal(
            false,
          );
        }
      }
    }
  });
});
