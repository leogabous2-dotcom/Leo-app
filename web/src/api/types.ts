export type User = {
  id: string;
  email: string;
  name: string;
  role: "owner" | "employee";
  currency: string;
  timezone: string;
  createdAt: string;
};

export type SkillLevelValue = "certified" | "training";

export type SkillLevel = {
  workAreaId: string;
  level: SkillLevelValue;
};

export type LanguageLevel = {
  language: string;
  level: SkillLevelValue;
};

export type Employee = {
  id: string;
  name: string;
  roleTitle: string | null;
  phone: string | null;
  email: string | null;
  active: boolean;
  startedOn: string | null;
  /** Month-day `MM-DD`, or null. */
  birthday: string | null;
  /** Stockholm date `YYYY-MM-DD`, or null. Kept in sync with `startedOn`. */
  startDate: string | null;
  skills: string;
  goals: string;
  workAreaIds: string[];
  skillLevels?: SkillLevel[];
  languageLevels?: LanguageLevel[];
  /** Stockholm date YYYY-MM-DD, or null when Leo has never logged a 1:1. */
  lastOneOnOneOn: string | null;
  /** Calendar-day threshold. Default 14. */
  oneOnOneIntervalDays: number;
  /** Stockholm calendar days since lastOneOnOneOn. Null when there has never been one. */
  daysSinceLastOneOnOne: number | null;
  /** True when lastOneOnOneOn is null or daysSinceLastOneOnOne >= oneOnOneIntervalDays. */
  oneOnOneOverdue: boolean;
  /** Hide the Introduktion section when every checklist item is done. */
  hideOnboardingWhenDone: boolean;
  createdAt: string;
  updatedAt: string;
};

export type WorkArea = {
  id: string;
  name: string;
  minStaff: number;
  archived: boolean;
  sort: number;
  createdAt: string;
};

export type Shift = {
  id: string;
  employeeId: string;
  startsAt: string;
  endsAt: string;
  workAreaId: string | null;
  note: string | null;
};

export type ShiftTemplate = {
  id: string;
  name: string;
  startTime: string;
  endTime: string;
  overnight: boolean;
  location: string | null;
  createdAt: string;
};

export type AbsenceKind = "sick" | "vab" | "vacation" | "leave" | "other" | "late";

export type Absence = {
  id: string;
  employeeId: string;
  kind: AbsenceKind;
  startsOn: string;
  endsOn: string;
  note: string | null;
  createdAt: string;
};

export type CoachingKind = "praise" | "development" | "one_on_one" | "coaching";

export type CoachingEntry = {
  id: string;
  employeeId: string;
  kind: CoachingKind;
  body: string;
  occurredAt: string;
  createdAt: string;
};

export type FollowUpRepeat = "none" | "daily" | "weekly" | "biweekly" | "every4weeks" | "monthly";

export type FollowUpTag = "escalation" | "callback" | "one_on_one" | "handover";

