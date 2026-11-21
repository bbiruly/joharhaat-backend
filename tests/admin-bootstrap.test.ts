import { describe, expect, it } from 'vitest';
import { adminAccountInput, generateAdminPassword } from '../src/services/admin-bootstrap.rules.js';
import { passwordSchema } from '../src/schemas/auth.schema.js';

describe('generated admin password', () => {
  it('always satisfies the login password rules', () => {
    for (let run = 0; run < 200; run += 1) expect(passwordSchema.safeParse(generateAdminPassword()).success).toBe(true);
  });
  it('is long and different every time', () => {
    const passwords = new Set(Array.from({ length: 50 }, () => generateAdminPassword()));
    expect(passwords.size).toBe(50);
    for (const password of passwords) expect(password.length).toBe(20);
  });
});

describe('admin account input', () => {
  it('normalises the email and defaults the name', () => {
    expect(adminAccountInput({ ADMIN_EMAIL: ' Ops@Kolhan.Example ', ADMIN_MOBILE: '9876543210' })).toMatchObject({ email: 'ops@kolhan.example', mobile: '9876543210', name: 'Kolhan Admin', password: null });
  });
  it('requires a valid email', () => {
    expect(() => adminAccountInput({ ADMIN_EMAIL: 'not-an-email' })).toThrow('ADMIN_EMAIL');
    expect(() => adminAccountInput({})).toThrow('ADMIN_EMAIL');
  });
  it('rejects an invalid mobile and a weak chosen password', () => {
    expect(() => adminAccountInput({ ADMIN_EMAIL: 'ops@kolhan.example', ADMIN_MOBILE: '12345' })).toThrow('ADMIN_MOBILE');
    expect(() => adminAccountInput({ ADMIN_EMAIL: 'ops@kolhan.example', ADMIN_PASSWORD: 'kolhan123' })).toThrow('ADMIN_PASSWORD');
  });
  it('keeps a strong chosen password', () => {
    expect(adminAccountInput({ ADMIN_EMAIL: 'ops@kolhan.example', ADMIN_PASSWORD: 'Strong-Pass-2026' }).password).toBe('Strong-Pass-2026');
  });
});
