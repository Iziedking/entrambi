<img src="apps/web/public/icon.svg" width="64" alt="">

# Entrambi

**Get paid by people you have never met.**

Entrambi secures a payment between two people who have no reason to trust each other yet. The buyer pays once, the money locks in a smart contract on Stellar, and the seller sees that it is there before anything leaves. When the buyer has seen the goods, one tap pays the seller.

- **A business** adds one API call to its checkout and knows whether an order is paid.
- **Anyone** can send a payment link that pays into a bank account. Neither side needs to know about crypto or wallets.
- **A farmer with no internet** makes the deal in a phone call and links a bank account on the same call.
- **A buyer who already uses crypto** pays in USDC from Stellar or from another chain, and everything settles on Stellar.

**[See a fake payment fail](https://entrambi.kingizie.tech/shop)** · [Watch the demo (2:24)](https://youtu.be/KJM2VGcP0lI) · [How to run](#how-to-run) · [Pay from another chain](#pay-from-another-chain) · [Plug it into your system](#plug-it-into-your-system) · [Stellar integration](#stellar-integration)

![An order in the demo shop: a fake alert says it was paid, and the check on Stellar says no money is locked](docs/shop.png)

## The problem

People are scammed by payments that never came. Businesses lose stock to fake alerts. Many small farmers sell only to buyers nearby, because a stranger far away may never pay. In each case the goods leave on the strength of a message.

- **Lagos, 2025:** in a survey of 330 market traders, 52% had received a fake alert and 27% had lost money to a fraudulent digital payment. ([Punch](https://punchng.com/how-fake-alerts-network-glitches-undermine-digital-trust-in-lagos-markets/))
- **Nasarawa, reported in 2022:** a livestock seller described losing ₦1.5 million in cows and goats to a fake alert. They found out at the bank. ([Daily Trust](https://dailytrust.com/how-fraudsters-use-fake-alert-to-buy-n1-5m-cows-goats-from-us/))

## The solution

Don't trust the alert. Check the money. The seller can ask one question at any time: is the money there?

| Status | What it means | Send the goods | Hand them over |
|---|---|---|---|
| `waiting` | Nobody has locked any money | No | No |
| `locked` | The full price is in the contract | Yes | No |
| `paid` | The buyer looked at the goods and released the money | Yes | Yes |
| `returned` | The deadline passed and the money went back to the buyer | No | No |

The buyer looks at the goods, releases the money, then takes them. The seller or courier waits for `paid`.

Nobody can take locked money early, and that includes Entrambi. The contract has no admin and no upgrade function.

## How to run

Requires [Node.js 24](https://nodejs.org) and pnpm 12. No API keys, accounts or wallet.

```sh
git clone https://github.com/Iziedking/entrambi.git
cd entrambi
npm install -g pnpm@12.30.1
pnpm install
pnpm web
```

Wait for `Ready`. The first start takes about a minute while it creates test accounts on Stellar testnet. Then open:

| Page | What to do there |
|---|---|
| http://localhost:8080/shop | Send a shop a fake alert, pay in test naira, in test USDC or from another chain, then run an attack from our own server |
| http://localhost:8080/new | Create a payment link that pays a bank account or a Stellar wallet, and open it in a private window as the buyer |
| http://localhost:8080/app | Sell maize from a phone with no internet |

### Pay with test USDC

Choose **Test USDC** in the demo shop or on a new payment link. This is [Circle's USDC on Stellar testnet](https://developers.circle.com/stablecoins/quickstarts/setup-usdc-trustline-stellar), and it has no value.

- **Buyer:** use the practice wallet that the page makes, or your own [Varial](https://chromewebstore.google.com/detail/freighter/bcacfldlkkdogcmkkibnjlakofdplcbk) wallet (once called Freighter) set to Testnet. A wallet that is short of test USDC gets what it needs, so nobody has to visit a faucet.
- **Seller:** choose a bank account, which is simulated, or your own Stellar address. The contract pays that address directly, and it must already accept test USDC.

### Pay from another chain

Choose **Pay from another chain** on a USDC payment. The buyer pays once on Arc, Base, Arbitrum or Ethereum, all test networks. [Circle's CCTP](https://developers.circle.com/cctp/references/stellar) destroys the USDC there and makes the same amount on Stellar, and it locks for the seller as soon as it arrives.

- **No wallet:** press **Pay from the practice wallet on Arc**. The payment is real on both test networks, and takes about 30 seconds.
- **Your own wallet:** use a browser wallet such as MetaMask, with free test USDC from [Circle's faucet](https://faucet.circle.com). A new wallet confirms twice: once to allow the amount, and once to pay.

The payment names one Stellar wallet, whose key is in the buyer's browser. Our server only carries Circle's signed message to Stellar, so it cannot send the money anywhere else. We have paid this way from Arc. On Base, Arbitrum and Ethereum we have only checked, without sending, that the networks accept the payment.

To watch a full sale in the terminal instead, run `pnpm demo`. In about three minutes it deploys a fresh contract, plays two deals and four theft attempts, and prints a link to every transaction. `pnpm demo:offline` replays a saved run without a network connection.

## Plug it into your system

Two requests are enough. At checkout, ask for the payment:

```sh
curl https://entrambi.kingizie.tech/v1/payments \
  -H "content-type: application/json" \
  -d '{"amount": 27000, "for": "Running shoes, size 42"}'
```

Send the buyer to the `pay_url` in the answer. Before you send the goods, ask if the money is there:

```sh
curl https://entrambi.kingizie.tech/v1/payments/<id>
```

```json
{
  "status": "locked",
  "safe_to_send": true,
  "safe_to_hand_over": false,
  "message": "The money is locked. You can send the goods. Do not hand them over until this says paid."
}
```

| Field in the request | Meaning |
|---|---|
| `amount` | A whole number, from 1 to 10,000,000 naira or 1 to 100 USDC |
| `currency` | Optional. `NGN` for test naira, which is the default, or `USDC` for test USDC |
| `bank_account` | Optional. The seller's account at the simulated bank: seven zeros and any three digits. Never send a real one |
| `pay_to` | Optional, for USDC. The Stellar account that a release pays, in place of a bank account |
| `for` | What is being sold, in 80 characters or fewer. Anyone with the link can read it |
| `deliver_by` | Optional date, up to 27 days ahead. The default is 7 days. Money that was not released can go back to the buyer 48 hours after this day ends |

Check only payment IDs that your own system created. A payment that a buyer sends you may be real and still not be yours.

The full answer also has the contract, the deal number, the buyer's wallet and a link to each transaction, so you can check Stellar without us. The API works from any website and needs no key on testnet. If Stellar cannot be reached, the status is `unknown` and both answers are `false`. Without `bank_account` or `pay_to`, a payment goes to our practice seller.

## How it works

```mermaid
sequenceDiagram
    participant S as Seller
    participant E as Entrambi
    participant C as Stellar contract
    participant B as Buyer's device
    S->>E: 27,000 naira for running shoes
    E->>C: Record the request
    E-->>S: Payment link
    S->>B: Share the link
    B->>C: Lock the full amount
    S->>E: Is the money there?
    E->>C: Read the deal
    E-->>S: Locked. Safe to send.
    B->>C: Goods checked. Release.
    E-->>S: Paid. Safe to hand over.
```

**Every status comes from the contract.** Entrambi reads the deal from Stellar when someone asks. It does not answer from its own database.

**The buyer's key stays on the buyer's device.** The browser makes the key, rebuilds each approval from what the page shows, and refuses to sign anything different. Our server receives a signed approval for one exact step. It also checks that a naira price never becomes a USDC payment. Before the lock, the buyer trusts Entrambi to name the right payout account. After the lock, nobody can change it.

**A basic phone gets the same protection.** In the farmer example, the seller describes the deal by voice or through a dial menu, and hears "The money is locked. You can load." The trader enters the deal separately, and code compares both versions before any money moves. `gpt-oss-120b` on Amazon Bedrock turns the farmer's sentence into deal terms. It never decides a match, a status or a payment.

**It works on a real phone.** On 28 December 2026 we called our own mobile phone in Nigeria through Twilio. Our builder answered and described the sale out loud, and that call became [a deal on Stellar](https://stellar.expert/explorer/testnet/tx/8847fa6aa13393eba97c1a23e9c6c2b2f7573b260cfb1bc1af8e5174fc680143). We then played the trader in the app with a test key: [money locked](https://stellar.expert/explorer/testnet/tx/e3875ccd4d7a9ed4b6d7789b625dddf4f0b385f6f2790ddc0bf03580d81d5ca3), [our server refused](https://stellar.expert/explorer/testnet/tx/60abadbc3f0f3b0a3f1f6f3ac62f16c2a643abae0ac428bb083b67cfd5500f58), [farmer paid](https://stellar.expert/explorer/testnet/tx/05fe5749c7db533058afb50b8f164091381c2c0b8940368d29690a6d77ce3cc6). On a real call, Twilio turns speech into text and Bedrock reads it. Bedrock may keep flagged requests for up to 30 days.

## Stellar integration

| Feature | What it does here | See it |
|---|---|---|
| Soroban contract | Holds the money and enforces the rules | [Money locked](https://stellar.expert/explorer/testnet/tx/aa760b839c25f78138242a2a1837598720b697f3525e3e5c5e1abde922ca2285), [our server refused](https://stellar.expert/explorer/testnet/tx/6d614c98d9edb23ee1e52799206df855d4c7bac7080a113b86c9127263b9d979) |
| Circle's test USDC | A second copy of the same contract holds USDC and pays the seller's own account | [30 USDC locked](https://stellar.expert/explorer/testnet/tx/36db7958a5e11a7b5540bfee74298715cfb70d01fba8f1e6a1e0392d371e764f), [our server refused](https://stellar.expert/explorer/testnet/tx/43a0bc6ae2bf308a199d262ade1302ec1dd886d2219a8d3a0bf5fc25943593d6), [released](https://stellar.expert/explorer/testnet/tx/4b9d9ae10e976b39958958ada07df5404da143c66a1b4a4b39bfc6e5f852949c) |
| Circle's CCTP | Brings a payment from another chain to the buyer's Stellar wallet, where it locks | [Paid on Arc](https://explorer.testnet.arc.io/tx/0xaf55e9bc6e74ca2b855a59b878818da6468ff91742400394cc618470e91d68ed), [arrived on Stellar](https://stellar.expert/explorer/testnet/tx/b53e9f2ab3180c308862eb9e39db9021f06233f6e2bea7260e73e913a95b1278), [locked](https://stellar.expert/explorer/testnet/tx/30620a77faf9bd1bf83dc4818bf356fe77647d7e13bea416cbe8989f1447af47) |
| Path payment | Buys a visitor's test USDC with free test XLM on Stellar's own exchange | Every new USDC wallet |
| Own wallet | The buyer approves in Varial through its contract signing API | USDC payment pages |
| Named buyer | Only the named wallet can lock a deal | [Stranger refused](https://stellar.expert/explorer/testnet/tx/6adae5fde7eab9dc1631a3591737177a180a06b19c8c537af9ae9735248142df) |
| Muxed addresses | One payout account serves many sellers, so no seller needs a wallet | [Release to a seller's number](https://stellar.expert/explorer/testnet/tx/94a389c827441aae1561fe62d9c8eec767b36addc77fdc131a47ab97fbcf7f41) |
| Contract events | A release on Stellar makes the farmer's phone ring | Step 5 of `pnpm demo` |
| Immutable issuer | The test naira can never be frozen or clawed back. Circle can freeze an account that holds its USDC | [Issuer setting](https://stellar.expert/explorer/testnet/tx/99163729dc114ae415d7af6318bd2481935738c6ce7aacf1384fd37f8ef22ec7) |
| Sponsored fees | Entrambi pays the network fee for every lock and release | Every sale |
| Passkey smart account | In the farmer example, the trader can approve with a fingerprint or face, through [Smart Account Kit](https://github.com/stellar/smart-account-kit) | `/app` |

The naira transactions belong to contract [`CD6DZ3KY…OSWX2CAM`](https://stellar.expert/explorer/testnet/contract/CD6DZ3KY45BYJZA75DDLOTSGYDIWOJOFEQV334IEJKFDLVOROSWX2CAM), from a run of `pnpm demo`. The code hash that every sale uses is in [`deployments/testnet.json`](deployments/testnet.json).

## Tests

```sh
pnpm test
pnpm typecheck
cd contracts/entrambi && cargo test   # Rust 1.91 or newer
```

The suites cover theft by our own server, an approval that was changed on the way, a payment from another chain that names another wallet, a stranger with the right deal values, double release, early refund, dropped calls and an unreachable network.

## Project structure

| Path | Contents |
|---|---|
| `contracts/entrambi` | Soroban contract, in Rust |
| `packages/core` | Deal terms, approvals, status answers, call and dial flows, Stellar client |
| `packages/testnet` | Test accounts, test naira and attack scenarios |
| `apps/web` | Payment API, demo shop, payment links and the farmer example |
| `scripts` | Command-line demo |
| `deployments` | Testnet contract and code hash |

## Configuration

Everything above runs with no configuration. In the farmer example, the sentences use saved AI answers. To process any sentence live, set `AI=bedrock` and sign in to an AWS account with access to the model. [`.env.example`](.env.example) lists every option, including a phone line through Twilio.

## Status

Entrambi is a testnet release. The naira and the USDC are test tokens, the bank is simulated, and the farmer's phone on the public page is drawn on screen. The real phone line is a Twilio trial that calls only our own number, and a release does not ring it yet. Entrambi protects payments made through it, and cannot check an ordinary bank transfer. Passkeys have been tested with a simulated authenticator, and the Varial and MetaMask wallets with stand-ins that speak their messages. The contract and Smart Account Kit have not been audited.

Before mainnet, in this order:

1. A full security audit of the contract and the payment pages.
2. Licensed payment partners that hold naira, pay out to banks and confirm each seller's account.
3. API keys and support for businesses.
4. A public phone line with a local operator.

## License

[MIT](LICENSE)
