// The JSP-IT apps by their ids (repository names), with the name that people see in each language. The server has the
// same table in server/src/services/suite-apps.ts.

export const SUITE_APP_NAMES: Readonly<Record<string, { en: string; fi: string }>> = {
  'business-checklists': { en: 'Business Checklists', fi: 'Tarkistuslistat' },
  'meeting-minutes': { en: 'Meeting Minutes', fi: 'Kokousmuistio' },
  'office-booking': { en: 'Office Booking', fi: 'Tilavaraus' },
  'contract-reminder': { en: 'Contract Reminder', fi: 'Sopimusmuistuttaja' },
  'document-expiry-tracker': { en: 'Document Expiry Tracker', fi: 'Asiakirjaseuranta' },
  'employee-onboarding': { en: 'Employee Onboarding', fi: 'Perehdytys' },
  'quotation-calculator': { en: 'Quotation Calculator', fi: 'Tarjouslaskuri' },
  'business-calendar': { en: 'Business Calendar', fi: 'Vuosikello' },
  'price-list-builder': { en: 'Price List Builder', fi: 'Hinnastotyökalu' },
  'equipment-checkout': { en: 'Equipment Checkout', fi: 'Lainausrekisteri' },
  'handover-log': { en: 'Handover Log', fi: 'Vuoronvaihto' },
  'cashflow-planner': { en: 'Cashflow Planner', fi: 'Kassavirtasuunnittelu' },
  'staff-manager': { en: 'Staff Manager', fi: 'Henkilöstö' },
  timesheet: { en: 'Timesheet', fi: 'Tuntikirjaus' },
  'expense-calculator': { en: 'Expense Calculator', fi: 'Kululaskuri' },
  'csv-excel-toolbox': { en: 'CSV and Excel Toolbox', fi: 'CSV- ja Excel-työkalut' },
  'stock-counter': { en: 'Stock Counter', fi: 'Inventaariolaskuri' },
  'mileage-tracker': { en: 'Mileage Tracker', fi: 'Ajopäiväkirja' },
  'customer-management': { en: 'Customer Management', fi: 'Asiakkuudenhallinta' },
  'project-management': { en: 'Project Management', fi: 'Projektinhallinta' },
  invoicing: { en: 'Invoicing', fi: 'Laskutus' },
  'security-audit-toolkit': { en: 'Security Audit Toolkit', fi: 'Tietoturvakatselmus' },
};

/** The app's name in the language `lang`; for an app that is not in the table the name it gave (`fallback`), else its id. */
export function suiteAppName(app: string, lang: 'en' | 'fi', fallback = ''): string {
  return Object.hasOwn(SUITE_APP_NAMES, app) ? SUITE_APP_NAMES[app]![lang] : fallback || app;
}
