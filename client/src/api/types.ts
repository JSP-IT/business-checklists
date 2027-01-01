export type Role = 'admin' | 'manager' | 'employee';
export type Locale = 'en' | 'fi';
export type CategoryColor = 'teal' | 'blue' | 'indigo' | 'purple' | 'rose' | 'orange' | 'amber' | 'green' | 'slate';
export type ChecklistStatus = 'open' | 'completed' | 'cancelled';
export type ChecklistState = 'open' | 'overdue' | 'completed' | 'cancelled';
export type ItemState = 'done' | 'pending' | 'overdue' | 'skipped';
export type Frequency = 'daily' | 'weekly' | 'monthly' | 'yearly';

export const CATEGORY_COLORS: CategoryColor[] = ['teal', 'blue', 'indigo', 'purple', 'rose', 'orange', 'amber', 'green', 'slate'];

export interface User {
  id: number;
  email: string;
  name: string;
  role: Role;
  locale: Locale;
}

export interface AuthStatus {
  setupRequired: boolean;
  /** The setup page also asks for the code from the server's log: there are accounts, but no administrator has a password. */
  setupCode?: boolean;
  /** Isolated mode: no outbound connections. Told to administrators only. */
  isolated?: boolean;
  user: User | null;
  organizationName?: string;
  /** Password sign-in is available; false with single sign-on only. Missing means true. */
  localLogin?: boolean;
  /** Single sign-on is on; providerName is the name for the sign-in button, or null for a generic text. */
  sso?: { providerName: string | null } | null;
  /** Address of the Business Suite dashboard, or null. */
  suiteUrl?: string | null;
  /** The signed-in user can change their own password. */
  canChangePassword?: boolean;
  /** Single sign-on only and nobody signed in: the sign-in page goes straight to single sign-on. */
  ssoAuto?: boolean;
  /** Single sign-on only and the person has just signed out: the sign-in page says so and waits for a click. */
  signedOut?: boolean;
  /** The suite bar (notification bell and messages) may be shown: ask /api/suite-bar. */
  suiteBar?: boolean;
}

/** An administrators' message of the Business Suite, shown as a banner. */
export interface SuiteBarMessage {
  id: number;
  severity: 'info' | 'warning';
  text: string;
  link: string | null;
}

/** The suite bar from /api/suite-bar: the person's unread notifications and the messages. */
export interface SuiteBarState {
  unread: number;
  unreadText: string;
  complete: boolean;
  panelUrl: string;
  messages: SuiteBarMessage[];
  /** The language the person has chosen in the suite; missing when there is none. */
  language?: Locale;
}

export interface ManagedUser extends User {
  disabled: boolean;
  createdAt: string;
}

export interface DirectoryUser {
  id: number;
  name: string;
  email: string;
}

export interface Category {
  id: number;
  name: string;
  color: CategoryColor;
  templateCount: number;
}

export interface TemplateItem {
  id?: number;
  title: string;
  instructions: string;
  required: boolean;
}

export interface TemplateSummary {
  id: number;
  title: string;
  description: string;
  categoryId: number | null;
  categoryName: string | null;
  categoryColor: CategoryColor | null;
  version: number;
  itemCount: number;
  scheduleCount: number;
  archivedAt: string | null;
  updatedAt: string;
}

export interface TemplateVersionInfo {
  version: number;
  title: string;
  itemCount: number;
  createdAt: string;
  createdByName: string | null;
}

export interface ScheduleInput {
  frequency: Frequency;
  interval: number;
  weekdays: number[];
  monthDay: number | null;
  month: number | null;
  startDate: string;
  endDate: string | null;
  dueOffsetDays: number;
  assigneeId: number | null;
  active: boolean;
}

export interface Schedule extends ScheduleInput {
  id: number;
  templateId: number;
  assigneeName: string | null;
  lastGeneratedOn: string | null;
  nextOccurrences: string[];
}

