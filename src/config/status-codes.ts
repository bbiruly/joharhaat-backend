import {
  AdminNotificationCategory,
  AdminNotificationSeverity,
} from '../generated/prisma/client.js';

/**
 * The single registry of business events.
 *
 * Why codes and not free text: an event's wording changes (and gets
 * translated), its identity does not. Writing `O001` into an audit row,
 * a status log or a notification means the label can be reworded in one place
 * without rewriting history, and the Hindi and English strings stay bound to
 * the same event instead of drifting apart in scattered template literals.
 *
 * Deliberately NOT how the database stores status. `Order.paymentStatus` stays
 * the readable Postgres enum (`PENDING`), because a production query that reads
 * `WHERE status = 'O001'` is unreadable to whoever is debugging at 2am, and
 * Postgres already stores an enum as an integer so there is nothing to save.
 * `dbStatus` below is the bridge: it records which enum value an event
 * corresponds to, so the two can never silently disagree.
 *
 * Prefixes: O order · P payment · V vendor/KYC · C catalog · A admin action ·
 * U user/auth · S system.
 */

export type Language = 'en' | 'hi';

export interface StatusCodeEntry {
  /** Stable identifier written to logs, audit rows and notifications. */
  readonly code: string;
  /** The Prisma enum value this event corresponds to, when there is one. */
  readonly dbStatus?: string;
  readonly en: string;
  readonly hi: string;
  readonly severity?: AdminNotificationSeverity;
  readonly category?: AdminNotificationCategory;
}

/** Preserves the key names for lookups while typing every value uniformly, so
 *  `dbStatus` stays visible as optional instead of being narrowed away. */
const entry = <T extends Record<string, StatusCodeEntry>>(
  value: T,
): { [K in keyof T]: StatusCodeEntry } => value;

/* ------------------------------------------------------------------ orders */

export const ORDER_EVENTS = entry({
  ORDER_CREATED: {
    code: 'O001',
    dbStatus: 'PENDING',
    en: 'Order placed by customer',
    hi: 'ग्राहक ने ऑर्डर दिया',
    category: AdminNotificationCategory.ORDER,
  },
  ORDER_PACKED: {
    code: 'O002',
    dbStatus: 'PACKED',
    en: 'Packed by vendor',
    hi: 'विक्रेता ने पैक किया',
    category: AdminNotificationCategory.ORDER,
  },
  ORDER_SHIPPED: {
    code: 'O003',
    dbStatus: 'SHIPPED',
    en: 'Shipped',
    hi: 'भेज दिया गया',
    category: AdminNotificationCategory.ORDER,
  },
  ORDER_DELIVERED: {
    code: 'O004',
    dbStatus: 'DELIVERED',
    en: 'Delivered',
    hi: 'डिलीवर हो गया',
    category: AdminNotificationCategory.ORDER,
  },
  ORDER_RTO: {
    code: 'O005',
    dbStatus: 'RTO',
    en: 'Returned to origin',
    hi: 'वापस भेजा गया',
    severity: AdminNotificationSeverity.WARNING,
    category: AdminNotificationCategory.ORDER,
  },
  ORDER_CANCELLED: {
    code: 'O006',
    dbStatus: 'CANCELLED',
    en: 'Cancelled',
    hi: 'रद्द कर दिया गया',
    severity: AdminNotificationSeverity.WARNING,
    category: AdminNotificationCategory.ORDER,
  },
  ORDER_DELAYED: {
    code: 'O007',
    en: 'Not accepted by vendor within 24 hours',
    hi: '24 घंटे में विक्रेता ने स्वीकार नहीं किया',
    severity: AdminNotificationSeverity.WARNING,
    category: AdminNotificationCategory.ORDER,
  },
});

/* ---------------------------------------------------------------- payments */

