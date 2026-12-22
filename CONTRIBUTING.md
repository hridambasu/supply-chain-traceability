# Contributing

Issues and pull requests are welcome. For a larger change, open an issue first so the approach can be agreed.

```sh
npm ci
npm run compile
npm run typecheck
npm run format:check
npm test
```

CI runs the same checks. Please add a test for any change in behaviour. A change to Merkle hashing must be made in both `src/merkle.ts` and `contracts/AnchorRegistry.sol`.