export interface TemplateDetail extends TemplateSummary {
  items: (TemplateItem & { id: number; position: number })[];
  versions: TemplateVersionInfo[];
  schedules: Schedule[];
  newVersion?: boolean;
}

export interface TemplateVersion {
  version: number;
  title: string;
  description: string;
  createdAt: string;
  items: (TemplateItem & { id: number; position: number })[];
}

export interface ChecklistSummary {
  id: number;
  title: string;
  categoryId: number | null;
  categoryName: string | null;
  categoryColor: CategoryColor | null;
  assigneeId: number | null;
  assigneeName: string | null;
  dueDate: string;
  status: ChecklistStatus;
  state: ChecklistState;
  templateId: number | null;
  templateVersion: number | null;
  scheduleId: number | null;
  occurrenceDate: string | null;
  itemCount: number;
  doneCount: number;
  requiredCount: number;
  requiredDoneCount: number;
  completedAt: string | null;
  completedByName: string;
  createdAt: string;
}

export interface ChecklistItem {
  id: number;
  position: number;
  title: string;
  instructions: string;
  required: boolean;
  done: boolean;
  doneAt: string | null;
  doneByName: string;
  note: string;
  state: ItemState;
  /** The app whose file the item was imported from, or null. */
  sourceApp: string | null;
  /** An http or https address in that app, or null. */
  sourceUrl: string | null;
}

export interface Comment {
  id: number;
  userId: number | null;
  authorName: string;
  body: string;
  createdAt: string;
}

/** Where a checklist came from when another app of Business Suite sent it as a task. */
export interface ChecklistSource {
  app: string;
  appName: string;
  title: string;
  url: string | null;
}

/** One task that a file proposes. */
export interface ProposedTask {
  sourceId: string;
  title: string;
  instructions: string;
  /** Set when the task is in the app already; the checklist is null when the person may not open it. */
  imported: { checklist: { id: number; title: string; status: ChecklistStatus } | null } | null;
}

/** From a discrepancy of a stock count (POST /api/discrepancy-tasks/preview). Quantities are texts with the unit. */
export interface DiscrepancyTask extends ProposedTask {
  kind: 'missing' | 'surplus' | 'not_listed';
  product: { sku: string; barcode: string; name: string; location: string; unit: string };
  /** Null when the product was not on the list. */
  expected: string | null;
  /** Null when the product was not counted. */
  counted: string | null;
  difference: string;
}

/** From a corrective action of a security review (POST /api/corrective-actions/preview). */
export interface ActionTask extends ProposedTask {
  severity: 'critical' | 'high' | 'medium' | 'low';
  risk: { number: number; title: string };
  dueOn: string | null;
  /** Opens the risk, or null. */
  url: string | null;
  /** The instructions of the file were too long for a task. */
  shortened: boolean;
}

export interface TaskImportPreview {
  /** The stock count, when the file is of one. */
  count?: { name: string; completedAt: string };
  /** When the corrective actions were saved, when the file is of them. */
  exportedAt?: string;
  checklistTitle: string;
  tasks: (DiscrepancyTask | ActionTask)[];
  /** The open checklists that the person may add the tasks to. */
  destinations: { id: number; title: string; dueDate: string; assigneeName: string | null }[];
}

export interface ImportedTasks {
  /** Null when nothing was created. */
  checklistId: number | null;
  created: number;
  alreadyImported: string[];
}

export interface ChecklistDetail extends ChecklistSummary {
  description: string;
  completionNote: string;
  createdByName: string | null;
  templateCurrentVersion: number | null;
  source: ChecklistSource | null;
  items: ChecklistItem[];
  comments: Comment[];
  permissions: { canWork: boolean; canManage: boolean; canDelete: boolean };
}

export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface Dashboard {
  today: string;
  counts: { overdue: number; dueToday: number; open: number; completedThisWeek: number };
  mine: ChecklistSummary[];
  shared: ChecklistSummary[];
  overdue: ChecklistSummary[];
  recentlyCompleted: ChecklistSummary[];
  upcoming: { date: string; templateId: number; title: string; assigneeName: string | null }[];
}
