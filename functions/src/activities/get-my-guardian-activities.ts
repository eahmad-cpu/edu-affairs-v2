import { FieldPath, getFirestore } from "firebase-admin/firestore";
import { HttpsError, onCall, type CallableRequest } from "firebase-functions/v2/https";
import { getMyGuardianChildren } from "../guardian/get-my-guardian-children";
import { parseActivityQuestions } from "./activity-registration-questions";

type Row = Record<string, unknown>;
const string = (value: unknown) => typeof value === "string" ? value.trim() : "";
const list = (value: unknown) => Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
const object = (value: unknown): Row => value && typeof value === "object" && !Array.isArray(value) ? value as Row : {};
const safeId = (value: string) => value.length > 0 && value.length <= 200 && !value.includes("/") && value !== "." && value !== "..";
const publicStatuses = new Set(["PUBLISHED", "REGISTRATION_OPEN", "REGISTRATION_CLOSED", "IN_PROGRESS", "COMPLETED"]);

export async function getActiveActivityChildren(request: CallableRequest) {
    if (!request.auth?.uid) throw new HttpsError("unauthenticated", "Authentication required.");
    const db = getFirestore();
    const { children } = await getMyGuardianChildren.run(request);
    if (children.length > 50) throw new HttpsError("resource-exhausted", "Too many linked students.");
    const resolved = await Promise.all(children.map(async (child) => {
      if (!safeId(child.orgId) || !safeId(child.studentId) || !safeId(child.schoolId)) return null;
      const snapshot = await db.collection(`orgs/${child.orgId}/studentEnrollments`).where("studentId", "==", child.studentId).limit(101).get();
      if (snapshot.size > 100) throw new HttpsError("resource-exhausted", "Too many student enrollment records.");
      const current = snapshot.docs.map((doc) => doc.data() as Row)
        .filter((row) => row.status === "ACTIVE" && row.isArchived !== true && (!row.orgId || row.orgId === child.orgId))
        .sort((a, b) => (typeof b.updatedAt === "number" ? b.updatedAt : 0) - (typeof a.updatedAt === "number" ? a.updatedAt : 0))[0];
      if (!current || current.isActive === false || current.active === false || current.schoolId !== child.schoolId || current.academicYearId !== child.academicYearId || (current.gradeId ?? "") !== child.gradeId || (current.classId ?? "") !== child.classId) return null;
      return { ...child, streamId: string(current.streamId) };
    }));
    return resolved.filter((child): child is NonNullable<typeof child> => child !== null);
}

export function activityMatchesChild(activity: Row, child: Awaited<ReturnType<typeof getActiveActivityChildren>>[number]): boolean {
  if (activity.orgId !== child.orgId || activity.schoolId !== child.schoolId || activity.visibility !== "PARENT_VISIBLE" || activity.isArchived === true || activity.isActive === false || activity.active === false || !publicStatuses.has(string(activity.status)) || !activity.academicYearId || activity.academicYearId !== child.academicYearId) return false;
  if (activity.targetAudience != null && (typeof activity.targetAudience !== "object" || Array.isArray(activity.targetAudience))) return false;
  const audience = object(activity.targetAudience);
  if (["schoolIds", "gradeIds", "streamIds", "classIds", "studentIds"].some((key) => audience[key] != null && (!Array.isArray(audience[key]) || (audience[key] as unknown[]).some((item) => typeof item !== "string" || !item.trim())))) return false;
  return ([ ["schoolIds", child.schoolId], ["gradeIds", child.gradeId], ["streamIds", child.streamId], ["classIds", child.classId], ["studentIds", child.studentId] ] as Array<[string, string]>).every(([key, value]) => {
    const selected = list(audience[key]);
    return !selected.length || (!!value && selected.includes(value));
  });
}

