import type { StickyWeek } from "../../modules/day-card-notification";
/** initial: avatar harfi (hesap adının baş harfi; eski sunucuda yok) */
/** Ekip hiyerarşisi çerçevesi (gruba özel): altın en üst ekip */
export type Tier = "gold" | "silver" | "bronze";
export type PublicUser = { id: string; name: string; username: string | null; imageUrl: string | null; initial?: string };
export type Me = PublicUser & { nameConfirmed: boolean };
export type Period = { dayKey: string; start: string; deadline: string; nextStart: string };
export type PenaltyMode = "FIXED" | "PER_PAGE" | "HYBRID";

export type Book = { id: string; title: string; targetPages: number; minPages: number };
/** Okuma hesabı: sayfa ya da süre (MINUTES: hedef / alt sınır / okunan dakika, 15'in katları; eski sunucuda yok) */
export type ReadUnit = "PAGES" | "MINUTES";
export type Rules = { penaltyMode: PenaltyMode; readUnit?: ReadUnit; targetPages: number; minPages: number; penaltyAmount: number; minDiscount: number; books: Book[]; /** Karma cezada alt sınırın altında okunan sayfa (15 dk) başına indirim (TL; eski sunucuda yok) */ pageDiscount?: number };

/** Süreyi okunur yazar: 45 dk, 1 sa, 1 sa 15 dk */
export function formatMinutes(min: number) {
  const h = Math.floor(min / 60);
  const m = min % 60;
  if (!h) return `${m} dk`;
  return m ? `${h} sa ${m} dk` : `${h} sa`;
}
/** Miktarı birimiyle yazar: "50 sf" ya da "1 sa 15 dk"; long: "50 sayfa" */
export function formatAmount(n: number, unit: ReadUnit | null | undefined, long = false) {
  if (unit === "MINUTES") return formatMinutes(n);
  return long ? `${n} sayfa` : `${n} sf`;
}
/**
 * Bab hesabı: Cevşen-i Kebîr sayfa değil bab ile okunur (toplam 100 bab; 5 bab = 1 sayfa).
 * Eserin miktarları bab; günün toplamında sayfaya çevrilir. Saat hesabında bab yoktur.
 */
export const BAB_PER_PAGE = 5;
export const BAB_BOOKS = ["Cevşen-i Kebîr"];
export const isBabBook = (title: string, unit?: ReadUnit | null) => unit !== "MINUTES" && BAB_BOOKS.includes(title.trim());
export const toPages = (n: number, bab?: boolean) => (bab ? Math.round(n / BAB_PER_PAGE) : n);
/** Eser miktarı birimiyle: bab eserinde "25 bab" */
export function formatBookAmount(n: number, unit: ReadUnit | null | undefined, bab?: boolean, long = false) {
  return bab ? `${n} bab` : formatAmount(n, unit, long);
}
export type BookLog = { id: string; title: string; pages: number | null; target: number; min: number; /** başka gruplarla "aynı eser" bağı */ linked?: string[]; /** miktarlar bab (5 bab = 1 sayfa) */ bab?: boolean };

/** Eser listesi yoksa (eski gruplar) toplam hedef tek eser sayılır */
export function booksOf(r: { targetPages: number; minPages: number; books?: unknown }): Book[] {
  const b = Array.isArray(r.books) ? (r.books as Book[]) : [];
  return b.length ? b : [{ id: "genel", title: "Günlük okuma", targetPages: r.targetPages, minPages: r.minPages }];
}
export type Team = Rules & { id: string; name: string; position: number };

export type Group = Rules & {
  id: string;
  name: string;
  createdAt?: string;
  description: string | null;
  visibility: "PUBLIC" | "PRIVATE";
  chatPolicy: "ALL" | "ADMINS";
  teamsEnabled: boolean;
  shareProgress: boolean;
  teams: Team[];
  ownerId: string;
  iban: string;
  ibanName: string;
  startMinute: number;
  /** Hesap dönemi (eski sunucuda yok): günlük ya da haftalık; haftalıkta hesap günü (0 = Pazar) */
  periodType?: "DAILY" | "WEEKLY";
  weekDay?: number;
  deadlineMinute: number;
  reminderHours: number;
  dueOffsetDays?: number;
  kickOnExpire?: boolean;
  nameDisplay?: "ENTERED" | "ACCOUNT" | "BOTH";
  badgesEnabled?: boolean;
  /** Görünüm ayarları (eski sunucuda yok) */
  streaksEnabled?: boolean;
  framesEnabled?: boolean;
  dayDetails?: boolean;
  tzOffset: number;
};

