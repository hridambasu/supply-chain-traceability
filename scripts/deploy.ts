import { ethers, network } from "hardhat";

async function main(): Promise<void> {
  const [deployer] = await ethers.getSigners();
  if (!deployer) throw new Error("No deployer account. Set DEPLOYER_KEY.");
  const owner = process.env.REGISTRY_OWNER ?? deployer.address;
  const registry = await ethers.deployContract("AnchorRegistry", [owner]);
  await registry.waitForDeployment();
  console.log(`AnchorRegistry on ${network.name}: ${await registry.getAddress()} (owner ${owner})`);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
