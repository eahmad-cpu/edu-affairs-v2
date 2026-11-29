import { FieldValue, getFirestore } from "firebase-admin/firestore";
import { HttpsError, onCall } from "firebase-functions/v2/https";
import { assertGuardianStudentAccess } from "../guardian/guardian-student-access";
import { parseActivityQuestions, validateActivityAnswers } from "./activity-registration-questions";

const REGION = "me-central2";

type RegisterStudentInActivityInput = {
  orgId?: unknown;
  activityId?: unknown;
  studentId?: unknown;
  guardianConsentAccepted?: unknown;
  answers?: unknown;
};

type ActivityRow = {
  id?: string;
  orgId?: string;
  schoolId?: string;
  academicYearId?: string;
  title?: string;
  status?: string;
  visibility?: string;
  registrationMode?: string;
  isArchived?: boolean;
  isActive?: boolean;
  active?: boolean;
  registrationOpensAt?: number;
  registrationClosesAt?: number;
  capacity?: number;
  allowWaitlist?: boolean;
  registeredCount?: number;
  confirmedCount?: number;
  waitlistedCount?: number;
  requiresGuardianConsent?: boolean;
  consentText?: string;
  targetAudience?: Record<string, unknown>;
  questions?: unknown;
};

type StudentEnrollmentRow = {
  id: string;
  studentId?: string;
  schoolId?: string;
  academicYearId?: string;
  gradeId?: string;
  streamId?: string;
  classId?: string;
  status?: string;
  orgId?: string;
  isActive?: boolean;
  active?: boolean;
  isArchived?: boolean;
  updatedAt?: number;
};

function readNonEmptyString(value: unknown, fieldName: string): string {
  if (typeof value !== "string" || !value.trim() || value.includes("/") || value.trim() === "." || value.trim() === ".." || value.length > 200) {
    throw new HttpsError("invalid-argument", `${fieldName} is required.`);
  }

  return value.trim();
}

function readOptionalBoolean(value: unknown) {
  return value === true;
}

function readString(
  data: FirebaseFirestore.DocumentData | undefined,
  key: string,
) {
  const value = data?.[key];

  return typeof value === "string" ? value.trim() : "";
}

function readDisplayName(data: FirebaseFirestore.DocumentData | undefined) {
  if (!data) return "";

  const keys = ["displayName", "fullName", "name", "studentName", "arabicName"];

  for (const key of keys) {
    const value = data[key];

    if (typeof value === "string" && value.trim()) {
      return value.trim();
    }
  }

  return "";
}

function readStringList(
  data: Record<string, unknown> | undefined,
  key: string,
) {
  const value = data?.[key];

  if (!Array.isArray(value)) return [];

  return value
    .filter((item): item is string => typeof item === "string")
    .map((item) => item.trim())
    .filter(Boolean);
}

function getPositiveNumber(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? value
    : undefined;
}

function isRegistrationOpen(activity: ActivityRow, now: number) {
  const opensAt = getPositiveNumber(activity.registrationOpensAt);
  const closesAt = getPositiveNumber(activity.registrationClosesAt);

  if (opensAt && opensAt > now) return false;
  if (closesAt && closesAt < now) return false;

  return true;
}

