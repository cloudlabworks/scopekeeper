# Scopekeeper

Try a repair quote from the first request through a change in price. Scopekeeper is a local TypeScript demo by CloudLab Works. One person plays both roles. All amounts, approvals and receipts are simulations.

## Run locally

Use Node.js 26.8.1 or newer. No install step, API key or external service is needed.

```sh
git clone https://github.com/cloudlabworks/scopekeeper.git
cd scopekeeper
npm test
npm start
```

Visit [127.0.0.1:4311](http://127.0.0.1:4311). Stop the server with Ctrl+C.

## Try a change order

1. Use the fictional chair repair request. Review the local template and its quoted source.
2. Quote two half hours of labor at $45 each. Approve the $90 version as the maker and then the customer.
3. Create a simulated order and simulate the payment. The receipt belongs to that version.
4. Add a hardware kit for $18 and save a new version. Both approvals must be renewed. The new total is $108 and the remaining balance is $18.

The server calculates totals from the catalog in integer cents. The current version hash ties each approval to one quote. Replaying a simulated capture does not add a second receipt.

## Demo boundaries

Use fictional inputs only. The app saves them to `data/jobs.json` on the computer running it. Set `DATA_DIR` to a new empty folder for a fresh session. Keep the app on loopback. It has no user accounts, identity checks, external AI calls or payment integration. A lower price than the amount already paid requires a refund workflow outside this demo.

[MIT license](LICENSE)
