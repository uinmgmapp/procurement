# Procurement

Purchase requisitions, approvals, purchase orders and goods receipts, served at https://uinmgmapp.github.io/procurement/.

- **Purchase request (Self App, everyone):** ask for items with a reason, rough price and date; follow approval; confirm goods when they arrive (the requester confirms).
  The same page runs inside the field app (`apps/field/pr.ts` in the portal repository is a copy of `src/pr.ts`).
- **Approval:** the requester's supervisor, then IT and GA checks for their kinds of items, then an amount ladder. Nobody approves their own requisition.
- **Accounting back office:** groups approved items by supplier into purchase orders, adds quotes, issues numbered orders (English/Thai print).
  The quote rule and the supplier-review rule (block, warn or off) are settings.
- **Goods receipt:** supplies go into Facility stock at the delivery site; equipment waits under "Equipment received" for IT or GA to register in Assets.

Database: schema `pc` in uinmgm-core, migrations `20261225340000_suppliers_procurement.sql` and `20261225350000_procurement_order_view.sql` in the portal repository.
Build: `npm ci && npm run build`. Shared code in `src/shared` is copied from the portal repository's `packages/shared`.
