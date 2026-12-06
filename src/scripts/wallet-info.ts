import WalletManagerEvm from "@tetherto/wdk-wallet-evm";
import { USDC_CHAINS, config } from "../config.js";
import { solanaUsdcBalance } from "../solana.js";
import { getReceiverAddress, getSolanaReceiverAddress } from "../wallet.js";

function formatUnits(value: bigint, decimals = 6): string {
  const base = 10n ** BigInt(decimals);
  const whole = value / base;
  const frac = (value % base)
    .toString()
    .padStart(decimals, "0")
    .replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : `${whole}`;
}

const address = await getReceiverAddress();
console.log("Receiver address:", address);

const baseAccount = await new WalletManagerEvm(config.SEED_PHRASE, {
  provider: config.BASE_RPC_URL,
}).getAccount();
const plasmaAccount = await new WalletManagerEvm(config.SEED_PHRASE, {
  provider: config.PLASMA_RPC_URL,
}).getAccount();

const [usdc, usdt0] = await Promise.all([
  baseAccount.getTokenBalance(config.USDC_ADDRESS).catch(() => null),
  plasmaAccount.getTokenBalance(config.USDT0_ADDRESS).catch(() => null),
]);

console.log(
  `Base   USDC:  ${usdc === null ? "(unavailable)" : formatUnits(usdc)}`,
);
console.log(
  `Plasma USDT0: ${usdt0 === null ? "(unavailable)" : formatUnits(usdt0)}`,
);

for (const chain of USDC_CHAINS) {
  const account = await new WalletManagerEvm(config.SEED_PHRASE, {
    provider: chain.rpcUrl,
  }).getAccount();
  const balance = await account
    .getTokenBalance(chain.usdcAddress)
    .catch(() => null);
  console.log(
    `${chain.name} USDC: ${balance === null ? "(unavailable)" : formatUnits(balance)}`,
  );
}

const solanaReceiver = getSolanaReceiverAddress();
if (solanaReceiver) {
  const balance = await solanaUsdcBalance(
    config.SOLANA_RPC_URL,
    solanaReceiver,
    config.SOLANA_USDC_MINT,
  ).catch(() => undefined);
  console.log("Solana receiver address:", solanaReceiver);
  console.log(
    `Solana USDC:  ${balance === undefined ? "(unavailable)" : (balance ?? "no USDC token account yet: send any amount of USDC to the address once, or payments are refused")}`,
  );
}