export const PAYMENT_EVENTS = entry({
  PAYMENT_CREATED: {
    code: 'P001',
    dbStatus: 'CREATED',
    en: 'Payment attempt started',
    hi: 'भुगतान शुरू हुआ',
    category: AdminNotificationCategory.PAYMENT,
  },
  PAYMENT_PROCESSING: {
    code: 'P002',
    dbStatus: 'PROCESSING',
    en: 'Payment processing',
    hi: 'भुगतान प्रक्रिया में है',
    category: AdminNotificationCategory.PAYMENT,
  },
  PAYMENT_SUCCEEDED: {
    code: 'P003',
    dbStatus: 'SUCCEEDED',
    en: 'Payment successful',
    hi: 'भुगतान सफल',
    category: AdminNotificationCategory.PAYMENT,
  },
  PAYMENT_FAILED: {
    code: 'P004',
    dbStatus: 'FAILED',
    en: 'Payment failed',
    hi: 'भुगतान विफल',
    severity: AdminNotificationSeverity.CRITICAL,
    category: AdminNotificationCategory.PAYMENT,
  },
  PAYMENT_CANCELLED: {
    code: 'P005',
    dbStatus: 'CANCELLED',
    en: 'Payment cancelled',
    hi: 'भुगतान रद्द',
    category: AdminNotificationCategory.PAYMENT,
  },
  PAYMENT_EXPIRED: {
    code: 'P006',
    dbStatus: 'EXPIRED',
    en: 'Payment attempt expired',
    hi: 'भुगतान की समय-सीमा समाप्त',
    severity: AdminNotificationSeverity.WARNING,
    category: AdminNotificationCategory.PAYMENT,
  },
  ESCROW_RELEASED: {
    code: 'P007',
    en: 'Escrow released to vendor',
    hi: 'विक्रेता को भुगतान जारी',
    category: AdminNotificationCategory.PAYOUT,
  },
});

/* ------------------------------------------------------------ vendor / KYC */

export const VENDOR_EVENTS = entry({
  APPLICATION_SUBMITTED: {
    code: 'V001',
    dbStatus: 'PENDING',
    en: 'Vendor application submitted',
    hi: 'विक्रेता आवेदन जमा हुआ',
    category: AdminNotificationCategory.KYC,
  },
  APPLICATION_APPROVED: {
    code: 'V002',
    dbStatus: 'APPROVED',
    en: 'Vendor approved',
    hi: 'विक्रेता स्वीकृत',
    category: AdminNotificationCategory.KYC,
  },
  APPLICATION_REJECTED: {
    code: 'V003',
    dbStatus: 'REJECTED',
    en: 'Vendor application rejected',
    hi: 'विक्रेता आवेदन अस्वीकृत',
    category: AdminNotificationCategory.KYC,
  },
  APPLICATION_HELD: {
    code: 'V004',
    dbStatus: 'HOLD',
    en: 'Vendor application put on hold',
    hi: 'विक्रेता आवेदन रोका गया',
    severity: AdminNotificationSeverity.WARNING,
    category: AdminNotificationCategory.KYC,
  },
  PAYOUT_REQUESTED: {
    code: 'V005',
    en: 'Payout requested by vendor',
    hi: 'विक्रेता ने भुगतान माँगा',
    category: AdminNotificationCategory.PAYOUT,
  },
});

/* ------------------------------------------------------------------ catalog */

