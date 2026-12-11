import dns from 'dns/promises';

async function checkDomain(domain: string) {
  console.log(`=== Deliverability DNS Audit: ${domain} ===`);

  try {
    const txt = await dns.resolveTxt(domain);
    const spf = txt.flat().find((r) => r.toLowerCase().startsWith('v=spf1'));
    console.log('SPF:  ', spf ? `PASS (${spf})` : 'MISSING (add v=spf1 TXT record)');
  } catch (e) {
    console.log('SPF:   LOOKUP ERROR -', (e as Error).message);
  }

  try {
    const dmarcTxt = await dns.resolveTxt(`_dmarc.${domain}`);
    const dmarc = dmarcTxt.flat().find((r) => r.toLowerCase().startsWith('v=dmarc1'));
    console.log('DMARC:', dmarc ? `PASS (${dmarc})` : 'MISSING (add _dmarc TXT record)');
  } catch {
    console.log('DMARC: MISSING (_dmarc TXT record not found)');
  }

  for (const selector of ['google', 'brevo1', 'mail', 'default', 's1']) {
    try {
      const dkim = await dns.resolveTxt(`${selector}._domainkey.${domain}`);
      if (dkim.length > 0) {
        console.log(`DKIM (${selector}): PASS`);
      }
    } catch {
      // ignore missing selector
    }
  }
}

const domain = process.argv[2] || 'example.com';
checkDomain(domain);
