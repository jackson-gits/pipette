import { describe, expect, it } from 'vitest';
import { decideLeadRoute } from '@/lib/routing';
import { isBusinessHoursIST } from '@/lib/time';

describe('Routing and IST business hours', () => {
  // 10:30 AM IST = 05:00 UTC
  const inHoursUTC = new Date('2026-11-28T05:00:00Z');
  // 11:30 PM IST = 18:00 UTC
  const outHoursUTC = new Date('2026-11-28T18:00:00Z');

  it('identifies 9am-9pm IST business hours accurately', () => {
    expect(isBusinessHoursIST(inHoursUTC)).toBe(true);
    expect(isBusinessHoursIST(outHoursUTC)).toBe(false);
  });

  it('disqualifies custom-formula requests and never enrolls them in nurture', () => {
    const decision = decideLeadRoute(
      {
        tier: 'hot',
        services: ['formulation_existing'],
        wantsCustomFormula: true,
        isExistingClient: false,
        isDuplicate: false,
        marketingConsent: true,
        suppressed: false,
      },
      inHoursUTC
    );

    expect(decision.action).toBe('disqualify_custom_formula');
    expect(decision.newStatus).toBe('disqualified');
    expect(decision.enrollNurtureDrip).toBe(false);
    expect(decision.autoReplyTemplate).toBe('disqualified_custom');
  });

  it('offers quick quote option for services 3-5 and triggers hot alert in business hours', () => {
    const decision = decideLeadRoute(
      {
        tier: 'hot',
        services: ['filling_client_solution', 'label_stamping'],
        wantsCustomFormula: false,
        isExistingClient: false,
        isDuplicate: false,
        marketingConsent: false,
        suppressed: false,
      },
      inHoursUTC
    );

    expect(decision.offerQuickQuoteOption).toBe(true);
    expect(decision.sendTelegramHotAlert).toBe(true);
    expect(decision.queueAlertForBusinessHours).toBe(false);
    expect(decision.autoReplyTemplate).toBe('hot_quick_quote');
  });

  it('queues hot alert outside IST business hours and includes expectation note', () => {
    const decision = decideLeadRoute(
      {
        tier: 'hot',
        services: ['formulation_existing'],
        wantsCustomFormula: false,
        isExistingClient: false,
        isDuplicate: false,
        marketingConsent: true,
        suppressed: false,
      },
      outHoursUTC
    );

    expect(decision.sendTelegramHotAlert).toBe(false);
    expect(decision.queueAlertForBusinessHours).toBe(true);
    expect(decision.outsideHoursNote).toContain('9:00 AM IST');
  });

  it('requires marketingConsent=true for Warm nurture drip', () => {
    const noConsent = decideLeadRoute(
      {
        tier: 'warm',
        services: ['packaging_custom'],
        wantsCustomFormula: false,
        isExistingClient: false,
        isDuplicate: false,
        marketingConsent: false,
        suppressed: false,
      },
      inHoursUTC
    );
    expect(noConsent.enrollNurtureDrip).toBe(false);

    const withConsent = decideLeadRoute(
      {
        tier: 'warm',
        services: ['packaging_custom'],
        wantsCustomFormula: false,
        isExistingClient: false,
        isDuplicate: false,
        marketingConsent: true,
        suppressed: false,
      },
      inHoursUTC
    );
    expect(withConsent.enrollNurtureDrip).toBe(true);
  });
});