export const getMyGuardianActivities = onCall(
  { region: "me-central2", memory: "1GiB", minInstances: 0, cors: true },
  async (request) => {
    const db = getFirestore();
    const activeChildren = await getActiveActivityChildren(request);
    const groups = [...new Set(activeChildren.map((child) => `${child.orgId}\u0000${child.schoolId}`))].sort();
    if (!groups.length) return { items: [], nextCursor: null };
    const input = object(request.data);
    const cursor = input.cursor == null ? null : object(input.cursor);
    const groupIndex = cursor ? cursor.groupIndex : 0;
    const after = cursor ? string(cursor.after) : "";
    if (typeof groupIndex !== "number" || !Number.isInteger(groupIndex) || groupIndex < 0 || groupIndex >= groups.length || (after && !safeId(after))) throw new HttpsError("invalid-argument", "Invalid page cursor.");
    const [orgId, schoolId] = groups[groupIndex].split("\u0000");
    let query = db.collection(`orgs/${orgId}/schoolActivities`).where("schoolId", "==", schoolId).orderBy(FieldPath.documentId()).limit(50);
    if (after) query = query.startAfter(after);
    const page = await query.get();
    const scopedChildren = activeChildren.filter((child) => child.orgId === orgId && child.schoolId === schoolId);
    const items: Array<Record<string, unknown>> = [];
    for (const doc of page.docs) {
      const activity = doc.data() as Row;
      const matchingChildren = scopedChildren.filter((child) => activityMatchesChild(activity, child));
      if (!matchingChildren.length) continue;
      let questions: ReturnType<typeof parseActivityQuestions> = [];
      let formAvailable = true;
      try { questions = parseActivityQuestions(activity.questions); } catch (error) {
        if (!(error instanceof HttpsError)) throw error;
        formAvailable = false;
      }
      const now = Date.now();
      const opens = typeof activity.registrationOpensAt === "number" ? activity.registrationOpensAt : null;
      const closes = typeof activity.registrationClosesAt === "number" ? activity.registrationClosesAt : null;
      const windowOpen = formAvailable && activity.status === "REGISTRATION_OPEN" && activity.registrationMode === "GUARDIAN_REGISTRATION" && (opens === null || opens <= now) && (closes === null || closes >= now);
      const capacity = typeof activity.capacity === "number" && activity.capacity > 0 ? activity.capacity : null;
      const registeredCount = typeof activity.registeredCount === "number" ? activity.registeredCount : 0;
      const full = capacity !== null && registeredCount >= capacity;
      const references = matchingChildren.flatMap((child) => [
        db.doc(`orgs/${orgId}/schoolActivityRegistrations/${doc.id}_${child.studentId}`),
        db.doc(`orgs/${orgId}/schoolActivityResults/${doc.id}_${child.studentId}`),
        db.doc(`orgs/${orgId}/schoolActivityAttendanceRecords/${doc.id}_${child.studentId}`),
      ]);
      const documents = await db.getAll(...references);
      const students = matchingChildren.map((child, index) => {
        const registration = documents[index * 3].data() as Row | undefined;
        const result = documents[index * 3 + 1].data() as Row | undefined;
        const attendance = documents[index * 3 + 2].data() as Row | undefined;
        const validRegistration = registration && registration.activityId === doc.id && registration.studentId === child.studentId && (!registration.orgId || registration.orgId === orgId) && (!registration.schoolId || registration.schoolId === schoolId);
        const validResult = result && result.activityId === doc.id && result.studentId === child.studentId && (!result.orgId || result.orgId === orgId) && (!result.schoolId || result.schoolId === schoolId) && result.publishedToGuardian === true;
        const validAttendance = attendance && attendance.activityId === doc.id && attendance.studentId === child.studentId && (!attendance.orgId || attendance.orgId === orgId) && (!attendance.schoolId || attendance.schoolId === schoolId) && ["PRESENT", "ABSENT"].includes(string(attendance.status));
        return {
          studentId: child.studentId, studentName: child.studentName,
          registrationStatus: validRegistration ? string(registration?.status) : "",
          attendanceStatus: validAttendance ? string(attendance?.status) : "",
          canRegister: windowOpen && (!validRegistration || registration?.status === "CANCELLED") && (!full || activity.allowWaitlist !== false),
          wouldWaitlist: windowOpen && full && activity.allowWaitlist !== false,
          result: validResult ? { title: string(result?.title), resultType: string(result?.resultType), rank: typeof result?.rank === "number" ? result.rank : null, score: typeof result?.score === "number" ? result.score : null, maxScore: typeof result?.maxScore === "number" ? result.maxScore : null, note: string(result?.note), hasCertificate: !!string(result?.certificateUrl) } : null,
        };
      });
      items.push({
        id: doc.id, orgId, schoolId, academicYearId: string(activity.academicYearId),
        title: string(activity.title), description: string(activity.description), shortDescription: string(activity.shortDescription),
        activityKind: string(activity.activityKind), status: string(activity.status),
        startsAt: typeof activity.startsAt === "number" ? activity.startsAt : null, endsAt: typeof activity.endsAt === "number" ? activity.endsAt : null,
        registrationOpensAt: opens, registrationClosesAt: closes, locationTitle: string(activity.locationTitle),
        capacity: typeof activity.capacity === "number" ? activity.capacity : null,
        registeredCount: typeof activity.registeredCount === "number" ? activity.registeredCount : 0,
        confirmedCount: typeof activity.confirmedCount === "number" ? activity.confirmedCount : 0,
        waitlistedCount: typeof activity.waitlistedCount === "number" ? activity.waitlistedCount : 0,
        requiresGuardianConsent: activity.requiresGuardianConsent === true, consentText: string(activity.consentText),
        registrationQuestions: questions, registrationFormAvailable: formAvailable,
        registrationEligible: windowOpen,
        students,
      });
    }
    return { items, nextCursor: page.size === 50 ? { groupIndex, after: page.docs[page.size - 1].id } : groupIndex + 1 < groups.length ? { groupIndex: groupIndex + 1, after: "" } : null };
  },
);
