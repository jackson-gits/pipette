# Email Deliverability Audit

Run the DNS check script against any sending domain:

```bash
npm run check:deliverability -- your-sending-domain.example
```

## Observed DNS Audit Results

### 1. Configured `EMAIL_FROM` domain (`gmail.com` sandbox sender)
Executed `npm run check:deliverability -- gmail.com`:
- **SPF:** `PASS` (`v=spf1 redirect=_spf.google.com`)
- **DMARC:** `PASS` (`v=DMARC1; p=none; sp=quarantine; rua=mailto:mailauth-reports@google.com`)
- **Note:** Free `@gmail.com` addresses cannot have custom Brevo DKIM selectors (`brevo1._domainkey`) published on `gmail.com`, and cold outreach / automated Brevo sends should move to a dedicated authenticated domain once the brand name is finalized.

### 2. Placeholder domain (`placeholder-serum-domain.example`)
Executed `npm run check:deliverability -- placeholder-serum-domain.example`:
- **SPF:** `LOOKUP ERROR` (`ENOTFOUND` — reserved `.example` placeholder)
- **DMARC:** `MISSING`

## Production Domain Cutover Checklist (Pending Final Brand Domain)
- [x] `scripts/check_deliverability.ts` verified on live DNS (`SPF`, `DMARC`, `DKIM` selectors)
- [x] Brevo transactional unsubscribe endpoint wired (`GET /api/webhooks/brevo?action=unsubscribe&email=...`) + `suppression_list` enforcement
- [ ] Publish `v=spf1 include:spf.brevo.com ~all` on final sending domain & verify on MXToolbox
- [ ] Publish Brevo DKIM TXT records & `_dmarc` (`p=quarantine; rua=...`)
- [ ] Verify Mail-Tester score $\ge 9/10$ and register domain in Google Postmaster Tools
- [ ] Enforce cold outbound guardrails: 5–10 plain-text emails/day from authenticated domain with opt-out line and `suppression_list` check before every send
