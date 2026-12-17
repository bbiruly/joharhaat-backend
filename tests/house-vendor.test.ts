import { describe, expect, it } from 'vitest';
import { chooseHouseVendor, houseVendorCreateInput, setEnvLine } from '../src/services/house-vendor.rules.js';

const kolhan = { id: 'v_kolhan', businessName: 'Kolhan', verificationStatus: 'VERIFIED' };
const pending = { id: 'v_pending', businessName: 'Kolhan Industries', verificationStatus: 'PENDING' };
const other = { id: 'v_other', businessName: 'Khunti Van Dhan SHG', verificationStatus: 'VERIFIED' };

describe('choosing the house vendor', () => {
  it('picks the single verified vendor named Kolhan', () => {
    expect(chooseHouseVendor([other, kolhan, pending])).toEqual({ ok: true, vendor: kolhan });
  });

  it('takes an explicit vendor id, but only a verified one', () => {
    expect(chooseHouseVendor([other, kolhan], 'v_other')).toEqual({ ok: true, vendor: other });
    expect(chooseHouseVendor([pending], 'v_pending')).toMatchObject({ ok: false, reason: 'NOT_VERIFIED' });
    expect(chooseHouseVendor([kolhan], 'v_missing')).toMatchObject({ ok: false, reason: 'NOT_FOUND' });
  });

  it('refuses to guess when no verified Kolhan vendor exists, or when there are several', () => {
    expect(chooseHouseVendor([other, pending])).toMatchObject({ ok: false, reason: 'NONE' });
    const second = { ...kolhan, id: 'v_kolhan_2', businessName: 'KOLHAN' };
    expect(chooseHouseVendor([kolhan, second])).toMatchObject({ ok: false, reason: 'SEVERAL' });
  });
});

describe('writing HOUSE_VENDOR_ID into .env', () => {
  it('replaces an existing line and keeps everything else as it was', () => {
    const env = 'DATABASE_URL="x"\nHOUSE_VENDOR_ID=old\nPORT=4000\n';
    expect(setEnvLine(env, 'HOUSE_VENDOR_ID', 'v_kolhan')).toBe('DATABASE_URL="x"\nHOUSE_VENDOR_ID=v_kolhan\nPORT=4000\n');
  });

  it('fills an empty or commented-out line before adding a new one', () => {
    expect(setEnvLine('A=1\nHOUSE_VENDOR_ID=\n', 'HOUSE_VENDOR_ID', 'v1')).toBe('A=1\nHOUSE_VENDOR_ID=v1\n');
    expect(setEnvLine('A=1\n# HOUSE_VENDOR_ID=\n', 'HOUSE_VENDOR_ID', 'v1')).toBe('A=1\nHOUSE_VENDOR_ID=v1\n');
    expect(setEnvLine('A=1\n', 'HOUSE_VENDOR_ID', 'v1')).toBe('A=1\nHOUSE_VENDOR_ID=v1\n');
    expect(setEnvLine('A=1', 'HOUSE_VENDOR_ID', 'v1')).toBe('A=1\nHOUSE_VENDOR_ID=v1\n');
  });
});

describe('creating the Kolhan house vendor', () => {
  it('needs the real Udyam number and the admin who owns the store', () => {
    expect(() => houseVendorCreateInput({ ADMIN_EMAIL: 'raju@kolhan.in' })).toThrow(/KOLHAN_MSME_NUMBER/);
    expect(() => houseVendorCreateInput({ KOLHAN_MSME_NUMBER: '12345', ADMIN_EMAIL: 'raju@kolhan.in' })).toThrow(/UDYAM-XX-00-0000000/);
    expect(() => houseVendorCreateInput({ KOLHAN_MSME_NUMBER: 'UDYAM-JH-20-1234567' })).toThrow(/ADMIN_EMAIL/);
  });

  it('defaults to West Singhbhum, matching the store address, and normalises the input', () => {
    expect(houseVendorCreateInput({ KOLHAN_MSME_NUMBER: ' udyam-jh-20-1234567 ', ADMIN_EMAIL: ' Raju@Kolhan.in ' })).toEqual({
      msmeNumber: 'UDYAM-JH-20-1234567',
      ownerEmail: 'raju@kolhan.in',
      district: 'WEST_SINGHBHUM',
      region: 'WEST SINGHBHUM',
      certificateUrl: 'metadata-unavailable',
    });
  });

  it('takes another Jharkhand district and a certificate link when given', () => {
    expect(houseVendorCreateInput({ KOLHAN_MSME_NUMBER: 'UDYAM-JH-20-1234567', ADMIN_EMAIL: 'a@b.in', KOLHAN_DISTRICT: 'east singhbhum', KOLHAN_MSME_CERTIFICATE_URL: 'https://x.in/c.pdf' })).toMatchObject({
      district: 'EAST_SINGHBHUM',
      region: 'EAST SINGHBHUM',
      certificateUrl: 'https://x.in/c.pdf',
    });
    expect(() => houseVendorCreateInput({ KOLHAN_MSME_NUMBER: 'UDYAM-JH-20-1234567', ADMIN_EMAIL: 'a@b.in', KOLHAN_DISTRICT: 'Mumbai' })).toThrow(/Jharkhand district/);
  });
});