function assertStudentTargeted(params: {
  activity: ActivityRow;
  enrollment: StudentEnrollmentRow;
  studentId: string;
}) {
  const { activity, enrollment, studentId } = params;
  if (activity.targetAudience != null && (typeof activity.targetAudience !== "object" || Array.isArray(activity.targetAudience))) throw new HttpsError("failed-precondition", "Invalid activity audience.");
  const audience = activity.targetAudience ?? {};
  for (const key of ["schoolIds", "gradeIds", "streamIds", "classIds", "studentIds"]) {
    const value = audience[key];
    if (value != null && (!Array.isArray(value) || value.some((item) => typeof item !== "string" || !item.trim()))) {
      throw new HttpsError("failed-precondition", "Invalid activity audience.");
    }
  }

  const schoolIds = readStringList(audience, "schoolIds");
  const gradeIds = readStringList(audience, "gradeIds");
  const streamIds = readStringList(audience, "streamIds");
  const classIds = readStringList(audience, "classIds");
  const studentIds = readStringList(audience, "studentIds");

  if (activity.schoolId && enrollment.schoolId !== activity.schoolId) {
    throw new HttpsError(
      "failed-precondition",
      "Student is not in this activity school.",
    );
  }

  if (
    activity.academicYearId &&
    enrollment.academicYearId !== activity.academicYearId
  ) {
    throw new HttpsError(
      "failed-precondition",
      "Student is not in this activity academic year.",
    );
  }

  if (schoolIds.length > 0 && !schoolIds.includes(enrollment.schoolId ?? "")) {
    throw new HttpsError(
      "failed-precondition",
      "Student is not targeted by this activity.",
    );
  }

  if (gradeIds.length > 0 && !gradeIds.includes(enrollment.gradeId ?? "")) {
    throw new HttpsError(
      "failed-precondition",
      "Student grade is not targeted by this activity.",
    );
  }

  if (streamIds.length > 0 && !streamIds.includes(enrollment.streamId ?? "")) {
    throw new HttpsError("failed-precondition", "Student stream is not targeted by this activity.");
  }

  if (classIds.length > 0 && !classIds.includes(enrollment.classId ?? "")) {
    throw new HttpsError(
      "failed-precondition",
      "Student class is not targeted by this activity.",
    );
  }

  if (studentIds.length > 0 && !studentIds.includes(studentId)) {
    throw new HttpsError(
      "failed-precondition",
      "Student is not targeted by this activity.",
    );
  }
}

async function loadActiveEnrollment(params: {
  orgId: string;
  studentId: string;
}) {
  const db = getFirestore();

  const snap = await db
    .collection(`orgs/${params.orgId}/studentEnrollments`)
    .where("studentId", "==", params.studentId)
    .limit(101)
    .get();

  if (snap.size > 100) throw new HttpsError("resource-exhausted", "Too many student enrollment records.");

  const current = snap.docs.map((docSnap) => ({ ...docSnap.data(), id: docSnap.id } as StudentEnrollmentRow))
    .filter((row) => row.status === "ACTIVE" && row.isArchived !== true && (!row.orgId || row.orgId === params.orgId))
    .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))[0];
  if (current && current.isActive !== false && current.active !== false && current.schoolId && current.academicYearId) return current;

  throw new HttpsError(
    "failed-precondition",
    "Student does not have an active enrollment.",
  );
}

async function loadStudentDisplayName(params: {
  orgId: string;
  studentId: string;
}) {
  const db = getFirestore();

  const studentSnap = await db
    .doc(`orgs/${params.orgId}/students/${params.studentId}`)
    .get();

  const studentData = studentSnap.data();

  const directName = readDisplayName(studentData);

  if (directName) return directName;

  const personId =
    typeof studentData?.personId === "string"
      ? studentData.personId.trim()
      : "";

  if (!personId) return "";

  const personSnap = await db
    .doc(`orgs/${params.orgId}/people/${personId}`)
    .get();

  return readDisplayName(personSnap.data());
}

