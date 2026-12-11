# ICP & Funnel Stage Definitions

## Target ICP (Inbound & Outbound)

### Who We Serve Best
- Skincare and D2C beauty brands launching or scaling **face/hair serums** in India (and serviceable export markets: UAE, Singapore, UK).
- Brands looking for one or more of our **5 core services**:
  1. Formulation using existing base formulas with available packaging (**No MOQ**)
  2. Packaging with customisation (**Low MOQ**)
  3. Packaging and filling of client's own bulk solution (**No MOQ**)
  4. Label and outer carton designing (**No MOQ**)
  5. Label stamping (**No MOQ**)

### Who We Do Not Serve
- Buyers demanding **bespoke R&D formulation from scratch** (routed to `disqualified` with a polite template reply; never enrolled in drip).
- Regions outside serviceable shipping lanes or bulk commodity liquid manufacturing unrelated to skincare/cosmetic serums.

## Funnel Stages (`stage_history` + `stage_order`)

1. `visitor` (`ord = 1`): Tracked browser session (`sessions` table, `is_bot = false`).
2. `lead` (`ord = 2`): Submitted quote form, `/addlead` manual entry, or promoted outbound reply with contact consent.
3. `qualified` (`ord = 3`): Passed rule & LLM checks as a fit for at least one of the 5 services.
4. `consultation_booked` (`ord = 4`): Booked via Cal.com webhook.
5. `sample_or_quote_sent` (`ord = 5`): Marked manually in CRM/Admin or via Telegram `/sample` with `sample_type`, `sample_fee`, `shipping_address`, `quote_amount`.
6. `won` (`ord = 6`): Paid sample (`checkout.session.completed` Stripe webhook) or first production order.

Exit states: `disqualified`, `lost` (requires `lost_reason`: `no_budget`, `unresponsive`, `went_elsewhere`, `timing`, `other`).