export const CATALOG_EVENTS = entry({
  PRODUCT_SUBMITTED: {
    code: 'C001',
    dbStatus: 'PENDING_REVIEW',
    en: 'Product submitted for review',
    hi: 'उत्पाद समीक्षा के लिए भेजा गया',
    category: AdminNotificationCategory.PRODUCT,
  },
  PRODUCT_APPROVED: {
    code: 'C002',
    dbStatus: 'APPROVED',
    en: 'Product approved and published',
    hi: 'उत्पाद स्वीकृत और प्रकाशित',
    category: AdminNotificationCategory.PRODUCT,
  },
  PRODUCT_REJECTED: {
    code: 'C003',
    dbStatus: 'REJECTED',
    en: 'Product rejected',
    hi: 'उत्पाद अस्वीकृत',
    category: AdminNotificationCategory.PRODUCT,
  },
  PRODUCT_SUSPENDED: {
    code: 'C004',
    dbStatus: 'SUSPENDED',
    en: 'Product suspended',
    hi: 'उत्पाद निलंबित',
    severity: AdminNotificationSeverity.WARNING,
    category: AdminNotificationCategory.PRODUCT,
  },
  PRODUCT_DRAFT: {
    code: 'C007',
    dbStatus: 'DRAFT',
    en: 'Product saved as draft',
    hi: 'उत्पाद ड्राफ्ट में सहेजा गया',
    category: AdminNotificationCategory.PRODUCT,
  },
  PRODUCT_ARCHIVED: {
    code: 'C008',
    dbStatus: 'ARCHIVED',
    en: 'Product archived by vendor',
    hi: 'विक्रेता ने उत्पाद संग्रहीत किया',
    category: AdminNotificationCategory.PRODUCT,
  },
  CATEGORY_CREATED: {
    code: 'C009',
    en: 'Product category created',
    hi: 'उत्पाद श्रेणी बनाई गई',
    category: AdminNotificationCategory.PRODUCT,
  },
  CATEGORY_UPDATED: {
    code: 'C010',
    en: 'Product category updated',
    hi: 'उत्पाद श्रेणी बदली गई',
    category: AdminNotificationCategory.PRODUCT,
  },
  CATEGORY_DELETED: {
    code: 'C011',
    en: 'Product category deleted',
    hi: 'उत्पाद श्रेणी हटाई गई',
    severity: AdminNotificationSeverity.WARNING,
  },
  BRAND_CREATED: {
    code: 'C013',
    en: 'Brand created',
    hi: 'ब्रांड बनाया गया',
    category: AdminNotificationCategory.PRODUCT,
  },
  BRAND_UPDATED: {
    code: 'C014',
    en: 'Brand updated',
    hi: 'ब्रांड बदला गया',
    category: AdminNotificationCategory.PRODUCT,
  },
  PRODUCT_TAX_UPDATED: {
    code: 'C012',
    en: 'Product tax classification updated',
    hi: 'उत्पाद कर वर्गीकरण बदला गया',
    category: AdminNotificationCategory.PRODUCT,
  },
  STOCK_LOW: {
    code: 'C005',
    en: 'Stock below threshold',
    hi: 'स्टॉक तय सीमा से कम',
    severity: AdminNotificationSeverity.WARNING,
    category: AdminNotificationCategory.STOCK,
  },
  STOCKOUT_RISK: {
    code: 'C006',
    en: 'Projected to run out of stock',
    hi: 'स्टॉक खत्म होने का अनुमान',
    severity: AdminNotificationSeverity.CRITICAL,
    category: AdminNotificationCategory.STOCK,
  },
});

/* ------------------------------------------------------------ admin actions */

