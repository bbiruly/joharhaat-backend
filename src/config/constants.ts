import { env } from './env.js';
import { storePolicy } from './store.js';
import { platformCommissionRate } from '../services/store-policy.js';
export const COMMERCE = { adminCommissionRate: platformCommissionRate(storePolicy, env.ADMIN_COMMISSION_RATE), lowStockThreshold: env.LOW_STOCK_THRESHOLD } as const;
export const PAGINATION = { defaultSize: env.DEFAULT_PAGE_SIZE, maxSize: env.MAX_PAGE_SIZE } as const;
