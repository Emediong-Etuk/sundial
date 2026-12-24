/**
 * Deploys the contract. Shows the real cost first and sends nothing without --send.
 *
 *   npm run deploy -- testnet --send
 *   npm run deploy -- mainnet                      # cost only
 *   npm run deploy -- mainnet --send --i-approve-spending-real-money
 *
 * Reads DEPLOYER_SECRET from .env. The key is never printed.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { Address, Keypair, scValToNative } from "@stellar/stellar-sdk";
import { makeNet } from "../apps/web/lib/net";
import { build, createOp, record, root, send, uploadOp, WASM, xlm } from "./chain";

const env = new URL(".env", root);
if (existsSync(env)) process.loadEnvFile(env);
const args = process.argv.slice(2);
const name = args[0];
if (name !== "testnet" && name !== "mainnet") throw new Error("Say which network: testnet or mainnet");
if (!process.env.DEPLOYER_SECRET) throw new Error("Set DEPLOYER_SECRET in .env");

const net = makeNet(name);
const key = Keypair.fromSecret(process.env.DEPLOYER_SECRET);
const wasmHash = createHash("sha256").update(readFileSync(WASM)).digest("hex");
const file = new URL("evidence/deployment.json", root);
const saved = JSON.parse(readFileSync(file, "utf8"));
if (saved.wasmHash !== wasmHash) throw new Error(`This build is ${wasmHash}, but evidence/deployment.json expects ${saved.wasmHash}`);
if (saved[name]) throw new Error(`Already deployed to ${name}: ${saved[name].contractId}`);

const upload = await build(net, key.publicKey(), uploadOp());
console.log(`Network   ${name}\nDeployer  ${key.publicKey()}\nWasm      ${wasmHash}\nUpload    at most ${xlm(upload.fee)}`);
const go = args.includes("--send") && (name === "testnet" || args.includes("--i-approve-spending-real-money"));
if (!go) {
  console.log("The create step can only be priced once the wasm is on chain. It is usually far cheaper.\nNothing was sent.");
} else {
  record(net, "Upload contract wasm", await send(net, key, upload));
  const create = await build(net, key.publicKey(), createOp(net, key.publicKey(), wasmHash));
  console.log(`Create    at most ${xlm(create.fee)}`);
  const made = await send(net, key, create);
  record(net, "Deploy Sundial", made);
  const contractId = made.value ? String(scValToNative(made.value)) : "";
  Address.fromString(contractId);
  saved[name] = { contractId, hash: made.hash, ledger: made.ledger, time: made.time };
  writeFileSync(file, `${JSON.stringify(saved, null, 2)}\n`);
  console.log(`Contract  ${contractId}`);
}