export type Member = {
  id: string;
  groupId: string;
  userId: string;
  role: "ADMIN" | "MEMBER";
  teamId: string | null;
  joinedAt: string;
  user: PublicUser;
  /** Gruba özel etkin rozet (yalnızca üyelere gelir) */
  badge?: BadgeTag | null;
  streak?: StreakTag | null;
  tier?: Tier | null;
};

export type ReadingLog = { userId: string; dayKey: string; pages: number; requiredPages: number; minPages: number };

export type DayPerson = { id: string; name: string; imageUrl: string | null; initial?: string; pages: number | null; required: number; unit?: ReadUnit; kefaret?: number; tier?: Tier; streak?: StreakTag | null; badge?: BadgeTag | null };
/** Süren kefaret okuması: hedefin üstüne ek sayfa, her gün indirimin bir payını kazandırır */
export type DayKefaret = {
  planId: string;
  dailyExtra: number;
  days: number;
  doneDays: number;
  discountTotal: number;
  earned: number;
  startDay: string;
  /** Eski sunucuda yok */
  discountPercent?: number;
  usedDays?: string[];
  /** Esere düşen ek okuma (eser id → ek sayfa/dakika) */
  shares?: Record<string, number>;
};
export type DayCard = {
  dayKey: string;
  start: string;
  deadline: string;
  open: boolean;
  read: DayPerson[];
  min: DayPerson[];
  none: DayPerson[];
  pending: DayPerson[];
  me: {
    eligible: boolean;
    pages: number | null;
    target: number;
    min: number;
    /** Okuma hesabı (saat hesabında pages/target/min dakika; eski sunucuda yok) */
    unit?: ReadUnit;
    teamName: string | null;
    books: BookLog[];
    /** Bu gün kefaret okuması bildirildiyse ek sayfa (eski sunucuda yok) */
    kefaret?: number;
    plan?: DayKefaret | null;
    /** Butonlarda gösterilen ceza: alt sınır / okumadı (eski sunucuda yok) */
    fine?: { min: number; none: number };
  } | null;
  /** O günün toplam cezası (eski sunucuda yok) */
  penaltyTotal?: number;
  penaltyFinal?: boolean;
  /** Ayrıntı kapalı: read = bildirenler, pending = bildirmeyenler */
  simple?: boolean;
  /** Haftalık kart (eski sunucuda yok): hesap günü (0 = Pazar), hesaba kalan gün, günlük hedef / alt sınır */
  /** Haftalık grup: kişi sırasıyla 7 günlük çubuk ("g" hedef, "o" alt sınır, "r" okumadı, "." boş) */
  weekBar?: string[];
  /** weekBar içinde kullanıcının kendi sırası */
  weekBarMe?: number;
  /** Kullanıcının kimliği */
  meId?: string;
  weekly?: { weekDay: number; daysLeft: number; daily: number; dailyMin: number; today?: "all" | "min" | "none" | null; todayBooks?: Record<string, number | null>; marks?: Record<string, (number | null)[]>; presses?: number; lastOp?: "add" | "erase" | null; erase?: number; sticky?: StickyWeek };
};

export type Stats = { read: number; min: number; none: number; pages: number; minutes?: number };
/** Haftalık grupta bir hafta: başlangıç günü, hesap günü, durum */
export type WeekCell = { start: string; end: string; c: string };
export type HistoryRow = { start: string; cells: string; stats: Stats; weeks?: WeekCell[] };
export type HistoryRange = "7d" | "1m" | "3m" | "1y" | "all";
/** streak: bugünden geriye kesintisiz okunan gün sayısı */
/** fullStreak: üst üste tam (hedef) okunan gün; eski sunucuda yok */
export type MyHistory = { all: (HistoryRow & { streak?: number; fullStreak?: number }) | null; groups: (HistoryRow & { streak?: number; fullStreak?: number; tier?: Tier | null; weekly?: boolean; group: { id: string; name: string } })[] };
/** Okuma serisi (3 gün ve üstü); full: tam okuma serisi */
export type StreakTag = { n: number; full: boolean; w?: boolean };
export type GroupHistory = { limited: boolean; weekly?: boolean; rows: (HistoryRow & { user: PublicUser; me: boolean; streak?: StreakTag | null; tier?: Tier | null })[] };
export type PenaltyStatus = "UNPAID" | "IN_DUE" | "PAID" | "WAIVED";
export type Penalty = { id: string; userId: string; dayKey: string; amount: number; originalAmount?: number | null; pagesRead: number; requiredPages: number; status: PenaltyStatus; user?: PublicUser };
export type DueStatus = "PENDING" | "SUBMITTED" | "OVERDUE" | "CONFIRMED" | "EXPIRED" | "CANCELLED";
/** Vade bilgisi; ek süre / karar süresi alanları eski sunucuda yok */
export type DueInfo = { dueAt: string; status: DueStatus; originalDueAt?: string | null; extensions?: number; decisionUntil?: string | null };
export type Due = DueInfo & { id: string; userId: string; amount: number; paymentNote: string | null; user?: PublicUser };

