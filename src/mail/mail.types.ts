export type MailFailureCategory =
  | 'provider_configuration_error'
  | 'provider_rejected'
  | 'provider_response_invalid'
  | 'provider_request_failed';

export const MAIL_TRANSPORT = 'MAIL_TRANSPORT';

export interface MailMessage {
 to: string;
 subject: string;
 text: string;
 html?: string;
 idempotencyKey?: string;
}

export interface MailDeliveryResult {
 delivered: boolean;
 provider: string;
 reason?: string;
 emailId?: string;
 failureCategory?: MailFailureCategory;
}

export interface MailTransport {
 readonly name: string;
 send(message: MailMessage): Promise<MailDeliveryResult>;
}
