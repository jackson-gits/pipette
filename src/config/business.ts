export type ServiceId =
  | 'formulation_existing'
  | 'packaging_custom'
  | 'filling_client_solution'
  | 'label_carton_design'
  | 'label_stamping';

export interface ServiceDefinition {
  id: ServiceId;
  label: string;
  shortLabel: string;
  moqNote: string;
  quickQuoteEligible: boolean;
  fitPoints: number;
}

export const SERVICES: readonly ServiceDefinition[] = [
  {
    id: 'formulation_existing',
    label: 'Formulation using our existing formulas with available packaging, no MOQ',
    shortLabel: 'Existing Formula + Packaging',
    moqNote: 'No MOQ',
    quickQuoteEligible: false,
    fitPoints: 20,
  },
  {
    id: 'packaging_custom',
    label: 'Packaging with customisation, low MOQ',
    shortLabel: 'Custom Packaging',
    moqNote: 'Low MOQ',
    quickQuoteEligible: false,
    fitPoints: 15,
  },
  {
    id: 'filling_client_solution',
    label: "Packaging and filling of client's own solution, no MOQ",
    shortLabel: 'Filling Client Solution',
    moqNote: 'No MOQ',
    quickQuoteEligible: true,
    fitPoints: 12,
  },
  {
    id: 'label_carton_design',
    label: 'Label and outer carton designing, no MOQ',
    shortLabel: 'Label & Carton Design',
    moqNote: 'No MOQ',
    quickQuoteEligible: true,
    fitPoints: 8,
  },
  {
    id: 'label_stamping',
    label: 'Label stamping, no MOQ',
    shortLabel: 'Label Stamping',
    moqNote: 'No MOQ',
    quickQuoteEligible: true,
    fitPoints: 5,
  },
] as const;

export const SERVICE_MAP = new Map<ServiceId, ServiceDefinition>(
  SERVICES.map((s) => [s.id, s])
);

export const BUSINESS_CONFIG = {
  /** Single config source for the business name until finalized */
  name: process.env.NEXT_PUBLIC_BUSINESS_NAME || 'Pipette Serum Labs',
  appUrl: process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000',
  privacyVersion: process.env.NEXT_PUBLIC_PRIVACY_VERSION || 'v1.0-2026-11',
  calcomBookingUrl:
    process.env.NEXT_PUBLIC_CALCOM_BOOKING_URL || 'https://cal.com/pipette-labs/consultation',
  razorpaySampleLink:
    process.env.RAZORPAY_PAYMENT_LINK_SAMPLE ||
    process.env.STRIPE_PAYMENT_LINK_SAMPLE ||
    'https://rzp.io/i/test_placeholder',
  stripeSampleLink:
    process.env.STRIPE_PAYMENT_LINK_SAMPLE ||
    process.env.RAZORPAY_PAYMENT_LINK_SAMPLE ||
    'https://buy.stripe.com/test_placeholder',
  timezone: 'Asia/Kolkata',
  businessHoursIST: {
    startHour: 9, // 9:00 AM IST
    endHour: 21, // 9:00 PM IST
  },
  slaMinutes: {
    reminder: 30,
    escalation: 120,
  },
  serviceableRegions: ['india', 'in', 'domestic', 'uae', 'singapore', 'uk'],
  serviceableVolumes: ['under_100', '100_500', '500_2000', '2000_plus'],
  coldRetentionDays: 180,
} as const;
