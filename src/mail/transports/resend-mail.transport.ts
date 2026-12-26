import { createHash } from 'node:crypto';
import { Resend } from 'resend';
import { Logger } from '@nestjs/common';
import { MailDeliveryResult, MailMessage, MailTransport, MailFailureCategory } from '../mail.types';

export interface ResendMailTransportOptions { apiKey: string; from: string; replyTo?: string; }

export class ResendMailTransport implements MailTransport {
 readonly name = 'resend';
 private readonly resend: Resend;
 private readonly logger = new Logger(ResendMailTransport.name);
 constructor(private readonly options: ResendMailTransportOptions) { this.resend = new Resend(options.apiKey); }
 async send(message: MailMessage): Promise<MailDeliveryResult> {
 const idempotencyKey = message.idempotencyKey || this.idempotencyKey(message);
 try {
 const response = await this.resend.emails.send({ from: this.options.from, to: message.to, subject: message.subject, text: message.text, ...(this.options.replyTo ? { reply_to: this.options.replyTo } : {}) }, { idempotencyKey });
 const resp = response as { data?: { id?: string } | null; error?: unknown; id?: string };
 if (resp?.error) {
 this.logger.warn(`Resend returned an error object (keys: ${Object.keys(resp ?? {}).join(',')})`);
 const _e=resp.error as any; const _r=typeof _e?.message==='string'?_e.message:'provider-error-response'; const _st=typeof _e?.statusCode==='number'?_e.statusCode:undefined; this.logger.warn('Resend error: name='+String(_e?.name||'unknown')+' statusCode='+String(_st||'null')+' message='+_r); return { delivered: false, provider: 'resend', reason: _r, failureCategory: (_st===401||_st===403)?'provider_configuration_error':(typeof _st==='number'?'provider_rejected':'provider_request_failed') };
 }
 const id = resp?.data?.id ?? resp?.id;
 this.logger.warn(`Resend response keys: ${Object.keys(resp ?? {}).join(',')}; hasData=${resp?.data !== null && resp?.data !== undefined}; hasId=${typeof id === 'string'}`);
 if (typeof id !== 'string' || id.trim() === '') {
 this.logger.warn('Resend accepted the request but did not return an email id');
 return { delivered: false, provider: 'resend', reason: 'missing-email-id', failureCategory: 'provider_response_invalid' };
 }
 return { delivered: true, provider: 'resend', emailId: id };
 } catch (error) {
 const reason = error instanceof Error ? error.message : 'unknown-error';
 this.logger.warn(`Resend delivery failed: ${reason}`);
 const status = (error as { statusCode?: number })?.statusCode;
 let category: MailFailureCategory = 'provider_request_failed';
 if (status === 401 || status === 403) category = 'provider_configuration_error';
 else if (typeof status === 'number' && status >= 400 && status < 500) category = 'provider_rejected';
 return { delivered: false, provider: 'resend', reason, failureCategory: category };
 }
 }
 private idempotencyKey(message: MailMessage): string {
 const digest = createHash('sha256').update(JSON.stringify({ to: message.to, subject: message.subject, text: message.text })).digest('hex');
 return `richkris-${digest.slice(0, 32)}`;
 }
}