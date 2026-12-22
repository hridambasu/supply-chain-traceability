import { type HardhatUserConfig, subtask } from "hardhat/config";
import { TASK_COMPILE_SOLIDITY_GET_SOLC_BUILD } from "hardhat/builtin-tasks/task-names";
import "@nomicfoundation/hardhat-ethers";

const SOLC_VERSION = "0.8.28";

// Compile with the solc release pinned in package-lock.json, so a build needs
// nothing beyond `npm ci`.
subtask(TASK_COMPILE_SOLIDITY_GET_SOLC_BUILD, async (args: { solcVersion: string }) => {
  if (args.solcVersion !== SOLC_VERSION) {
    throw new Error(`Unexpected solc version ${args.solcVersion}`);
  }
  const longVersion: string = require("solc").version();
  return {
    compilerPath: require.resolve("solc/soljson.js"),
    isSolcJs: true,
    version: SOLC_VERSION,
    longVersion,
  };
});

const { RPC_URL, DEPLOYER_KEY } = process.env;

const config: HardhatUserConfig = {
  solidity: {
    version: SOLC_VERSION,
    settings: { optimizer: { enabled: true, runs: 200 }, evmVersion: "cancun" },
  },
  networks: {
    localhost: { url: "http://127.0.0.1:8545" },
    ...(RPC_URL ? { remote: { url: RPC_URL, accounts: DEPLOYER_KEY ? [DEPLOYER_KEY] : [] } } : {}),
  },
};

export default config;
