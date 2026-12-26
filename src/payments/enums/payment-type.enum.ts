export enum PaymentType {
  MembershipRegistration = 'MEMBERSHIP_REGISTRATION',
 /**
 * Investment package payment (Phase 5). Kept separate from the registration
 * fee: verification checks the investment payment against its own stored
 * amount, currency, member and purpose, and settlement activates the linked
 * investment record.
 */
 Investment = 'INVESTMENT',
}

export const PAYMENT_TYPES: PaymentType[] = [
 PaymentType.MembershipRegistration,
 PaymentType.Investment,
];