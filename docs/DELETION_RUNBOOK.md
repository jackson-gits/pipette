# DPDP Act Data Deletion Runbook

Under India's Digital Personal Data Protection (DPDP) Act, personal data must be erasable across all systems holding it.

## Automated Deletion Command

```bash
npm run delete:lead -- founder@brand.example
```

Or trigger via the **Delete** button in `/admin/leads` (`POST /api/leads/delete`).

## Systems Cleared
1. **Postgres:** Hard deletes row from `leads` (cascades to `submissions`, `events`, `stage_history`, `qualification`, `messages`) and purges `enrichment` and `cost_ledger` rows for that `subject_id`.
2. **HubSpot:** Calls `DELETE /crm/v3/objects/contacts/{hubspot_id}` with 429 exponential backoff.
3. **Brevo:** Calls `DELETE /v3/contacts/{email}`.
4. **Clay:** Search the Clay outbound/inbound table by email/domain and delete the row manually (Clay free tier has no bulk delete API).
5. **Backups:** Note in deletion log; expired backups rotate out per retention policy (`180` days for cold/disqualified data).
