import { type ContractRunner, Contract } from "ethers";

export interface Anchor {
  root: string;
  participant: string;
  timestamp: number;
  size: number;
}

export interface Participant {
  name: string;
  registeredAt: number;
  active: boolean;
}

/** What a verifier needs to read from the chain. */
export interface RegistryReader {
  getAnchor(anchorId: number): Promise<Anchor>;
  getParticipant(account: string): Promise<Participant>;
}

export const REGISTRY_ABI = [
  "function anchor(bytes32 root, uint32 size) returns (uint256)",
  "function getAnchor(uint256 anchorId) view returns (tuple(bytes32 root, address participant, uint64 timestamp, uint32 size))",
  "function getParticipant(address account) view returns (tuple(string name, uint64 registeredAt, bool active))",
  "event Anchored(uint256 indexed anchorId, address indexed participant, bytes32 indexed root, uint32 size)",
] as const;

/** Reads and writes a deployed `AnchorRegistry`. */
export class OnChainRegistry implements RegistryReader {
  private readonly contract: Contract;

  constructor(address: string, runner: ContractRunner) {
    this.contract = new Contract(address, REGISTRY_ABI, runner);
  }

  async getAnchor(anchorId: number): Promise<Anchor> {
    const anchor = await this.contract.getFunction("getAnchor")(anchorId);
    return {
      root: anchor.root,
      participant: anchor.participant,
      timestamp: Number(anchor.timestamp),
      size: Number(anchor.size),
    };
  }

  async getParticipant(account: string): Promise<Participant> {
    const participant = await this.contract.getFunction("getParticipant")(account);
    return {
      name: participant.name,
      registeredAt: Number(participant.registeredAt),
      active: participant.active,
    };
  }

  /** Anchors a root and returns its id. The runner must be a participant's signer. */
  async anchor(root: string, size: number): Promise<number> {
    const transaction = await this.contract.getFunction("anchor")(root, size);
    const receipt = await transaction.wait();
    for (const log of receipt.logs) {
      const parsed = this.contract.interface.parseLog(log);
      if (parsed?.name === "Anchored") return Number(parsed.args.anchorId);
    }
    throw new Error("Transaction did not emit Anchored");
  }
}
