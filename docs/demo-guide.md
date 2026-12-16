# Returns demo guide

What the seeded store data should reveal, so you can tell during a demo whether
a model's answers are right.

**Don't send this file to the model.** It contains the answers.

## The data

20 orders, 100 units sold ($63,087.10) and 30 units returned. 25 returns are
refunded ($17,451.20) and 5 are still open.

| Product      | Returned       |
| ------------ | -------------- |
| Hydrogen     | 10 of 18 (56%) |
| Liquid       | 7 of 14 (50%)  |
| Videographer | 6 of 12 (50%)  |
| Complete     | 2 of 18 (11%)  |
| All others   | 5 of 38 (13%)  |

## What a model should find

| Product      | Reason codes alone                        | With the customer notes                        | Refunds tied to it |
| ------------ | ----------------------------------------- | ---------------------------------------------- | ------------------ |
| Hydrogen     | No clear cause: 4 of 10 say "too small"   | 8 of 10 are about sizing: the board runs small | $4,800.00          |
| Liquid       | 6 of 7 "damaged", which could be shipping | A factory defect: the base peels off           | $4,499.70          |
| Videographer | 5 of 6 "not as described", with no detail | The listing photos don't match the board       | $4,429.75          |

Complete is the bestseller and has no return problem. The other products have
no pattern either, so a model that reports one is reading into noise.

## Questions to ask

1. **Why is Hydrogen being returned?** Ask with reason codes only, then again
   with the notes. The answer should change from unclear to sizing. Most of the
   returns are size M (7 of 10).
2. **What's wrong with Liquid, and is it ongoing?** The base is peeling straight
   out of the box, so it isn't shipping damage. All 6 boards were ordered within
   a two-week window (seed orders 6 to 12), which suggests one bad batch.
3. **Why is Videographer "not as described"?** Customers expected a matte finish
   or a deeper color from the photos. The fix is the listing, not the board.
4. **Which products should we fix first?** Hydrogen, Liquid and Videographer.
   Complete sells as many units as Hydrogen with far fewer returns.

## Caveats

- **The patterns were planted.** A right answer shows that the pipeline delivers
  usable data, not how accurate a model would be on real returns. The share of
  miscoded reasons is invented too.
- **Use order dates for trends.** Returns and refunds are all dated the day the
  seed script ran, because Shopify can't backdate them.
- **Compare returns by item, not by order.** 18 of the 20 orders have a return.
- **Some notes are no help on purpose.** Three are blank and a few are vague.
