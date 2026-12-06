import { createHmac, createPrivateKey, createPublicKey } from "node:crypto";
import { mnemonicToSeedSync } from "bip39";

const HARDENED = 0x80000000;
const BASE58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
/** The fixed start of an ed25519 private key in PKCS#8 form. */
const PKCS8_ED25519 = Buffer.from("302e020100300506032b657004220420", "hex");

/** SLIP-0010 private key for ed25519, where every step is hardened. */
function slip10Ed25519(seed: Uint8Array, path: number[]): Buffer {
  let digest = createHmac("sha512", "ed25519 seed").update(seed).digest();
  for (const index of path) {
    const data = Buffer.alloc(37);
    digest.copy(data, 1, 0, 32);
    data.writeUInt32BE(index + HARDENED, 33);
    digest = createHmac("sha512", digest.subarray(32)).update(data).digest();
  }
  return digest.subarray(0, 32);
}

export function base58(bytes: Uint8Array): string {
  let value = 0n;
  for (const byte of bytes) value = value * 256n + BigInt(byte);
  let text = "";
  for (; value > 0n; value /= 58n) text = BASE58[Number(value % 58n)] + text;
  for (const byte of bytes) {
    if (byte !== 0) break;
    text = `1${text}`;
  }
  return text;
}

/**
 * The Solana address for a seed phrase, at m/44'/501'/0'/0': the path
 * Phantom, Solflare and Tether WDK use, so the same phrase opens the same
 * account in those wallets. Only the address is worked out here; the server
 * receives payments and never signs on Solana.
 */
export function solanaAddress(seedPhrase: string): string {
  const privateKey = slip10Ed25519(
    mnemonicToSeedSync(seedPhrase),
    [44, 501, 0, 0],
  );
  const publicKey = createPublicKey(
    createPrivateKey({
      key: Buffer.concat([PKCS8_ED25519, privateKey]),
      format: "der",
      type: "pkcs8",
    }),
  ).export({ format: "der", type: "spki" });
  privateKey.fill(0);
  // The last 32 bytes of the SPKI form are the raw public key.
  return base58(publicKey.subarray(publicKey.length - 32));
}

/**
 * How many USDC it holds, or null when the address has no USDC token account
 * yet. A payment to an address without one is refused by the facilitator, so
 * the server warns about it at startup.
 */
export async function solanaUsdcBalance(
  rpcUrl: string,
  owner: string,
  mint: string,
): Promise<string | null> {
  const response = await fetch(rpcUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "getTokenAccountsByOwner",
      params: [owner, { mint }, { encoding: "jsonParsed" }],
    }),
    signal: AbortSignal.timeout(10_000),
  });
  const body = (await response.json()) as {
    result?: {
      value?: {
        account: {
          data: {
            parsed: { info: { tokenAmount: { uiAmountString: string } } };
          };
        };
      }[];
    };
    error?: { message?: string };
  };
  if (!body.result?.value) {
    throw new Error(body.error?.message ?? `HTTP ${response.status}`);
  }
  const account = body.result.value[0];
  return account
    ? account.account.data.parsed.info.tokenAmount.uiAmountString
    : null;
}
