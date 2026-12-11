import { BUSINESS_CONFIG, SERVICE_MAP, ServiceId } from '@/config/business';
import { Tier } from './scoring';
import { getOutsideHoursNote, isBusinessHoursIST } from './time';

export interface RoutingInput {
  tier: Tier;
  services: ServiceId[];
  wantsCustomFormula: boolean;
  isExistingClient: boolean;
  isDuplicate: boolean;
  marketingConsent: boolean;
  suppressed: boolean;
  hotAlertedAt?: Date | null;
}

export interface RoutingDecision {
  action:
    | 'hot_alert_and_autoreply'
    | 'warm_nurture'
    | 'cold_review'
    | 'disqualify_custom_formula'
    | 'existing_client_route'
    | 'duplicate_event_only';
  newStatus?: string;
  sendTelegramHotAlert: boolean;
  queueAlertForBusinessHours: boolean;
  sendAutoReply: boolean;
  autoReplyTemplate: 'hot_booking' | 'hot_quick_quote' | 'disqualified_custom' | 'standard_ack' | null;
  enrollNurtureDrip: boolean;
  offerQuickQuoteOption: boolean;
  outsideHoursNote: string | null;
}

/**
 * Evaluates routing rules and special cases (Section 9):
 * - Existing client -> separate route, never nurtured
 * - Duplicate -> event only, no re-nurture
 * - Custom formula -> Disqualified + polite template reply, never drip
 * - Services 3-5 -> offer quick quote option alongside consultation
 * - Hot -> instant Telegram alert (if not already alerted) + auto-reply + 30m/2h SLA
 * - Warm -> nurture drip only when marketingConsent=true and not suppressed
 * - Cold -> newsletter/weekly review only
 */
export function decideLeadRoute(input: RoutingInput, now: Date = new Date()): RoutingDecision {
  const offerQuickQuoteOption = input.services.some(
    (s) => SERVICE_MAP.get(s)?.quickQuoteEligible === true
  );
  const outsideHoursNote = getOutsideHoursNote(now);
  const inBusinessHours = isBusinessHoursIST(now);

  if (input.isExistingClient) {
    return {
      action: 'existing_client_route',
      newStatus: 'existing_client',
      sendTelegramHotAlert: !input.hotAlertedAt,
      queueAlertForBusinessHours: false,
      sendAutoReply: false,
      autoReplyTemplate: null,
      enrollNurtureDrip: false,
      offerQuickQuoteOption,
      outsideHoursNote,
    };
  }

  if (input.isDuplicate) {
    return {
      action: 'duplicate_event_only',
      sendTelegramHotAlert: false,
      queueAlertForBusinessHours: false,
      sendAutoReply: false,
      autoReplyTemplate: null,
      enrollNurtureDrip: false,
      offerQuickQuoteOption,
      outsideHoursNote,
    };
  }

  if (input.wantsCustomFormula) {
    return {
      action: 'disqualify_custom_formula',
      newStatus: 'disqualified',
      sendTelegramHotAlert: false,
      queueAlertForBusinessHours: false,
      sendAutoReply: !input.suppressed,
      autoReplyTemplate: input.suppressed ? null : 'disqualified_custom',
      enrollNurtureDrip: false,
      offerQuickQuoteOption: false,
      outsideHoursNote,
    };
  }

  if (input.tier === 'hot') {
    const shouldAlert = !input.hotAlertedAt;
    return {
      action: 'hot_alert_and_autoreply',
      newStatus: 'qualified',
      sendTelegramHotAlert: shouldAlert && inBusinessHours,
      queueAlertForBusinessHours: shouldAlert && !inBusinessHours,
      sendAutoReply: !input.suppressed,
      autoReplyTemplate: input.suppressed
        ? null
        : offerQuickQuoteOption
          ? 'hot_quick_quote'
          : 'hot_booking',
      enrollNurtureDrip: false,
      offerQuickQuoteOption,
      outsideHoursNote,
    };
  }

  if (input.tier === 'warm') {
    return {
      action: 'warm_nurture',
      newStatus: 'qualified',
      sendTelegramHotAlert: false,
      queueAlertForBusinessHours: false,
      sendAutoReply: !input.suppressed,
      autoReplyTemplate: input.suppressed ? null : 'standard_ack',
      enrollNurtureDrip: input.marketingConsent && !input.suppressed,
      offerQuickQuoteOption,
      outsideHoursNote,
    };
  }

  return {
    action: 'cold_review',
    sendTelegramHotAlert: false,
    queueAlertForBusinessHours: false,
    sendAutoReply: !input.suppressed,
    autoReplyTemplate: input.suppressed ? null : 'standard_ack',
    enrollNurtureDrip: false,
    offerQuickQuoteOption,
    outsideHoursNote,
  };
}

export function buildAutoReplyBody(
  template: NonNullable<RoutingDecision['autoReplyTemplate']>,
  leadName: string,
  outsideHoursNote: string | null
): { subject: string; text: string } {
  const brand = BUSINESS_CONFIG.name;
  const calUrl = BUSINESS_CONFIG.calcomBookingUrl;
  const hoursLine = outsideHoursNote ? `\n\n${outsideHoursNote}` : '';

  switch (template) {
    case 'hot_booking':
      return {
        subject: `${brand}: Next steps for your serum project`,
        text: `Hi ${leadName},\n\nThanks for reaching out to ${brand}. Based on your requirements, we'd love to book a quick 20-minute consultation to walk through formulas, packaging, and sample timelines.\n\nBook a slot here: ${calUrl}${hoursLine}\n\nReply directly to this email anytime if you have questions.`,
      };
    case 'hot_quick_quote':
      return {
        subject: `${brand}: Quick quote & consultation options`,
        text: `Hi ${leadName},\n\nThanks for contacting ${brand}. Since you're interested in our no-MOQ filling, label design, or stamping services, we can send a quick itemized quote directly—or you can book a 20-minute call here: ${calUrl}${hoursLine}\n\nJust reply with your preferred bottle size and unit count if you'd like the quick quote first.`,
      };
    case 'disqualified_custom':
      return {
        subject: `${brand}: Regarding your custom formulation enquiry`,
        text: `Hi ${leadName},\n\nThank you for reaching out to ${brand}. At this time we specialize in our five core no-MOQ / low-MOQ services (existing formulas, packaging customisation, filling your own solution, label/carton design, and label stamping) and do not take on bespoke R&D formulation from scratch.\n\nIf you decide to explore one of our existing base serum formulas or filling services in the future, we'd be glad to help.`,
      };
    case 'standard_ack':
      return {
        subject: `${brand}: We received your serum quote request`,
        text: `Hi ${leadName},\n\nThanks for sharing your project details with ${brand}. Our team is reviewing your submission and will follow up with relevant options.${hoursLine}`,
      };
  }
}
