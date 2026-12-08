// The apps of JSP-IT Business Suite, by their ids (repository names), for showing where something came from.

const SUITE_APP_NAMES: Readonly<Record<string, string>> = {
  'business-calendar': 'Business Calendar',
  'business-checklists': 'Business Checklists',
  'contract-reminder': 'Contract Reminder',
  'document-expiry-tracker': 'Document Expiry Tracker',
  'employee-onboarding': 'Employee Onboarding',
  'meeting-minutes': 'Meeting Minutes',
  'office-booking': 'Office Booking',
  'price-list-builder': 'Price List Builder',
  'quotation-calculator': 'Quotation Calculator',
};

/** The display name of a suite app (the product names are not translated), or the id itself for an unknown app. */
export function suiteAppName(app: string): string {
  return Object.hasOwn(SUITE_APP_NAMES, app) ? SUITE_APP_NAMES[app]! : app;
}