export const registerStudentInActivity = onCall(
  {
    region: REGION,
    memory: "1GiB",
    minInstances: 0,
  },
  async (request) => {
    const uid = request.auth?.uid;

    if (!uid) {
      throw new HttpsError(
        "unauthenticated",
        "You must be signed in to register in an activity.",
      );
    }

    const input = request.data as RegisterStudentInActivityInput;

    const orgId = readNonEmptyString(input.orgId, "orgId");
    const activityId = readNonEmptyString(input.activityId, "activityId");
    const studentId = readNonEmptyString(input.studentId, "studentId");
    const guardianConsentAccepted = readOptionalBoolean(
      input.guardianConsentAccepted,
    );

    const db = getFirestore();

    const access = await assertGuardianStudentAccess(uid, studentId);
    if (access.orgId !== orgId) throw new HttpsError("permission-denied", "Guardian organization mismatch.");
    const guardianId = access.guardianId;

    const enrollment = await loadActiveEnrollment({
      orgId,
      studentId,
    });

    const studentDisplayName = await loadStudentDisplayName({
      orgId,
      studentId,
    });

    const activityRef = db.doc(`orgs/${orgId}/schoolActivities/${activityId}`);
    const registrationId = `${activityId}_${studentId}`;
    const registrationRef = db.doc(
      `orgs/${orgId}/schoolActivityRegistrations/${registrationId}`,
    );

    return db.runTransaction(async (transaction) => {
      const now = Date.now();
      const activitySnap = await transaction.get(activityRef);
      const [profileSnap, guardianSnap, studentSnap, enrollmentsSnap, links] = await Promise.all([
        transaction.get(db.doc(`users/${uid}`)),
        transaction.get(db.doc(`orgs/${orgId}/guardians/${guardianId}`)),
        transaction.get(db.doc(`orgs/${orgId}/students/${studentId}`)),
        transaction.get(db.collection(`orgs/${orgId}/studentEnrollments`).where("studentId", "==", studentId).limit(101)),
        transaction.get(db.collection(`orgs/${orgId}/guardianLinks`).where("guardianId", "==", guardianId).limit(101)),
      ]);
      const guardian = guardianSnap.data();
      const student = studentSnap.data();
      const latestEnrollment = enrollmentsSnap.docs.map((doc) => ({ ...doc.data(), id: doc.id } as StudentEnrollmentRow))
        .filter((row) => row.status === "ACTIVE" && row.isArchived !== true && (!row.orgId || row.orgId === orgId))
        .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))[0];
      const currentEnrollment = latestEnrollment;
      const allowedUids = [guardian?.uid, guardian?.authUid, guardian?.userUid].filter((value): value is string => typeof value === "string" && value.trim().length > 0);
      const validLink = links.size <= 100 && links.docs.some((doc) => {
        const link = doc.data();
        const status = readString(link, "status");
        return readString(link, "studentId") === studentId && (!link.orgId || link.orgId === orgId) && (!link.guardianUid || link.guardianUid === uid) &&
          link.active !== false && link.isActive !== false && link.isArchived !== true && !["INACTIVE", "DELETED", "CANCELLED"].includes(status) &&
          (typeof link.startAt !== "number" || link.startAt <= Date.now()) && (typeof link.endAt !== "number" || link.endAt <= 0 || link.endAt >= Date.now());
      });
      if (!profileSnap.exists || profileSnap.data()?.personId !== access.personId || !guardianSnap.exists || guardian?.personId !== access.personId || guardian?.isArchived === true || (guardian?.orgId && guardian.orgId !== orgId) || (allowedUids.length && !allowedUids.includes(uid)) || !validLink || !studentSnap.exists || student?.isArchived === true || (student?.orgId && student.orgId !== orgId)) throw new HttpsError("permission-denied", "Guardian access is no longer valid.");
      if (enrollmentsSnap.size > 100 || !currentEnrollment || currentEnrollment.id !== enrollment.id || currentEnrollment.isActive === false || currentEnrollment.active === false || currentEnrollment.studentId !== studentId || currentEnrollment.schoolId !== enrollment.schoolId || currentEnrollment.academicYearId !== enrollment.academicYearId || currentEnrollment.gradeId !== enrollment.gradeId || currentEnrollment.streamId !== enrollment.streamId || currentEnrollment.classId !== enrollment.classId) throw new HttpsError("failed-precondition", "Student enrollment changed; retry.");

      if (!activitySnap.exists) {
        throw new HttpsError("not-found", "Activity was not found.");
      }

      const activity = {
        id: activitySnap.id,
        ...(activitySnap.data() as ActivityRow),
      };

      if (activity.orgId !== orgId || !activity.schoolId || !activity.academicYearId) {
        throw new HttpsError("permission-denied", "Activity org mismatch.");
      }

      if (activity.visibility !== "PARENT_VISIBLE" || activity.registrationMode !== "GUARDIAN_REGISTRATION" || activity.isArchived === true || activity.isActive === false || activity.active === false) {
        throw new HttpsError("permission-denied", "Activity is not available for guardian registration.");
      }

      if (activity.status !== "REGISTRATION_OPEN") {
        throw new HttpsError(
          "failed-precondition",
          "Activity registration is not open.",
        );
      }

      if (!isRegistrationOpen(activity, now)) {
        throw new HttpsError(
          "failed-precondition",
          "Activity registration window is closed.",
        );
      }

      if (activity.requiresGuardianConsent && !guardianConsentAccepted) {
        throw new HttpsError(
          "failed-precondition",
          "Guardian consent is required.",
        );
      }

      assertStudentTargeted({
        activity,
        enrollment,
        studentId,
      });

      const registrationSnap = await transaction.get(registrationRef);

      if (registrationSnap.exists) {
        const existing = registrationSnap.data();

        if (existing?.status !== "CANCELLED") {
          transaction.set(
            registrationRef,
            {
              studentDisplayName,
              updatedAt: now,
              metadata: {
                ...(existing?.metadata ?? {}),
                studentName: studentDisplayName,
                enrollmentId: enrollment.id,
                schoolId: enrollment.schoolId ?? "",
                gradeId: enrollment.gradeId ?? "",
                classId: enrollment.classId ?? "",
              },
            },
            { merge: true },
          );

          return {
            ok: true,
            alreadyRegistered: true,
            registrationId,
            status: existing?.status ?? "CONFIRMED",
          };
        }
      }

      const answers = validateActivityAnswers(parseActivityQuestions(activity.questions), input.answers);

      const capacity = getPositiveNumber(activity.capacity);
      const registeredCount =
        typeof activity.registeredCount === "number"
          ? activity.registeredCount
          : 0;

      const hasAvailableSeat =
        capacity === undefined || registeredCount < capacity;

      const allowWaitlist = activity.allowWaitlist !== false;

      if (!hasAvailableSeat && !allowWaitlist) {
        throw new HttpsError(
          "resource-exhausted",
          "Activity capacity is full.",
        );
      }

      const registrationStatus = hasAvailableSeat ? "CONFIRMED" : "WAITLISTED";

      transaction.set(registrationRef, {
        id: registrationId,
        orgId,
        activityId,

        schoolId: activity.schoolId ?? enrollment.schoolId ?? "",
        academicYearId:
          activity.academicYearId ?? enrollment.academicYearId ?? "",

        studentId,
        guardianId,
        guardianUid: uid,
        studentDisplayName,
        status: registrationStatus,

        guardianConsentAccepted,
        guardianConsentText: activity.requiresGuardianConsent
          ? (activity.consentText ?? "")
          : "",

        registeredAt: now,

        source: "PARENT_APP",

        answers,

        createdAt: now,
        updatedAt: now,

        metadata: {
          activityTitle: activity.title ?? "",
          enrollmentId: enrollment.id,
          schoolId: enrollment.schoolId ?? "",
          gradeId: enrollment.gradeId ?? "",
          classId: enrollment.classId ?? "",
          studentName: studentDisplayName,
        },
      });

      transaction.update(activityRef, {
        registeredCount: FieldValue.increment(hasAvailableSeat ? 1 : 0),
        confirmedCount: FieldValue.increment(hasAvailableSeat ? 1 : 0),
        waitlistedCount: FieldValue.increment(hasAvailableSeat ? 0 : 1),
        updatedAt: now,
      });

      return {
        ok: true,
        alreadyRegistered: false,
        registrationId,
        status: registrationStatus,
      };
    });
  },
);
