import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { renderEmail } from '../src/services/email.service.js';

const templates = ['password-reset', 'order-paid', 'payment-failed', 'vendor-new-order'] as const;

describe('transactional email branding', () => {
  it('names the store as Kolhan and never as JoharHaat', () => {
    for (const template of templates) {
      const email = renderEmail(template, { name: 'Asha', orderNumber: 'JH-1', token: 't', expiresMinutes: 30 });
      for (const part of [email.subject, email.html, email.text]) {
        expect(part).not.toContain('JoharHaat');
        expect(part).not.toContain('Johar ');
      }
    }
    expect(renderEmail('password-reset', { name: 'Asha', token: 't', expiresMinutes: 30 }).subject).toBe('Reset your Kolhan password');
    expect(renderEmail('order-paid', { name: 'Asha', orderNumber: 'JH-1' }).html).toContain('Hello Asha,');
  });
  it('uses the same subject for the reset email the outbox stores', () => {
    expect(readFileSync(new URL('../src/services/auth.service.ts', import.meta.url), 'utf8')).not.toContain("'Reset your JoharHaat password'");
  });
  it('defaults the sender name to the store name', () => {
    expect(readFileSync(new URL('../src/config/env.ts', import.meta.url), 'utf8')).toContain("EMAIL_FROM: 'Kolhan <noreply@example.invalid>'");
  });
});
