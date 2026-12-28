<img src="apps/web/public/icon.svg" width="64" alt="">

# Entrambi

**Know the buyer's money is real before you load the truck.**

A payment alert can be faked. A lock on Stellar cannot. Entrambi locks a trader's payment in a smart contract before the harvest leaves the farm, and lets the farmer check it by dialling or calling, with no app, no internet and no wallet.

**[Open the live app](https://entrambi.kingizie.tech)** · [Quick start](#quick-start) · [How it works](#how-it-works) · [Stellar integration](#stellar-integration)

![The farmer's phone says the money is locked, while Stellar refuses four attempts by our own server to take it](docs/app.png)

## The problem

A buyer shows a payment alert, loads the goods and drives away. The alert was fake.

- **Lagos, 2025:** in a survey of 330 market traders, 52% had received a fake alert and 27% had lost money to a fraudulent digital payment. ([Punch](https://punchng.com/how-fake-alerts-network-glitches-undermine-digital-trust-in-lagos-markets/))
- **Nasarawa, 2022:** a livestock seller described losing ₦1.5 million in cows and goats to a fake alert. They found out at the bank. ([Daily Trust](https://dailytrust.com/how-fraudsters-use-fake-alert-to-buy-n1-5m-cows-goats-from-us/))

The usual advice is to check a banking app. That does not help a farmer with a basic phone, which is what half of 296 Nigerian maize farmers used in one survey. ([60 Decibels](https://60decibels.com/insights/babban-gona/))

## The solution

The farmer stops relying on the buyer's screen and asks Stellar instead.

| | |
|---|---|
| **Farmer** | Dials or calls, and hears "The money is locked. You can load." |
| **Trader** | Pays from a web app, inspects the goods, then releases the money. If nothing is delivered, the money comes back. |
| **Entrambi** | Cannot take, redirect or refund locked money early. The contract has no admin and no upgrade function. |

## Quick start

Requires [Node.js 24](https://nodejs.org) and pnpm 12. No API keys, accounts or wallet.

```sh
git clone https://github.com/Iziedking/entrambi.git
cd entrambi
npm install -g pnpm@12.30.1
pnpm install
```

### Run the app

```sh
pnpm web
```

Open http://localhost:8080/app when the terminal says `Ready`. The first start takes about a minute while it creates test accounts. The farmer's phone and the trader's app sit side by side, and the next step is always marked.

### Watch a full sale in the terminal

```sh
pnpm demo
```

In about three minutes this deploys a fresh contract to Stellar testnet and plays two deals, with a link to every transaction:

1. The farmer checks before any money is locked and hears "No money yet. Do not load."
2. The trader gives a different price. Nothing can lock.
3. The prices match and ₦500,000 locks. The farmer hears "You can load."
4. Our own server tries four ways to take the money. Stellar refuses all four.
5. The trader releases the money and the farmer's phone rings: "Paid. You can unload."
6. A second deal is never delivered, and the money returns to the trader.

`pnpm demo:offline` replays a saved run without a network connection.

## How it works

```mermaid
sequenceDiagram
    participant F as Farmer's phone
    participant E as Entrambi
    participant S as Stellar contract
    participant T as Trader's app
    F->>E: Ten bags of maize, 50,000 naira each
    E->>S: Record the deal
    T->>E: Enter the same deal
    Note over E: Both versions must match
    T->>S: Lock the full amount
    F->>E: Is the money there?
    E->>S: Read the deal
    E-->>F: The money is locked. You can load.
    T->>S: Goods checked. Release.
    S-->>E: Released event
    E-->>F: Phone rings: Paid. You can unload.
```

**Both sides state the deal.** The trader enters it without seeing the farmer's version. Code compares the produce, quantity, unit, price and delivery day, so a misheard or changed price stops the deal before any money moves.

**Every status comes from the contract.** The answer is read from Stellar at that moment, not from our database. If Stellar cannot be reached, the farmer hears "I cannot check right now. Do not load."

**AI only listens.** `gpt-oss-120b` on Amazon Bedrock turns one spoken sentence into five deal terms. Code checks each term against the words that were said and asks again when something is unclear. The AI never decides a match, a status or a payment. The dial menu does the same job without AI.

## Stellar integration

| Feature | What it does here | See it |
|---|---|---|
| Soroban contract | Holds the money and enforces the rules | [Money locked](https://stellar.expert/explorer/testnet/tx/aa760b839c25f78138242a2a1837598720b697f3525e3e5c5e1abde922ca2285), [our server refused](https://stellar.expert/explorer/testnet/tx/6d614c98d9edb23ee1e52799206df855d4c7bac7080a113b86c9127263b9d979) |
| Named buyer | Only the matched trader's wallet can lock a deal | [Stranger refused](https://stellar.expert/explorer/testnet/tx/6adae5fde7eab9dc1631a3591737177a180a06b19c8c537af9ae9735248142df) |
| Muxed addresses | One payout account serves many farmers, so no farmer needs a wallet | [Release to a farmer's number](https://stellar.expert/explorer/testnet/tx/94a389c827441aae1561fe62d9c8eec767b36addc77fdc131a47ab97fbcf7f41) |
| Contract events | A release on Stellar makes the farmer's phone ring | Step 5 of `pnpm demo` |
| Immutable issuer | The test naira can never be frozen or clawed back | [Issuer setting](https://stellar.expert/explorer/testnet/tx/99163729dc114ae415d7af6318bd2481935738c6ce7aacf1384fd37f8ef22ec7) |
| Passkey smart account | The trader approves with a fingerprint or face, through [Smart Account Kit](https://github.com/stellar/smart-account-kit) | First screen of the trader's app |
| Sponsored fees | The trader never needs XLM | Every lock and release |

These transactions belong to contract [`CD6DZ3KY…OSWX2CAM`](https://stellar.expert/explorer/testnet/contract/CD6DZ3KY45BYJZA75DDLOTSGYDIWOJOFEQV334IEJKFDLVOROSWX2CAM). The code hash that every demo uses is in [`deployments/testnet.json`](deployments/testnet.json).

## Tests

```sh
pnpm test
pnpm typecheck
cd contracts/entrambi && cargo test   # Rust 1.91 or newer
```

The suites cover theft by our own server, a stranger with the right deal values, double release, early refund, misheard numbers, dropped calls and an unreachable network.

## Project structure

| Path | Contents |
|---|---|
| `contracts/entrambi` | Soroban contract, in Rust |
| `packages/core` | Call and dial flows, deal matching, status answers, Stellar client |
| `packages/testnet` | Test accounts, test naira and attack scenarios |
| `apps/web` | Web app and its server |
| `scripts` | Command-line demo |
| `deployments` | Testnet contract and code hash |

## Configuration

Everything above runs with no configuration, using example sentences with saved AI answers. To process any sentence live, set `AI=bedrock` and sign in to an AWS account with access to the model. [`.env.example`](.env.example) lists every option, including a phone line through Twilio.

## Status

Entrambi is a testnet release. The naira is a test token, the bank payout is simulated, and the farmer's phone and dial code run on screen. Passkeys have been tested with a simulated authenticator. The contract and Smart Account Kit have not been audited. Going live needs a licensed payment partner, a phone line or dial code from an operator, and an audit.

## License

[MIT](LICENSE)