export type FollowUp = {
  id: string;
  title: string;
  remindAt: string;
  allDay: boolean;
  employeeId: string | null;
  workAreaId: string | null;
  repeat: FollowUpRepeat;
  tag: FollowUpTag | null;
  caseId: string | null;
  vip?: boolean;
  done: boolean;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type SnoozeKind = "hour" | "tomorrow_9" | "next_week";

export type NoteTag = "one_on_one" | "coaching" | "escalation" | "handover";

export type Note = {
  id: string;
  employeeId: string | null;
  workAreaId: string | null;
  tag: NoteTag | null;
  title: string | null;
  body: string;
  pinned: boolean;
  createdAt: string;
  updatedAt: string;
};

export type TaskStatus = "todo" | "in_progress" | "done";
export type TaskPriority = "low" | "normal" | "high";

export type Task = {
  id: string;
  assigneeId: string | null;
  title: string;
  description: string | null;
  status: TaskStatus;
  priority: TaskPriority;
  dueAt: string | null;
  allDay: boolean;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type ChecklistTemplateId = "morning" | "handover";

export type ChecklistItemView = {
  id: string;
  label: string;
  done: boolean;
};

export type ChecklistTemplateView = {
  id: ChecklistTemplateId;
  title: string;
  enabled: boolean;
  items: ChecklistItemView[];
};

export type ChecklistDay = {
  date: string;
  templates: ChecklistTemplateView[];
};

export type ChecklistState = {
  enabled: Record<ChecklistTemplateId, boolean>;
  ticks: Record<string, string[]>;
};

export type AreaPerson = {
  employee: Employee;
  /** Absence today other than late. Excluded from assignedCount. */
  absent: boolean;
  /** Late today. Still counts toward assignedCount. */
  late: boolean;
};

export type AreaCoverage = {
  area: WorkArea;
  people: AreaPerson[];
  assignedCount: number;
  understaffed: boolean;
};

export type TodayBoard = {
  date: string;
  followUps: FollowUp[];
  areas: AreaCoverage[];
  absences: Absence[];
  tasksDue: Task[];
  overdueTasks: Task[];
  shifts: Shift[];
};

export type CoachingSessionKind = "coaching" | "qa" | "praise" | "development";
export type RubricScore = "good" | "needs_work";

export type CoachingRubric = {
  greeting?: RubricScore;
  resolution?: RubricScore;
  documentation?: RubricScore;
};

export type CoachingSession = {
  id: string;
  employeeId: string;
  date: string;
  kind: CoachingSessionKind;
  caseId?: string | null;
  score?: number | null;
  rubric?: CoachingRubric | null;
  notes: string;
  actionItems?: string | null;
  followUpReminderId?: string | null;
  createdAt: string;
  updatedAt: string;
};

export type CoachingSessionWrite = {
  employeeId?: string;
  date?: string;
  kind?: CoachingSessionKind;
  caseId?: string | null;
  score?: number | null;
  rubric?: CoachingRubric | null;
  notes?: string;
  actionItems?: string | null;
  createFollowUp?: boolean;
};

export type KpiEntry = {
  id: string;
  date: string;
  employeeId?: string | null;
  workAreaId?: string | null;
  csat?: number | null;
  fcr?: number | null;
  ahtSeconds?: number | null;
  volume?: number | null;
  notes?: string | null;
  createdAt: string;
  updatedAt: string;
};

export type KpiEntryWrite = {
  date?: string;
  employeeId?: string | null;
  workAreaId?: string | null;
  csat?: number | null;
  fcr?: number | null;
  ahtSeconds?: number | null;
  volume?: number | null;
  notes?: string | null;
};

export type OnboardingTemplateItem = {
  label: string;
  category?: string | null;
  dueDayOffset?: number | null;
  sortOrder: number;
};

export type OnboardingItem = {
  id: string;
  employeeId: string;
  label: string;
  category?: string | null;
  dueDayOffset?: number | null;
  done: boolean;
  doneAt?: string | null;
  sortOrder: number;
};

export type OnboardingItemWrite = {
  employeeId?: string;
  label?: string;
  category?: string | null;
  dueDayOffset?: number | null;
  done?: boolean;
  sortOrder?: number;
};

export type EmployeeDetail = Employee & {
  upcomingShifts: Shift[];
  openTasks: Task[];
  latestNotes: Note[];
  coaching: CoachingEntry[];
  coachingSessions: CoachingSession[];
  kpiEntries: KpiEntry[];
  onboardingItems: OnboardingItem[];
  absences: Absence[];
  openFollowUps: FollowUp[];
};

export type Page<T> = { items: T[]; nextCursor: string | null };

export type TaskWrite = {
  title?: string;
  description?: string | null;
  priority?: TaskPriority;
  dueAt?: string | null;
  allDay?: boolean;
  assigneeId?: string | null;
  status?: TaskStatus;
};

export type EmployeeWrite = {
  name?: string;
  roleTitle?: string | null;
  phone?: string | null;
  email?: string | null;
  startedOn?: string | null;
  startDate?: string | null;
  birthday?: string | null;
  skills?: string;
  goals?: string;
  workAreaIds?: string[];
  skillLevels?: SkillLevel[];
  languageLevels?: LanguageLevel[];
  hideOnboardingWhenDone?: boolean;
};

export type WorkAreaWrite = {
  name?: string;
  minStaff?: number;
  archived?: boolean;
};

export type ShiftWrite = {
  employeeId?: string;
  startsAt?: string;
  endsAt?: string;
  workAreaId?: string | null;
  note?: string | null;
};

export type TemplateWrite = {
  name?: string;
  startTime?: string;
  endTime?: string;
  location?: string | null;
};

export type AbsenceWrite = {
  employeeId?: string;
  kind?: AbsenceKind;
  startsOn?: string;
  endsOn?: string;
  note?: string | null;
};

export type CoachingWrite = {
  employeeId: string;
  kind: CoachingKind;
  body: string;
  occurredAt?: string;
  remindEveryWeeks?: 2 | 4 | null;
};

export type FollowUpWrite = {
  title?: string;
  remindAt?: string | null;
  allDay?: boolean;
  employeeId?: string | null;
  workAreaId?: string | null;
  repeat?: FollowUpRepeat;
  tag?: FollowUpTag | null;
  caseId?: string | null;
  vip?: boolean;
  done?: boolean;
};

export type NoteWrite = {
  body?: string;
  title?: string | null;
  employeeId?: string | null;
  workAreaId?: string | null;
  tag?: NoteTag | null;
  pinned?: boolean;
};

export type Incident = {
  id: string;
  title: string;
  startedAt: string;
  resolvedAt: string | null;
  workAreaIds: string[];
  workaround: string;
  ticketId?: string | null;
  createdAt: string;
  updatedAt: string;
};

export type IncidentWrite = {
  title?: string;
  startedAt?: string;
  resolvedAt?: string | null;
  workAreaIds?: string[];
  workaround?: string;
  ticketId?: string | null;
};

export type BreakKind = "break" | "lunch";

export type BreakSlot = {
  id: string;
  employeeId: string;
  date: string;
  kind: BreakKind;
  startsAt: string;
  endsAt: string;
  workAreaId?: string | null;
  createdAt: string;
  updatedAt: string;
};

export type BreakWrite = {
  employeeId?: string;
  date?: string;
  kind?: BreakKind;
  startsAt?: string;
  endsAt?: string;
  workAreaId?: string | null;
};

export type ResponseTemplate = {
  id: string;
  title: string;
  category: string;
  body: string;
  usageCount: number;
  lastUsedAt: string | null;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
};

export type ResponseTemplateWrite = {
  title?: string;
  category?: string;
  body?: string;
  sortOrder?: number;
};

export type NoteQuery = {
  q?: string;
  employeeId?: string;
  workAreaId?: string;
  tag?: NoteTag;
};

export type QuickCaptureStatus = "inbox" | "converted" | "dismissed";
export type QuickCaptureTarget = "reminder" | "task" | "note";

export type QuickCapture = {
  id: string;
  text: string;
  createdAt: string;
  status: QuickCaptureStatus;
  convertedTo?: { type: QuickCaptureTarget; id: string } | null;
};

export type TeamPulseMood = "calm" | "normal" | "busy";

export type TeamPulse = {
  id: string;
  date: string;
  mood: TeamPulseMood;
  note?: string;
  updatedAt: string;
};

export type ContactTrend = {
  id: string;
  label: string;
  workAreaId?: string | null;
  archived: boolean;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
};

export type ContactTrendWrite = {
  label?: string;
  workAreaId?: string | null;
  archived?: boolean;
  sortOrder?: number;
};

export type ContactTrendCount = {
  trendId: string;
  weekStart: string;
  count: number;
};

export type EscalationContact = {
  id: string;
  name: string;
  area: string;
  contact: string;
  notes?: string;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
};

export type EscalationContactWrite = {
  name?: string;
  area?: string;
  contact?: string;
  notes?: string;
  sortOrder?: number;
};

export type LeoApi = {
  me: () => Promise<{ user: User }>;
  login: (email: string, password: string) => Promise<{ user: User }>;
  logout: () => Promise<void>;
  logoutAll: () => Promise<void>;

  today: (date?: string) => Promise<TodayBoard>;
  handover: (date?: string) => Promise<string>;

  tasks: () => Promise<Task[]>;
  createTask: (body: TaskWrite) => Promise<Task>;
  patchTask: (id: string, body: TaskWrite) => Promise<Task>;
  deleteTask: (id: string) => Promise<void>;

  employees: (query?: { active?: "true" | "false" }) => Promise<Employee[]>;
  employee: (id: string) => Promise<EmployeeDetail>;
  createEmployee: (body: EmployeeWrite) => Promise<Employee>;
  patchEmployee: (id: string, body: EmployeeWrite) => Promise<Employee>;
  archiveEmployee: (id: string) => Promise<Employee>;
  restoreEmployee: (id: string) => Promise<Employee>;

  workAreas: () => Promise<WorkArea[]>;
  createWorkArea: (body: WorkAreaWrite) => Promise<WorkArea>;
  patchWorkArea: (id: string, body: WorkAreaWrite) => Promise<WorkArea>;

  shifts: (query?: { from?: string; to?: string; employeeId?: string }) => Promise<Shift[]>;
  createShift: (body: ShiftWrite) => Promise<Shift>;
  patchShift: (id: string, body: ShiftWrite) => Promise<Shift>;
  deleteShift: (id: string) => Promise<void>;

  templates: () => Promise<ShiftTemplate[]>;
  createTemplate: (body: TemplateWrite) => Promise<ShiftTemplate>;
  patchTemplate: (id: string, body: TemplateWrite) => Promise<ShiftTemplate>;
  deleteTemplate: (id: string) => Promise<void>;

  absences: (query?: { employeeId?: string }) => Promise<Absence[]>;
  createAbsence: (body: AbsenceWrite) => Promise<Absence>;
  patchAbsence: (id: string, body: AbsenceWrite) => Promise<Absence>;
  deleteAbsence: (id: string) => Promise<void>;

  createCoaching: (body: CoachingWrite) => Promise<{ entry: CoachingEntry; followUp: FollowUp | null }>;
  deleteCoaching: (id: string) => Promise<void>;

  followUps: () => Promise<FollowUp[]>;
  createFollowUp: (body: FollowUpWrite) => Promise<FollowUp>;
  patchFollowUp: (id: string, body: FollowUpWrite) => Promise<FollowUp>;
  completeFollowUp: (id: string) => Promise<{ completed: FollowUp; next: FollowUp | null }>;
  snoozeFollowUp: (id: string, kind: SnoozeKind) => Promise<FollowUp>;
  deleteFollowUp: (id: string) => Promise<void>;

  notes: (query?: NoteQuery) => Promise<Note[]>;
  createNote: (body: NoteWrite) => Promise<Note>;
  patchNote: (id: string, body: NoteWrite) => Promise<Note>;
  deleteNote: (id: string) => Promise<void>;

  checklist: (date: string) => Promise<ChecklistDay>;
  setChecklistItem: (date: string, itemId: string, done: boolean) => Promise<ChecklistDay>;
  setChecklistEnabled: (id: ChecklistTemplateId, enabled: boolean) => Promise<ChecklistDay>;

  responseTemplates: () => Promise<ResponseTemplate[]>;
  createResponseTemplate: (body: ResponseTemplateWrite) => Promise<ResponseTemplate>;
  patchResponseTemplate: (id: string, body: ResponseTemplateWrite) => Promise<ResponseTemplate>;
  deleteResponseTemplate: (id: string) => Promise<void>;
  useResponseTemplate: (id: string) => Promise<ResponseTemplate>;

  coachingSessions: (query?: { employeeId?: string }) => Promise<CoachingSession[]>;
  createCoachingSession: (body: CoachingSessionWrite) => Promise<{ session: CoachingSession; followUp: FollowUp | null }>;
  patchCoachingSession: (id: string, body: CoachingSessionWrite) => Promise<{ session: CoachingSession; followUp: FollowUp | null }>;
  deleteCoachingSession: (id: string) => Promise<void>;
  createCoachingFollowUp: (id: string) => Promise<{ session: CoachingSession; followUp: FollowUp }>;

  kpiEntries: (query?: { employeeId?: string | null }) => Promise<KpiEntry[]>;
  createKpiEntry: (body: KpiEntryWrite) => Promise<KpiEntry>;
  patchKpiEntry: (id: string, body: KpiEntryWrite) => Promise<KpiEntry>;
  deleteKpiEntry: (id: string) => Promise<void>;

  onboardingItems: (employeeId: string) => Promise<OnboardingItem[]>;
  seedOnboarding: (employeeId: string) => Promise<OnboardingItem[]>;
  createOnboardingItem: (body: OnboardingItemWrite) => Promise<OnboardingItem>;
  patchOnboardingItem: (id: string, body: OnboardingItemWrite) => Promise<OnboardingItem>;
  deleteOnboardingItem: (id: string) => Promise<void>;
  setOnboardingHidden: (employeeId: string, hidden: boolean) => Promise<Employee>;

  onboardingTemplate: () => Promise<OnboardingTemplateItem[]>;
  saveOnboardingTemplate: (items: OnboardingTemplateItem[]) => Promise<OnboardingTemplateItem[]>;

  incidents: () => Promise<Incident[]>;
  createIncident: (body: IncidentWrite) => Promise<Incident>;
  patchIncident: (id: string, body: IncidentWrite) => Promise<Incident>;
  deleteIncident: (id: string) => Promise<void>;

  breaks: (query?: { date?: string; employeeId?: string }) => Promise<BreakSlot[]>;
  createBreak: (body: BreakWrite) => Promise<BreakSlot>;
  patchBreak: (id: string, body: BreakWrite) => Promise<BreakSlot>;
  deleteBreak: (id: string) => Promise<void>;

  quickCaptures: () => Promise<QuickCapture[]>;
  createQuickCapture: (text: string) => Promise<QuickCapture>;
  convertQuickCapture: (id: string, convertedTo: { type: QuickCaptureTarget; id: string }) => Promise<QuickCapture>;
  dismissQuickCapture: (id: string) => Promise<QuickCapture>;
  restoreQuickCapture: (id: string) => Promise<QuickCapture>;

  teamPulses: () => Promise<TeamPulse[]>;
  teamPulse: (date?: string) => Promise<TeamPulse | null>;
  upsertTeamPulse: (date: string, mood: TeamPulseMood | null, note?: string | null) => Promise<TeamPulse | null>;

  contactTrends: () => Promise<ContactTrend[]>;
  createContactTrend: (body: ContactTrendWrite) => Promise<ContactTrend>;
  patchContactTrend: (id: string, body: ContactTrendWrite) => Promise<ContactTrend>;
  contactTrendCounts: (weekStart?: string) => Promise<ContactTrendCount[]>;
  bumpContactTrend: (trendId: string, weekStart: string, delta: number) => Promise<ContactTrendCount>;
  resetContactTrendWeek: (weekStart: string) => Promise<void>;

  escalationContacts: () => Promise<EscalationContact[]>;
  createEscalationContact: (body: EscalationContactWrite) => Promise<EscalationContact>;
  patchEscalationContact: (id: string, body: EscalationContactWrite) => Promise<EscalationContact>;
  deleteEscalationContact: (id: string) => Promise<void>;
};