export type MeResponse = {
  user: Me;
  badge: number;
  /** Okunmamış mesajı olan grup sayısı (eski sunucuda yok) */
  unreadGroups?: number;
  money: {
    unpaidTotal: number;
    dues: (Due & { groupId: string; group: { name: string; tzOffset: number } })[];
    debts?: Debt[];
  };
  groups: {
    group: Pick<Group, "id" | "name" | "startMinute" | "deadlineMinute" | "visibility">;
    role: Member["role"];
    rules: Rules & { teamName: string | null };
    period: Period;
    open: Period | null;
    card: DayCard;
  }[];
};

type GroupWithCount = Group & { _count: { members: number } };
type TeamRules = Pick<Rules, "targetPages" | "minPages" | "penaltyMode" | "penaltyAmount" | "minDiscount" | "pageDiscount"> & { id: string; name: string; books?: unknown };
export type GroupToday = {
  groupId: string;
  dayKey: string;
  deadline: string;
  open: boolean;
  reported: number;
  myPages: number | null;
  myTarget: number;
  myMin: number;
  /** Okuma hesabı (eski sunucuda yok) */
  unit?: ReadUnit;
  teamName: string | null;
  /** Kişinin bu gruptaki eserleri (eski sunucuda yok) */
  books?: string[];
  penalty: string;
  /** Kartta tek satırlık özet için kısa ceza yazısı; okunmamış mesaj sayısı (eski sunucuda yok) */
  penaltyShort?: string;
  unread?: number;
  debt: number;
  due?: (DueInfo & { id: string; amount: number }) | null;
};
export type GroupsResponse = {
  mine: { role: Member["role"]; teamId: string | null; group: GroupWithCount & { teams?: TeamRules[] } }[];
  /** Eski sunucuda yok */
  today?: GroupToday[];
  publicGroups: (GroupWithCount & { owner: { name: string }; teams: TeamRules[] })[];
  requestedIds: string[];
};

export type GroupDetailResponse =
  | { private: true; group: { id: string; name: string } }
  | {
      private?: undefined;
      group: Group & { owner: { name: string }; members: Member[] };
      me: Member | null;
      myRules: (Rules & { teamName: string | null }) | null;
      invite: { id: string; inviter: PublicUser } | null;
      request: { id: string } | null;
      teamChange: { team: { name: string } } | null;
      board: {
        period: Period;
        open: Period | null;
        days: string[];
        dayStarts: Record<string, string>;
        logs: ReadingLog[];
        penalties: Penalty[];
        dues: Due[];
      } | null;
    };

export type AdminResponse = {
  group: Group;
  /** Grubun varsayılan vadesi (ay sonu ± gün); eski sunucuda yok */
  defaultDueAt?: string;
  members: Member[];
  requests: { id: string; message: string | null; teamId: string | null; user: PublicUser }[];
  teamChanges: { id: string; userId: string; user: PublicUser; team: { name: string } }[];
  invites: { id: string; invitee: PublicUser }[];
  dues: Due[];
  unpaidPenalties: Penalty[];
  money: Record<string, { unpaid: number; inDue: number }>;
};

export type NotificationsResponse = {
  invites: { id: string; inviter: PublicUser; group: GroupWithCount & { teams: { id: string; name: string }[] } }[];
  notes: { id: string; title: string; body: string; url: string | null; read: boolean; createdAt: string }[];
};

export type ProfileResponse = {
  user: Me & { email: string | null };
  stats: { totalPages: number; totalMinutes?: number; readDays: number; totalPenalty: number; activeGroups: number };
};

export type ActionResult = { ok?: boolean; error?: string; message?: string; id?: string };

