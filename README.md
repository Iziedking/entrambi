<img src="apps/web/public/icon.svg" width="72" alt="">

# Entrambi

**Sell a harvest to a buyer you have never met.**

A farmer has ten bags of maize. A trader in another town wants them. They have never met. If the farmer loads first, the money may never come. If the trader pays first, the goods may not be what was promised. So each one stays with the people and the market they already know.

Entrambi lets both of them check before they commit. The farmer knows the money is there before loading. The trader sees the goods before the money is paid out. In between, a contract on Stellar holds it, and our own server cannot take it.

| | |
|---|---|
| **The problem** | Two strangers, and neither can safely go first. |
| **For the farmer** | Any phone, from the field. Say the deal in one call or pick it from dial menus, then ask again to check that the money is locked. No app, no internet and no wallet. |
| **For the trader** | An app. Lock the price in naira, look at the goods, then approve the payment. If nothing is delivered, the money goes back. |
| **What AI does** | Turns one spoken sentence into five terms: produce, how many, sold by, price and delivery day. It decides nothing. |
| **What Stellar does** | Holds the full amount in a public contract. After the lock, our own server cannot take it, redirect it or refund it early. |
| **Why both** | AI can mishear, and a server can cheat. So both people give the deal, code compares the two versions, and the money sits where our server has no power over it. |

> **Status, 28 December 2026.** The contract, the dial menus, the call steps, the trader's app and the demo below work on the Stellar test network. You can play both sides in a browser. The dial code `*000*368#` is a practice code that works only on the phone shown there: a live one must be assigned by the regulator and the phone networks. No sale has yet been made over a real phone line. The trader can lock with a test key that our server holds, or with a passkey on their own device, which we have tested only with a simulated device. The money is test money and the bank is simulated.

## Try it

You need Node 24 and pnpm 12 (`npm install -g pnpm@12.30.1`). No keys and no accounts.

```sh
pnpm install
pnpm demo
```

The demo takes about three minutes. It makes new test accounts and its own copy of the contract, then plays the whole story:

1. The farmer calls, says the deal and gets a deal number.
2. The trader says 45,000 instead of 50,000. Both values are read out and nothing can be locked.
3. They talk, the trader calls again, the versions match and the money locks.
4. Our own server tries to take the money four ways. Stellar refuses each one.
5. The goods arrive and the trader releases. That release on Stellar makes the farmer's simulated phone ring: "Paid. You can unload."
6. A second deal is never delivered, so the money goes back to the trader.

To play it yourself, with the farmer's phone and the trader's app side by side:

```sh
pnpm web
```

Then open http://localhost:8080/app. Press "Play the farmer's call" and follow the marked next step. The bar at the top shows the five parts of a sale, and what does the work in each one. "Watch the farmer dial" plays the same part with menus and no AI. The first start takes about a minute, because it makes test accounts and keeps their keys in `data/`. Without an AWS account the page understands only the example sentences, using saved AI answers, and says so. With `AI=bedrock` and your own AWS sign-in it takes any sentence. We have not yet tested that setting in the web page.

Every "refused" line is a real failed transaction with a link. `pnpm demo:offline` prints a saved run, says that it is a replay, and needs no network.

Tests: `pnpm test` for the call steps and the web server. For the contract, run `cargo test` in `contracts/entrambi`, which needs Rust 1.91 or newer.

## Why this problem

Farmers sell close to home, and traders want to see what they buy:

