<img src="apps/web/public/icon.svg" width="64" alt="">

# Entrambi

**Don't trust the alert. Check the money.**

A payment alert can be faked. With Entrambi, the buyer's money locks in a smart contract on Stellar, and the seller checks the lock before sending anything. It works for two people with a link, for a business through an API, and for a seller with a basic phone.

**[See a fake payment fail](https://entrambi.kingizie.tech/shop)** · [Quick start](#quick-start) · [Plug it into your system](#plug-it-into-your-system) · [How it works](#how-it-works) · [Stellar integration](#stellar-integration)

![An order in the demo shop: three fake alerts say it was paid, and the check on Stellar says no money is locked](docs/shop.png)

## The problem

A buyer shows a payment alert, takes the goods and leaves. The alert was fake.

- **Lagos, 2025:** in a survey of 330 market traders, 52% had received a fake alert and 27% had lost money to a fraudulent digital payment. ([Punch](https://punchng.com/how-fake-alerts-network-glitches-undermine-digital-trust-in-lagos-markets/))
- **Nasarawa, reported in 2022:** a livestock seller described losing ₦1.5 million in cows and goats to a fake alert. They found out at the bank. ([Daily Trust](https://dailytrust.com/how-fraudsters-use-fake-alert-to-buy-n1-5m-cows-goats-from-us/))

An alert is only a message, and anyone can send a message.

## The solution

Entrambi replaces the message with a question that the seller can ask at any time: is the money there?

| Status | What it means | Send the goods | Hand them over |
|---|---|---|---|
| `waiting` | Nobody has locked any money | No | No |
| `locked` | The full price is in the contract | Yes | No |
| `paid` | The buyer looked at the goods and released the money | Yes | Yes |
| `returned` | The deadline passed and the money went back to the buyer | No | No |

The buyer looks at the goods, releases the money, then takes them. The seller or courier waits for `paid`.

Nobody can take locked money early, and that includes Entrambi. The contract has no admin and no upgrade function.

## Quick start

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
| http://localhost:8080/shop | Send a shop a fake alert, pay for real, then run an attack from our own server |
| http://localhost:8080/new | Create a payment link, and open it in a private window as the buyer |
| http://localhost:8080/app | Sell maize from a phone with no internet |

To watch a full sale in the terminal instead, run `pnpm demo`. In about three minutes it deploys a fresh contract, plays two deals and four theft attempts, and prints a link to every transaction. `pnpm demo:offline` replays a saved run without a network connection.

## Plug it into your system

Two requests are enough. At checkout, ask for the payment:

```sh
curl https://entrambi.kingizie.tech/v1/payments \
  -H "content-type: application/json" \
  -d '{"amount": 45000, "for": "Running shoes, size 42"}'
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
| `amount` | Whole naira, from 1 to 10,000,000 |
| `for` | What is being sold, in 80 characters or fewer. Anyone with the link can read it |
| `deliver_by` | Optional date, up to 27 days ahead. The default is 7 days. Money that was not released can go back to the buyer 48 hours after this day ends |

Check only payment IDs that your own system created. A payment that a buyer sends you may be real and still not be yours.

The full answer also has the contract, the deal number, the buyer's wallet and a link to each transaction, so you can check Stellar without us. The API works from any website and needs no key on testnet. If Stellar cannot be reached, the status is `unknown` and both answers are `false`. A request does not name a payout account yet: on testnet, every payment goes to one practice account.

## How it works

```mermaid
sequenceDiagram
    participant S as Seller
    participant E as Entrambi
    participant C as Stellar contract
    participant B as Buyer's device
    S->>E: 45,000 naira for running shoes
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

**The buyer's key stays on the buyer's device.** The browser makes the key, rebuilds each approval from what the page shows, and refuses to sign anything different. Our server receives a signed approval for one exact step. Before the lock, the buyer trusts Entrambi to name the right payout account. After the lock, nobody can change it.

**A basic phone gets the same protection.** In the farmer example, the seller describes the deal by voice or through a dial menu, and hears "The money is locked. You can load." The trader enters the deal separately, and code compares both versions before any money moves. `gpt-oss-120b` on Amazon Bedrock turns the farmer's sentence into deal terms. It never decides a match, a status or a payment.

**It works on a real phone.** On 28 December 2026 we called our own mobile phone in Nigeria through Twilio. Our builder answered and described the sale out loud, and that call became [a deal on Stellar](https://stellar.expert/explorer/testnet/tx/8847fa6aa13393eba97c1a23e9c6c2b2f7573b260cfb1bc1af8e5174fc680143). We then played the trader in the app with a test key: [money locked](https://stellar.expert/explorer/testnet/tx/e3875ccd4d7a9ed4b6d7789b625dddf4f0b385f6f2790ddc0bf03580d81d5ca3), [our server refused](https://stellar.expert/explorer/testnet/tx/60abadbc3f0f3b0a3f1f6f3ac62f16c2a643abae0ac428bb083b67cfd5500f58), [farmer paid](https://stellar.expert/explorer/testnet/tx/05fe5749c7db533058afb50b8f164091381c2c0b8940368d29690a6d77ce3cc6). On a real call, Twilio turns speech into text and Bedrock reads it. Bedrock may keep flagged requests for up to 30 days.

## Stellar integration

| Feature | What it does here | See it |
|---|---|---|
| Soroban contract | Holds the money and enforces the rules | [Money locked](https://stellar.expert/explorer/testnet/tx/aa760b839c25f78138242a2a1837598720b697f3525e3e5c5e1abde922ca2285), [our server refused](https://stellar.expert/explorer/testnet/tx/6d614c98d9edb23ee1e52799206df855d4c7bac7080a113b86c9127263b9d979) |
| Named buyer | Only the named wallet can lock a deal | [Stranger refused](https://stellar.expert/explorer/testnet/tx/6adae5fde7eab9dc1631a3591737177a180a06b19c8c537af9ae9735248142df) |
| Muxed addresses | One payout account serves many sellers, so no seller needs a wallet | [Release to a seller's number](https://stellar.expert/explorer/testnet/tx/94a389c827441aae1561fe62d9c8eec767b36addc77fdc131a47ab97fbcf7f41) |
| Contract events | A release on Stellar makes the farmer's phone ring | Step 5 of `pnpm demo` |
| Immutable issuer | The test naira can never be frozen or clawed back | [Issuer setting](https://stellar.expert/explorer/testnet/tx/99163729dc114ae415d7af6318bd2481935738c6ce7aacf1384fd37f8ef22ec7) |
| Sponsored fees | Entrambi pays the network fee for every lock and release | Every sale |
| Passkey smart account | In the farmer example, the trader can approve with a fingerprint or face, through [Smart Account Kit](https://github.com/stellar/smart-account-kit) | `/app` |

These transactions belong to contract [`CD6DZ3KY…OSWX2CAM`](https://stellar.expert/explorer/testnet/contract/CD6DZ3KY45BYJZA75DDLOTSGYDIWOJOFEQV334IEJKFDLVOROSWX2CAM), from a run of `pnpm demo`. The code hash that every sale uses is in [`deployments/testnet.json`](deployments/testnet.json).

## Tests

```sh
pnpm test
pnpm typecheck
cd contracts/entrambi && cargo test   # Rust 1.91 or newer
```

The suites cover theft by our own server, an approval that was changed on the way, a stranger with the right deal values, double release, early refund, dropped calls and an unreachable network.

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

Entrambi is a testnet release. The naira is a test token, the bank payout is simulated, and the farmer's phone on the public page is drawn on screen. The real phone line is a Twilio trial that calls only our own number, and a release does not ring it yet. Entrambi protects payments made through it, and cannot check an ordinary bank transfer. Passkeys have been tested with a simulated authenticator. The contract and Smart Account Kit have not been audited. Going live needs a licensed payment partner to hold naira and confirm each seller's payout account, API keys for businesses, a phone line, and an audit.

## License

[MIT](LICENSE)
