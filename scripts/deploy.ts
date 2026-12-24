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
import { build, buildKeepAlive, createOp, root, send, uploadOp, WASM, xlm } from "./chain";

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

const exists = (await fetch(`${net.horizonUrl}/accounts/${key.publicKey()}`)).ok;
if (!exists) console.log("The deployer has no XLM on this network yet. Pricing from another account instead.");
const upload = await build(net, exists ? key.publicKey() : net.usdcIssuer, uploadOp());
console.log(`Network   ${name}\nDeployer  ${key.publicKey()}\nWasm      ${wasmHash}\nUpload    at most ${xlm(upload.fee)}`);
const go = exists && args.includes("--send") && (name === "testnet" || args.includes("--i-approve-spending-real-money"));
if (!go) {
  console.log("The later steps can only be priced once the wasm is on chain. On mainnet, allow about 0.1 XLM to create the contract and 7 XLM to keep it stored.\nNothing was sent.");
} else {
  await send(net, key, upload, "Upload contract wasm");
  const create = await build(net, key.publicKey(), createOp(net, key.publicKey(), wasmHash));
  console.log(`Create    at most ${xlm(create.fee)}`);
  const made = await send(net, key, create, "Deploy Sundial");
  const contractId = made.value ? String(scValToNative(made.value)) : "";
  Address.fromString(contractId);
  saved[name] = { contractId, hash: made.hash, ledger: made.ledger, time: made.time };
  writeFileSync(file, `${JSON.stringify(saved, null, 2)}\n`);
  console.log(`Contract  ${contractId}`);
  const keep = await buildKeepAlive(net, key.publicKey(), contractId, wasmHash);
  console.log(`Storage   at most ${xlm(keep.fee)}`);
  await send(net, key, keep, "Prepay contract storage");
}