export const ADMIN_EVENTS = entry({
  ORDER_STATUS_CORRECTION: {
    code: 'A001',
    en: 'Order status corrected by admin',
    hi: 'एडमिन ने ऑर्डर स्थिति सुधारी',
  },
  PRODUCT_ANALYTICS_EXPORT: {
    code: 'A002',
    en: 'Product analytics exported',
    hi: 'उत्पाद विश्लेषण निर्यात किया गया',
  },
  CUSTOMER_SESSIONS_REVOKED: {
    code: 'A003',
    en: 'Customer signed out of all sessions',
    hi: 'ग्राहक के सभी सत्र समाप्त किए गए',
  },
  ADMIN_CREATED: {
    code: 'A004',
    en: 'Admin member created',
    hi: 'एडमिन सदस्य बनाया गया',
  },
  ADMIN_ROLE_CHANGED: {
    code: 'A005',
    en: 'Admin role changed',
    hi: 'एडमिन भूमिका बदली गई',
  },
  ADMIN_DISABLED: {
    code: 'A006',
    en: 'Admin access disabled',
    hi: 'एडमिन पहुँच बंद की गई',
  },
  ADMIN_ENABLED: {
    code: 'A007',
    en: 'Admin access restored',
    hi: 'एडमिन पहुँच बहाल की गई',
  },
  TEAM_MEMBER_UPDATED: {
    code: 'A008',
    en: 'Admin member updated',
    hi: 'एडमिन सदस्य अपडेट किया गया',
  },
  // Haats are marketplace configuration, but every change here is made by an
  // admin, so they carry the admin-action prefix.
  HAAT_SAVED: {
    code: 'A009',
    en: 'Haat schedule saved',
    hi: 'हाट शेड्यूल सहेजा गया',
    category: AdminNotificationCategory.HAAT,
  },
  HAAT_TOGGLED: {
    code: 'A010',
    en: 'Haat enabled or disabled',
    hi: 'हाट चालू या बंद किया गया',
    category: AdminNotificationCategory.HAAT,
  },
  HAAT_SET_LIVE: {
    code: 'A011',
    en: 'Haat set live',
    hi: 'हाट लाइव किया गया',
    category: AdminNotificationCategory.HAAT,
  },
  CART_REMINDER_PREPARED: {
    code: 'A012',
    en: 'Cart recovery reminder prepared',
    hi: 'कार्ट रिमाइंडर तैयार किया गया',
  },
  // No `category` on these three: AdminNotificationCategory has no MARKETING
  // member, and coupon changes do not raise an operator notification. They are
  // audit events only.
  COUPON_CREATED: {
    code: 'A013',
    en: 'Coupon created',
    hi: 'कूपन बनाया गया',
  },
  COUPON_UPDATED: {
    code: 'A014',
    en: 'Coupon updated',
    hi: 'कूपन बदला गया',
  },
  COUPON_DELETED: {
    code: 'A015',
    en: 'Coupon deleted',
    hi: 'कूपन हटाया गया',
    severity: AdminNotificationSeverity.WARNING,
  },
  REVIEW_HIDDEN: {
    code: 'A016',
    en: 'Review hidden by moderation',
    hi: 'समीक्षा छिपाई गई',
    severity: AdminNotificationSeverity.WARNING,
  },
  REVIEW_RESTORED: {
    code: 'A017',
    en: 'Review restored',
    hi: 'समीक्षा वापस दिखाई गई',
  },
  REVIEW_REPORTS_DISMISSED: {
    code: 'A018',
    en: 'Review reports dismissed',
    hi: 'समीक्षा की शिकायतें खारिज कीं',
  },
  HOMEPAGE_VIDEO_UPDATED: {
    code: 'A019',
    en: 'Homepage promotional video updated',
    hi: 'होमपेज का प्रचार वीडियो अपडेट किया गया',
  },
  INFLUENCER_CREATED: { code: 'A020', en: 'Influencer created', hi: 'इन्फ्लुएंसर बनाया गया' },
  INFLUENCER_UPDATED: { code: 'A021', en: 'Influencer updated', hi: 'इन्फ्लुएंसर अपडेट किया गया' },
  COMMISSION_REFUND_RECORDED: { code: 'A023', en: 'Influencer commission refund recorded', hi: 'इन्फ्लुएंसर कमीशन रिफंड दर्ज किया गया' },
  COMMISSION_SETTLED: { code: 'A024', en: 'Influencer commission settled', hi: 'इन्फ्लुएंसर कमीशन का भुगतान दर्ज किया गया' },
  DELIVERY_SETTINGS_UPDATED: { code: 'A025', en: 'Delivery settings updated', hi: 'डिलीवरी सेटिंग अपडेट की गई' },
  DELIVERY_PIN_UPDATED: { code: 'A026', en: 'Delivery PIN override updated', hi: 'डिलीवरी PIN दर अपडेट की गई' },
  DELIVERY_PINCODES_IMPORTED: { code: 'A027', en: 'Delivery PIN coverage imported', hi: 'डिलीवरी PIN कवरेज इम्पोर्ट किया गया' },
  PAYOUT_REQUEST_PROCESSING: { code: 'A028', en: 'Vendor payout request moved to processing', hi: 'विक्रेता भुगतान अनुरोध प्रक्रिया में भेजा गया' },
  PAYOUT_REQUEST_COMPLETED: { code: 'A029', en: 'Vendor payout settled', hi: 'विक्रेता भुगतान निपटाया गया' },
  PAYOUT_REQUEST_REJECTED: { code: 'A030', en: 'Vendor payout request rejected', hi: 'विक्रेता भुगतान अनुरोध अस्वीकार किया गया' },
  ESCROW_RELEASED: { code: 'A031', en: 'Vendor escrow released', hi: 'विक्रेता एस्क्रो जारी किया गया' },
  ENDORSEMENT_CREATED: { code: 'A032', en: 'Featured endorsement created', hi: 'विशेष प्रशंसापत्र बनाया गया' },
  ENDORSEMENT_UPDATED: { code: 'A033', en: 'Featured endorsement updated', hi: 'विशेष प्रशंसापत्र अपडेट किया गया' },
  ENDORSEMENT_PUBLISHED: { code: 'A034', en: 'Featured endorsement published', hi: 'विशेष प्रशंसापत्र प्रकाशित किया गया' },
  ENDORSEMENT_UNPUBLISHED: { code: 'A035', en: 'Featured endorsement unpublished', hi: 'विशेष प्रशंसापत्र अप्रकाशित किया गया' },
  ENDORSEMENT_ARCHIVED: { code: 'A036', en: 'Featured endorsement archived', hi: 'विशेष प्रशंसापत्र संग्रहीत किया गया' },
  HERO_SLIDE_CREATED: { code: 'A060', en: 'Hero slide created', hi: 'हीरो स्लाइड बनाई गई' },
  HERO_SLIDE_UPDATED: { code: 'A061', en: 'Hero slide updated', hi: 'हीरो स्लाइड अपडेट की गई' },
  HERO_SLIDE_PUBLISHED: { code: 'A062', en: 'Hero slide published', hi: 'हीरो स्लाइड प्रकाशित की गई' },
  HERO_SLIDE_UNPUBLISHED: { code: 'A063', en: 'Hero slide unpublished', hi: 'हीरो स्लाइड अप्रकाशित की गई' },
  HERO_SLIDE_ARCHIVED: { code: 'A064', en: 'Hero slide archived', hi: 'हीरो स्लाइड संग्रहीत की गई' },
  HERO_SLIDES_REORDERED: { code: 'A065', en: 'Hero slides reordered', hi: 'हीरो स्लाइड का क्रम बदला गया' },
  HERO_CAROUSEL_SETTINGS_UPDATED: { code: 'A066', en: 'Hero carousel settings updated', hi: 'हीरो कैरोसेल सेटिंग अपडेट की गई' },
  BOOKS_SETUP_SAVED: { code: 'A037', en: 'Kolhan books configured', hi: 'कोल्हान बहीखाता सेटअप किया गया' },
  BOOKS_ONLINE_ORDERS_POSTED: { code: 'A055', en: 'Online orders posted to Kolhan Books', hi: 'ऑनलाइन ऑर्डर Kolhan बहीखाते में दर्ज किए गए' },
  BOOKS_ENTRY_POSTED: { code: 'A038', en: 'Accounting entry posted', hi: 'लेखांकन प्रविष्टि पोस्ट की गई' },
  BOOKS_ENTRY_REVERSED: { code: 'A039', en: 'Accounting entry reversed', hi: 'लेखांकन प्रविष्टि रिवर्स की गई' },
  BOOKS_PERIOD_CLOSED: { code: 'A040', en: 'Accounting period closed', hi: 'लेखांकन अवधि बंद की गई' },
  STOCK_MOVEMENT_RECORDED: { code: 'A041', en: 'Stock movement recorded', hi: 'स्टॉक मूवमेंट दर्ज किया गया' },
  BOOKS_BANK_RECONCILED: { code: 'A042', en: 'Bank statement compared with books', hi: 'बैंक स्टेटमेंट का बहीखाते से मिलान किया गया' },
  BOOKS_REFERENCE_CREATED: { code: 'A043', en: 'Kolhan books reference added', hi: 'कोल्हान बहीखाते का नया रिकॉर्ड जोड़ा गया' },
  EMPLOYEE_CREATED: { code: 'A044', en: 'Employee profile created', hi: 'कर्मचारी प्रोफ़ाइल बनाई गई' },
  EMPLOYEE_UPDATED: { code: 'A045', en: 'Employee profile updated', hi: 'कर्मचारी प्रोफ़ाइल अपडेट की गई' },
  PAYROLL_RECORDED: { code: 'A046', en: 'Payroll record created', hi: 'वेतन रिकॉर्ड बनाया गया' },
  PAYROLL_PAID: { code: 'A047', en: 'Payroll marked as paid', hi: 'वेतन भुगतान दर्ज किया गया' },
  EMPLOYEE_GOAL_SAVED: { code: 'A048', en: 'Employee goal saved', hi: 'कर्मचारी लक्ष्य सहेजा गया' },
  EMPLOYEE_REVIEW_RECORDED: { code: 'A049', en: 'Employee performance review recorded', hi: 'कर्मचारी प्रदर्शन समीक्षा दर्ज की गई' },
  CATALOG_PRODUCT_CREATED: { code: 'A051', en: 'Product created by operations', hi: 'ऑपरेशंस ने उत्पाद बनाया' },
  CATALOG_PRODUCT_UPDATED: { code: 'A052', en: 'Product edited by operations', hi: 'ऑपरेशंस ने उत्पाद बदला' },
  CATALOG_PRODUCT_STATE_CHANGED: { code: 'A053', en: 'Product published, unpublished or archived by operations', hi: 'ऑपरेशंस ने उत्पाद प्रकाशित, अप्रकाशित या संग्रहीत किया' },
  CATALOG_STOCK_UPDATED: { code: 'A054', en: 'Stock updated by operations', hi: 'ऑपरेशंस ने स्टॉक बदला' },
  ORDER_FULFILLMENT_UPDATED: { code: 'A050', en: 'Order fulfilment updated by operations', hi: 'ऑपरेशंस ने ऑर्डर की डिलीवरी स्थिति बदली' },
  LEAD_CREATED: { code: 'A056', en: 'Sales lead added', hi: 'बिक्री लीड जोड़ी गई' },
  LEAD_UPDATED: { code: 'A057', en: 'Sales lead details changed', hi: 'बिक्री लीड का विवरण बदला गया' },
  LEAD_STAGE_CHANGED: { code: 'A058', en: 'Sales lead moved to another stage', hi: 'बिक्री लीड दूसरे चरण में ले जाई गई' },
  LEAD_NOTE_ADDED: { code: 'A059', en: 'Note or call logged on a sales lead', hi: 'बिक्री लीड पर नोट या कॉल दर्ज की गई' },
});

/* ------------------------------------------------------------------ lookup */

export const STATUS_CODES = {
  ...ORDER_EVENTS,
  ...PAYMENT_EVENTS,
  ...VENDOR_EVENTS,
  ...CATALOG_EVENTS,
  ...ADMIN_EVENTS,
} as const;

export type StatusEvent = keyof typeof STATUS_CODES;

const byCode = new Map<string, StatusCodeEntry>(
  Object.values(STATUS_CODES).map((item) => [item.code, item]),
);

/** Resolve a raw `O001` back to its entry — for log readers and support tools. */
export const findByCode = (code: string) => byCode.get(code);

/** Human label for an event in the requested language. */
export const describeEvent = (event: StatusEvent, language: Language = 'en') =>
  STATUS_CODES[event][language];

/** `"O001"` — what gets written to an audit row, status log or notification. */
export const codeOf = (event: StatusEvent) => STATUS_CODES[event].code;

/** `"O001 Order placed by customer"` — for a log line or a status-log note. */
export const labelOf = (event: StatusEvent, language: Language = 'en') =>
  `${STATUS_CODES[event].code} ${STATUS_CODES[event][language]}`;
