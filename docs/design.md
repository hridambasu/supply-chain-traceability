# Design

## Events

There are three kinds of event.

| Event       | Effect                                                        | Signed by            |
| ----------- | ------------------------------------------------------------- | -------------------- |
| `create`    | A new lot enters the supply chain                             | The creator          |
| `transform` | Quantities of one or more lots become new lots, plus any loss | The holder           |
| `transfer`  | All that remains of a lot changes hands                       | Sender and recipient |

An event's id is its [EIP-712](https://eips.ethereum.org/EIPS/eip-712) digest. The digest covers the chain id and registry address, so an event signed for one registry means nothing to another. Signatures and Merkle leaves both commit to this id, and a lot's id is derived from the event that created it and its output position.

To sell part of a lot, first split it with a `transform` that has two outputs.

## Custody links

Each `transfer`, and each input of a `transform`, names the event that gave the actor custody of the lot. This links events into a graph in which every step commits to all the steps before it.

The link must point to the lot's latest custody event. If a holder signs two transfers of the same lot, only the first can be applied to a given ledger.

## Quantities

Quantities are whole numbers. Choose a unit small enough to avoid fractions, such as grams.

For every transformation:

```text
sum(inputs) = sum(outputs) + loss
```

All lots in a transformation share one unit. Processes that change the unit, such as bottling litres into bottles, are out of scope.

## Merkle trees

Leaves and inner nodes are hashed under different prefixes:

```text
leaf = keccak256(0x00 || eventId)
node = keccak256(0x01 || left || right)
```

- The prefixes stop an inner node from being presented as an event.
- The last node of an odd layer moves up unchanged. Pairing it with itself would let two different batches share a root.
- The tree size is stored in the anchor. The verifier uses it to work out how long a path must be, and rejects any other length.

`verifyInclusion` in TypeScript and `AnchorRegistry.verify` in Solidity follow the same steps. The tests check both on trees of 1 to 17 leaves.

## Passports

A passport holds every event a lot's current state depends on, in the order they were recorded, each with its signatures and Merkle proof. Verification replays them in an empty ledger and checks that:

1. every required party signed;
2. custody links, holders and quantities are consistent;
3. each event is included in the anchor it names;
4. the anchor was made by a party to that event, and no earlier than the event's own date;
5. everyone who signed is registered.

A passport covers one lot, so it may omit other uses of a shared input. A transfer can therefore show less remaining than the visible events account for, but never more.

Suspending a participant stops new anchors. It does not invalidate a passport that relies on earlier ones.

## Private attributes

Products and quantities are readable by anyone who receives a passport. Everything else can be kept out of it: `commitData` hashes attributes with a random salt, and only the hash goes in the event. The holder can later reveal the attributes and salt to a chosen party, who checks them with `matchesData`.
