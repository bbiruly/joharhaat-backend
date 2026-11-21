import { env } from './env.js';
import { resolveStorePolicy } from '../services/store-policy.js';

export const storePolicy = resolveStorePolicy({ STORE_MODE: env.STORE_MODE, HOUSE_VENDOR_ID: env.HOUSE_VENDOR_ID });
