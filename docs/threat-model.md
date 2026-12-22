# Threat model

## Assumptions

- The registry owner admits only real, identified companies.
- Participants keep their signing keys safe.
- The underlying chain is final and its timestamps are roughly correct.
- The verifier gets the registry address from a source they trust, not from the passport.

## What is prevented

| Attack                                        | Defence                                                      |
| --------------------------------------------- | ------------------------------------------------------------ |
| Editing a past event                          | Changes its id, which breaks its signatures and Merkle proof |
| Claiming to have received or delivered goods  | Transfers need both signatures                               |
| Creating material during processing           | Inputs must equal outputs plus loss                          |
| Backdating an event after the fact            | The anchor's block time shows when it was committed          |
| Removing a step from a passport               | Later steps refer to it, so the replay fails                 |
| Reusing an event on another chain or registry | The id covers the chain id and registry address              |
| Passing off an inner Merkle node as an event  | Leaves and nodes are hashed differently                      |

## What is not prevented

**False statements at the source.** Signatures show who made a claim, not that it is true. A company can still record goods that do not exist or attach a tag to the wrong ones. Inspections and tamper-evident labels remain necessary.

**Withheld events.** A passport is a snapshot. It cannot show that the lot was later sold on, nor that part of an upstream lot was used twice in branches the passport does not include. Someone with the complete event log can detect both by replaying it through a `Ledger`, which rejects the conflicting event.

**Late anchoring.** An event's own timestamp is claimed by its signer. The anchor proves only that the event existed by that block. A large gap between the two deserves a question.

**Collusion.** Two companies can sign a transfer that never happened.

**Metadata exposure.** Registered names, anchor times and batch sizes are public. Anyone who receives a passport sees the products, quantities and parties in it.

**Smart contract accounts.** Signatures are checked as ordinary account signatures. Contract wallets ([ERC-1271](https://eips.ethereum.org/EIPS/eip-1271)) are not supported.

## Registry owner

The owner can admit, suspend and reinstate participants. The owner cannot anchor without being registered, or alter an anchor. An owner acting in bad faith could admit fake companies, so ownership should sit with a multisig or a governance process that participants accept.