export type PollView = { id: string; question: string; multiple: boolean; voters: number; options: { id: string; text: string; votes: number; mine: boolean; names: string[] }[] };
export type BadgeTag = { kind: "GOOD" | "BAD"; label: string };
export type BadgeView = {
  id: string;
  event: "VOTE" | "AWARD" | "END";
  kind: "GOOD" | "BAD";
  status: "VOTING" | "ACTIVE" | "ENDED" | "CANCELLED";
  label: string | null;
  user: { id: string; name: string; imageUrl: string | null };
  isMe: boolean;
  voteUntil: string | null;
  voting: boolean;
  voters: number;
  options: { id: string; label: string; votes: number; mine: boolean; canDelete: boolean }[];
  canVote: boolean;
  proposed: boolean;
  canRemove: boolean;
};
export type ChatMessage = {
  id: string;
  kind: "TEXT" | "DAY" | "POLL" | "BADGE" | "IMAGE";
  text: string | null;
  createdAt: string;
  user: { id: string; name: string; imageUrl: string | null; initial?: string; badge?: BadgeTag | null; streak?: StreakTag | null; tier?: Tier | null } | null;
  day: DayCard | null;
  poll: PollView | null;
  badge?: BadgeView | null;
  /** İfadeler: ifade başına sayı, benim mi, kimler (eski sunucuda yok) */
  reactions?: { emoji: string; count: number; mine: boolean; names: string[] }[];
  /** Fotoğraf: küçük ve büyük sürüm adresi, gerçek boyut (oran için) */
  image?: { thumb: string; full: string; w: number; h: number } | null;
  /** Yanıtlanan mesajın özeti (eski sunucuda yok) */
  reply?: { id: string; userId: string | null; name: string; text: string } | null;
  pending?: boolean;
  failed?: boolean;
  /** Fotoğraf yüklenirken ilerleme (0-1) */
  progress?: number;
};
export type Debt = { group: { id: string; name: string; iban: string; ibanName: string }; amount: number; due: (DueInfo & { id: string; amount: number }) | null };
export type GroupCash = {
  expected: number;
  /** Kurulduğundan beri kasaya giren; vadeli bekleyen toplam (eski sunucuda yok) */
  paidTotal?: number;
  inDue?: number;
  inDueCount?: number;
  nextDueAt?: string | null;
  myDebt: number;
  myDue: (DueInfo & { id: string; amount: number }) | null;
  defaultDueAt: string;
  iban: string;
  ibanName: string;
};
export type ChatResponse = {
  cursor: number;
  group: { id: string; name: string; chatPolicy: "ALL" | "ADMINS"; memberCount: number; deadlineMinute: number; today?: string };
  kasa?: GroupCash | null;
  todayCard?: DayCard | null;
  me: { userId: string; role: Member["role"]; canPost: boolean; canPhoto?: boolean; observer?: boolean };
  /** Okundu bilgisi: her üyenin sohbeti en son okuduğu an (eski sunucuda yok) */
  reads?: { id: string; name: string; at: string | null }[] | null;
  /** Sohbet bu kadar sessiz kalınca gün kartı en alta taşınır (eski sunucuda yok) */
  cardSinkMs?: number;
  messages: ChatMessage[];
  hasMore: boolean;
};

export const teamsActive = (g: { teamsEnabled: boolean; teams?: unknown[] }) => g.teamsEnabled && (g.teams?.length ?? 0) >= 2;

export function penaltyFor(r: Rules, pages: number) {
  if (pages >= r.targetPages) return 0;
  // Karma: alt sınır cezası; alt sınırın altında tam cezadan okunan her sayfa (15 dk) için indirim, alt sınır cezasının altına inmez
  if (r.penaltyMode === "HYBRID") {
    const atMin = Math.round((r.penaltyAmount * (100 - r.minDiscount)) / 100);
    if (pages >= r.minPages) return atMin;
    return Math.max(atMin, r.penaltyAmount - (r.readUnit === "MINUTES" ? Math.floor(pages / 15) : pages) * (r.pageDiscount ?? 1));
  }
  // Saat hesabında eksik her 15 dakika (başlanan dilim tam sayılır)
  if (r.penaltyMode === "PER_PAGE") return r.penaltyAmount * (r.readUnit === "MINUTES" ? Math.ceil((r.targetPages - pages) / 15) : r.targetPages - pages);
  return pages >= r.minPages ? Math.round((r.penaltyAmount * (100 - r.minDiscount)) / 100) : r.penaltyAmount;
}

export function describePenalty(r: Pick<Rules, "penaltyMode" | "penaltyAmount" | "minDiscount" | "readUnit" | "pageDiscount">) {
  if (r.penaltyMode === "HYBRID") return `${r.penaltyAmount} TL · alt sınırda %${r.minDiscount} indirim · altında okunan ${r.readUnit === "MINUTES" ? "15 dk" : "sayfa"} başına ${r.pageDiscount ?? 1} TL indirim`;
  if (r.penaltyMode === "PER_PAGE") return r.readUnit === "MINUTES" ? `Eksik 15 dk başına ${r.penaltyAmount} TL` : `Eksik sayfa başına ${r.penaltyAmount} TL`;
  return r.minDiscount > 0 ? `${r.penaltyAmount} TL · alt sınırda %${r.minDiscount} indirim` : `${r.penaltyAmount} TL / gün`;
}
