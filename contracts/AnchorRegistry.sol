// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import { Ownable, Ownable2Step } from "@openzeppelin/contracts/access/Ownable2Step.sol";

/// @title AnchorRegistry
/// @notice Timestamps Merkle roots over batches of signed supply chain events.
/// @dev Events stay off-chain. An anchor proves that a set of event ids existed
///      no later than its block, and that a registered participant committed to it.
///      Anchors are append-only: nobody, including the owner, can alter or remove one.
contract AnchorRegistry is Ownable2Step {
    struct Participant {
        string name;
        uint64 registeredAt;
        bool active;
    }

    struct Anchor {
        bytes32 root;
        address participant;
        uint64 timestamp;
        uint32 size;
    }

    mapping(address account => Participant) private _participants;
    Anchor[] private _anchors;

    event ParticipantRegistered(address indexed account, string name);
    event ParticipantStatusChanged(address indexed account, bool active);
    event Anchored(
        uint256 indexed anchorId,
        address indexed participant,
        bytes32 indexed root,
        uint32 size
    );

    error InvalidParticipant();
    error AlreadyRegistered(address account);
    error NotRegistered(address account);
    error NotActive(address account);
    error EmptyAnchor();
    error UnknownAnchor(uint256 anchorId);

    constructor(address initialOwner) Ownable(initialOwner) {}

    /// @notice Admits a participant. A name cannot be changed afterwards.
    function registerParticipant(address account, string calldata name) external onlyOwner {
        if (account == address(0) || bytes(name).length == 0) revert InvalidParticipant();
        if (_participants[account].registeredAt != 0) revert AlreadyRegistered(account);
        _participants[account] = Participant(name, uint64(block.timestamp), true);
        emit ParticipantRegistered(account, name);
    }

    /// @notice Suspends or reinstates a participant. Existing anchors are unaffected.
    function setParticipantActive(address account, bool active) external onlyOwner {
        Participant storage participant = _participants[account];
        if (participant.registeredAt == 0) revert NotRegistered(account);
        if (participant.active == active) return;
        participant.active = active;
        emit ParticipantStatusChanged(account, active);
    }

    /// @notice Commits to a batch of event ids.
    /// @param root Merkle root over the batch.
    /// @param size Number of leaves in the tree.
    function anchor(bytes32 root, uint32 size) external returns (uint256 anchorId) {
        if (!_participants[msg.sender].active) revert NotActive(msg.sender);
        if (root == bytes32(0) || size == 0) revert EmptyAnchor();
        anchorId = _anchors.length;
        _anchors.push(Anchor(root, msg.sender, uint64(block.timestamp), size));
        emit Anchored(anchorId, msg.sender, root, size);
    }

    function anchorCount() external view returns (uint256) {
        return _anchors.length;
    }

    function getAnchor(uint256 anchorId) public view returns (Anchor memory) {
        if (anchorId >= _anchors.length) revert UnknownAnchor(anchorId);
        return _anchors[anchorId];
    }

    /// @notice Returns an empty record for an address that was never registered.
    function getParticipant(address account) external view returns (Participant memory) {
        return _participants[account];
    }

    /// @notice Checks that an event id is the leaf at `index` of an anchored tree.
    function verify(
        uint256 anchorId,
        bytes32 eventId,
        uint256 index,
        bytes32[] calldata path
    ) external view returns (bool) {
        Anchor memory target = getAnchor(anchorId);
        uint256 size = target.size;
        if (index >= size) return false;

        // Leaves and nodes are hashed under different prefixes, so an inner node
        // can never be passed off as an event.
        bytes32 hash = keccak256(abi.encodePacked(bytes1(0x00), eventId));
        uint256 used;
        while (size > 1) {
            // The last node of an odd layer has no sibling and moves up unchanged.
            if (index % 2 == 1 || index + 1 < size) {
                if (used == path.length) return false;
                bytes32 sibling = path[used++];
                hash =
                    index % 2 == 1
                        ? keccak256(abi.encodePacked(bytes1(0x01), sibling, hash))
                        : keccak256(abi.encodePacked(bytes1(0x01), hash, sibling));
            }
            index /= 2;
            size = (size + 1) / 2;
        }
        return used == path.length && hash == target.root;
    }
}