- **Nigeria, 2017.** In a national survey, 86% of smallholders who sell crops used their local market and 14% used a regional one. They could name more than one. 85% had no contract to sell. Not all of this is about trust: 64% said their market gave the best price, and 26% had no transport to another. ([CGAP](https://documents1.worldbank.org/curated/en/316661513583254475/pdf/122092-WP-PUBLIC-Working-Paper-Survey-Segmentation-of-Smallholders-Nigeria-Oct-2017.pdf), figures 64 and 67, table 11)
- **Benue State, Nigeria, 2015.** Of 120 fruit and vegetable growers asked at four markets, 57.5% blamed lost produce on having no buyers. ([Kughur and others](https://issr-journals.org/xplore/ijisr/0019/001/IJISR-15-111-07.pdf), table 4)
- **Benin and Malawi, 1999 to 2000.** Of more than 2,000 answers from traders, only 10 relied on the supplier to judge quality. The traders inspected the goods themselves. ([Fafchamps and Gabre-Madhin](https://doi.org/10.1596/1813-9450-2734))

Being paid late is a real fear:

- **Nigeria, 2021.** Tomato farmers under contract with a processing plant in Kano State were to be paid within 48 hours. In focus groups, most said it took at least about two weeks. The company said it paid within the agreed time, and blamed some delays on sorting out poor-quality tomatoes. Many farmers sold to traders instead, because traders paid on the spot. ([University of Reading thesis](https://doi.org/10.48683/1926.00113470), sections on payment and compliance)
- **Tanzania, 2014.** 904 farmers growing cotton, sisal, sugarcane or tobacco under contract were asked about payment. About 67% agreed that buyers paid late. ([Bank of Tanzania working paper 8](https://www.bot.go.tz/Publications/Other/Working%20Papers%20Series/en/2020021122482959244.pdf), table 5.8)
- **Andhra Pradesh, India, 2018.** One of nine farmers who grew maize seed said a company still owed the nine of them more than 10 lakh rupees, over a year after they sold it. The company denied a payment problem, said the seed had trouble germinating, and said it would still pay. ([PARI](https://ruralindiaonline.org/article/we-are-slaves-to-the-company))
- **Why a phone call.** Of 296 Nigerian maize farmers surveyed, 96% had access to their own mobile phone, but only about a third used a smartphone and half used a basic phone. All of them were in one payment programme, so they may not be typical. ([60 Decibels](https://60decibels.com/insights/babban-gona/))

These are different crops, places and years. The late payment figures are about farmers under contract with companies, so they do not show how common it is everywhere. We found no survey of phone deals between farmers and traders who have never met, which is the case Entrambi is built for. Paying cash on the spot already works when the trader is there with the money. Entrambi is for when the trader is in another town.

## How a deal works

| Step | What happens |
|---|---|
| Farmer dials or calls | Picks the deal from short menus, or says it in one sentence. Anything the call did not catch is asked again and can be typed. Checks it, confirms, gives a bank account and gets a six-digit deal number |
| Trader opens the app | Enters the number and fills in the deal without seeing the farmer's version. A phone call works too |
| Compare | Code compares the produce, quantity, unit, price and delivery day. One or two differences are shown. With three or more, or once someone has already matched the deal, nothing is revealed, because the caller may be a stranger |
| Match | The app gets a code that works once, for 30 minutes. After a call, the trader hears it and types it in. Our server names a wallet as the trader's only if it comes with that code |
| Lock | The trader's wallet locks the exact amount. No other wallet can |
| Farmer checks | Gets "You can load" only if Stellar shows the lock and at least 48 hours are left before the money can go back |
| Release | The trader, or someone they trust, looks at the goods first. Then the trader releases the money. The farmer hears "Paid" and unloads |
| No delivery | 48 hours after the delivery day ends, the money can go back to the trader and nowhere else |

Every status answer except "Paid" also tells the farmer not to unload or not to deliver. If Stellar cannot be reached, the answer is "I cannot check right now."

## What Stellar does here

These links are from one run of the demo. Stellar [resets its test network](https://developers.stellar.org/docs/networks) from time to time. If they stop working, `pnpm demo` makes a new run and `pnpm demo:offline` shows the saved one.

| Part | Its job | Check it |
|---|---|---|
| Smart contract | Holds the money and the rules. It has no admin and cannot be upgraded | [Money locked](https://stellar.expert/explorer/testnet/tx/aa760b839c25f78138242a2a1837598720b697f3525e3e5c5e1abde922ca2285), [our server's attempt to release it, refused](https://stellar.expert/explorer/testnet/tx/6d614c98d9edb23ee1e52799206df855d4c7bac7080a113b86c9127263b9d979) |
| Named buyer | Stops a stranger from copying a public deal and locking it first | [Stranger refused](https://stellar.expert/explorer/testnet/tx/6adae5fde7eab9dc1631a3591737177a180a06b19c8c537af9ae9735248142df) |
| Stellar asset | The test naira. Its issuer gave up the power to freeze it or take it back before any was made | [Issuer setting](https://stellar.expert/explorer/testnet/tx/99163729dc114ae415d7af6318bd2481935738c6ce7aacf1384fd37f8ef22ec7) |
| Muxed address | One bank payout account serves many farmers. The payment carries the farmer's number, so the farmer needs no wallet | [Release to the farmer's number](https://stellar.expert/explorer/testnet/tx/94a389c827441aae1561fe62d9c8eec767b36addc77fdc131a47ab97fbcf7f41) |
| Contract events | The release starts the farmer's call. The deal is read from Stellar again before anything is said | Part 6 of the demo output |
| Passkey wallet | The trader's device keeps the key and approves one exact lock or release. The page rebuilds that approval from the terms it shows the trader, and refuses anything that differs. It also checks on Stellar that the contract runs the published code, checks the refund date, and limits the approval to about five minutes. The page itself still comes from our server. It uses [Smart Account Kit](https://github.com/stellar/smart-account-kit), which has not been audited | `pnpm web`, then the first screen of the trader's app |
| Separate fee payer | The trader signs only the approval. Another account sends the transaction and pays the fee, so the trader needs no XLM | The lock and release above |

Contract from that run: [`CD6DZ3KY45BYJZA75DDLOTSGYDIWOJOFEQV334IEJKFDLVOROSWX2CAM`](https://stellar.expert/explorer/testnet/contract/CD6DZ3KY45BYJZA75DDLOTSGYDIWOJOFEQV334IEJKFDLVOROSWX2CAM). The code hash that every demo uses is in [`deployments/testnet.json`](deployments/testnet.json).

## What the AI does, and what it does not

A language model (`gpt-oss-120b` on Amazon Bedrock) turns spoken words into five fields. Ordinary code then checks each field against the words that were said, and asks a question when something does not fit. The AI never decides a match, a status or a payment.

We tested this with 48 deals in four sets of 12. Another AI wrote the deals as text, and nobody spoke them.

- The AI alone accepted 23 wrong fields.
- With our code checks as they stood for each set, 2 wrong fields got through. Both came before the final rule was added.
- In the last set of 12, none got through.

After that set we made the date check stricter: "next Friday" now gets a question, and a delivery can be at most 27 days away. This is a small test, and speech on a noisy line will be harder. The test sets are not in this repository. The demo uses three saved answers from the same model and moves only the delivery date.

The dial menus use no AI at all.

## Limits

- **The bank is simulated.** That includes linking an account and adding money in the app. No naira moves. Real use needs a licensed payment partner and identity checks, and we have neither.
- **The farmer needs a bank account.** In the survey above, only 48% had one.
- **Unloading early is not covered.** If the farmer unloads before hearing "Paid", Entrambi cannot get the money back.
- **No photos or listings.** The two people find each other first, by phone or on a market site. A photo would help a trader choose, but it can be old or show another field, so the money waits until the real goods are seen.
- **It cannot judge the goods.** A trader can refuse good produce. The farmer keeps it but loses the cost of the trip.
- **All or nothing.** There is no part payment. Locked money waits for a release or the deadline, even if both people want to cancel.
- **You trust our line for some things.** Our server records the deal and the bank account, and chooses which wallet counts as the trader until the money is locked. It could also tell a caller something false. After the lock it cannot move the money.
- **A deal number should stay private.** A stranger who has it and says the right deal before the trader does can be named first. They can lock only their own money, and the real trader replaces them by calling, unless the stranger has already locked the full amount.
- **We issue the test naira,** so we can create more of it. A real token would have its own issuer and its own risks.
- **Amounts, times and accounts are public on Stellar.** Names, phone numbers, bank details and speech are not put there.
- **The dial code is not on a phone network.** Its screens fit the size of a real network message and use only basic letters, but we have not tested it with an operator.
- **English only,** and one kind of produce per deal.
- **Known issue:** once in testing, a public Stellar server said a new deal did not exist. The cause is not proven. When it happens the caller hears "I cannot check right now."
- **The contract has not been audited.**

## Similar projects

- [VoicePact](https://github.com/mutuiris/voicepact) is the closest. It turns spoken agreements into contracts with mobile money escrow for African markets, and describes its backend as early alpha. Its README describes the escrow as part of that backend. Ours is a public contract that our own server cannot override after the lock.
- [HarvestClear](https://github.com/ibrahimadeyinka620-web/HarvestClear) takes harvest details by voice and USSD. A buyer reserves a harvest with a 25% deposit held in simulated escrow.
- [F2M](https://github.com/NasamuAlhassan/F2M) is a marketplace for Ghanaian farmers. They can list produce in one spoken call and hear offers as voice calls, and buyers fund an escrow. Its payments are simulated.

All three share our starting point: a farmer with a basic phone, and money held until delivery. HarvestClear and F2M help a farmer find a buyer. Entrambi starts after two people have already agreed, asks each of them for the deal separately, and lets the money lock only if both say the same thing.

## What is in this repository

| Folder | Contents |
|---|---|
| `contracts/entrambi` | The Soroban contract and its tests, in Rust |
| `packages/core` | The dial menus, the call steps, the comparison, the number checks, the spoken status and the Stellar code, in TypeScript |
| `packages/testnet` | Test accounts, the test naira, the attacks and the example sentences that both demos use |
| `apps/web` | The home page, the farmer's phone and the trader's app, and their server |
| `scripts` | The command-line demo and its saved run |
| `deployments` | The contract and code hash on the test network |

## Next

A real phone line and dial code, photos from anyone at the farm with a smartphone, passkey tests on real phones, live AI on calls, and a build that anyone can match to the deployed contract.

## License

[MIT](LICENSE)
