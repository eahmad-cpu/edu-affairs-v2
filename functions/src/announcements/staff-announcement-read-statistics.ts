import { createHash } from "node:crypto";
import { getFirestore } from "firebase-admin/firestore";
import { HttpsError, onCall } from "firebase-functions/v2/https";
import { SchoolAnnouncementSchema, type SchoolAnnouncement } from "@takween/contracts";
import { isActiveMembership, membershipRoleKey } from "../staff-chat/shared";
import { assertGuardianStudentAccess } from "../guardian/guardian-student-access";

type Row = Record<string, unknown>;
const str = (value: unknown) => typeof value === "string" ? value.trim() : "";
function identifier(value: unknown) {
  const result = str(value);
  if (!result || result.length > 200 || result.includes("/") || result === "." || result === "..") throw new HttpsError("invalid-argument", "Invalid identifier.");
  return result;
}
function matches(item: Row, announcement: SchoolAnnouncement) {
  const schools = announcement.audience.schoolIds.length ? announcement.audience.schoolIds : [announcement.schoolId];
  if (item.status !== "ACTIVE" || item.isArchived === true || item.isActive === false || item.active === false || !schools.includes(str(item.schoolId))) return false;
  if (item.orgId && item.orgId !== announcement.orgId) return false;
  if (announcement.academicYearId && item.academicYearId !== announcement.academicYearId) return false;
  switch (announcement.audience.scope) {
    case "SCHOOL": return true;
    case "GRADES": return announcement.audience.gradeIds.includes(str(item.gradeId));
    case "CLASSES": return announcement.audience.classIds.includes(str(item.classId));
    case "STUDENTS": return announcement.audience.studentIds.includes(str(item.studentId));
  }
}
function isActiveLink(link: Row, orgId: string, now: number) {
  return link.isArchived !== true && link.active !== false && link.isActive !== false &&
    !["INACTIVE", "DELETED", "CANCELLED"].includes(str(link.status)) &&
    (!link.orgId || link.orgId === orgId) &&
    (typeof link.startAt !== "number" || link.startAt <= now) &&
    (typeof link.endAt !== "number" || link.endAt <= 0 || link.endAt >= now);
}

export const getStaffAnnouncementReadStatistics = onCall(
  { region: "me-central2", memory: "1GiB", minInstances: 0, cors: true },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError("unauthenticated", "Authentication required.");
    const input = request.data as Record<string, unknown> | null;
    const orgId = identifier(input?.orgId);
    const announcementId = identifier(input?.announcementId);
    const offset = input?.offset == null ? 0 : input.offset;
    if (typeof offset !== "number" || !Number.isInteger(offset) || offset < 0 || offset > 2000) throw new HttpsError("invalid-argument", "Invalid page.");
    const db = getFirestore();
    const [membership, snapshot] = await Promise.all([
      db.doc(`users/${uid}/orgMemberships/${orgId}`).get(),
      db.doc(`orgs/${orgId}/schoolAnnouncements/${announcementId}`).get(),
    ]);
    const member = membership.data();
    if (!member || !isActiveMembership(member) || membershipRoleKey(member) !== "platform_owner") throw new HttpsError("permission-denied", "Platform owner required.");
    const parsed = SchoolAnnouncementSchema.safeParse({ ...snapshot.data(), id: snapshot.id });
    if (!snapshot.exists || !parsed.success || parsed.data.orgId !== orgId) throw new HttpsError("not-found", "Announcement unavailable.");
    const announcement = parsed.data;
    const schools = announcement.audience.schoolIds.length ? announcement.audience.schoolIds : [announcement.schoolId];
    if (schools.length > 50) throw new HttpsError("resource-exhausted", "Too many schools for live statistics.");
    const enrollments: FirebaseFirestore.QuerySnapshot[] = [];
    let enrollmentCount = 0;
    for (const schoolId of schools) {
      const page = await db.collection(`orgs/${orgId}/studentEnrollments`).where("schoolId", "==", schoolId).limit(1001).get();
      enrollmentCount += page.size;
      if (page.size > 1000 || enrollmentCount > 2000) throw new HttpsError("resource-exhausted", "Too many enrollments for live statistics.");
      enrollments.push(page);
    }
    const studentIds = [...new Set(enrollments.flatMap((page) => page.docs.map((doc) => doc.data() as Row)).filter((row) => matches(row, announcement)).map((row) => str(row.studentId)).filter(Boolean))];
    if (studentIds.length > 500) throw new HttpsError("resource-exhausted", "Too many targeted students for live statistics.");
    const accounts = new Map<string, string>();
    for (const studentId of studentIds) {
      if (studentId.includes("/")) continue;
      const [student, currentEnrollments, links] = await Promise.all([
        db.doc(`orgs/${orgId}/students/${studentId}`).get(),
        db.collection(`orgs/${orgId}/studentEnrollments`).where("studentId", "==", studentId).limit(101).get(),
        db.collection(`orgs/${orgId}/guardianLinks`).where("studentId", "==", studentId).limit(101).get(),
      ]);
      if (currentEnrollments.size > 100 || links.size > 100) throw new HttpsError("resource-exhausted", "Too many student records for live statistics.");
      const studentData = student.data();
      if (!studentData || studentData.isArchived === true || (studentData.orgId && studentData.orgId !== orgId)) continue;
      const current = currentEnrollments.docs.map((doc) => doc.data() as Row).filter((row) => row.status === "ACTIVE" && row.isArchived !== true && (!row.orgId || row.orgId === orgId)).sort((a, b) => (typeof b.updatedAt === "number" ? b.updatedAt : 0) - (typeof a.updatedAt === "number" ? a.updatedAt : 0))[0];
      if (!current || !matches(current, announcement)) continue;
      for (const link of links.docs) {
        const linkData = link.data() as Row;
        const guardianId = str(linkData.guardianId);
        if (!guardianId || guardianId.includes("/") || !isActiveLink(linkData, orgId, Date.now())) continue;
        const guardian = (await db.doc(`orgs/${orgId}/guardians/${guardianId}`).get()).data() as Row | undefined;
        if (!guardian || guardian.isArchived === true || (guardian.orgId && guardian.orgId !== orgId)) continue;
        const personId = str(guardian.personId);
        if (!personId) continue;
        const users = await db.collection("users").where("personId", "==", personId).limit(101).get();
        if (users.size > 100) throw new HttpsError("resource-exhausted", "Too many linked accounts for live statistics.");
        const declared = [guardian.uid, guardian.authUid, guardian.userUid].map(str).filter(Boolean);
        for (const user of users.docs) {
          if (declared.length && !declared.includes(user.id)) continue;
          if (str(linkData.guardianUid) && linkData.guardianUid !== user.id) continue;
          if (!accounts.has(user.id)) {
            try {
              const access = await assertGuardianStudentAccess(user.id, studentId);
              if (access.orgId !== orgId) continue;
            } catch (error) {
              if (error instanceof HttpsError && ["permission-denied", "failed-precondition"].includes(error.code)) continue;
              throw error;
            }
            accounts.set(user.id, str(user.data().displayName) || str(guardian.displayName) || "ولي أمر");
            if (accounts.size > 2000) throw new HttpsError("resource-exhausted", "Too many guardians for live statistics.");
          }
        }
      }
    }
    const accountEntries = [...accounts.entries()];
    const refs = accountEntries.map(([guardianUid]) => snapshot.ref.collection("guardianReads").doc(createHash("sha256").update(guardianUid).digest("hex")));
    const reads: FirebaseFirestore.DocumentSnapshot[] = [];
    for (let index = 0; index < refs.length; index += 100) reads.push(...await db.getAll(...refs.slice(index, index + 100)));
    const rows = accountEntries.map(([accountUid, name], index) => ({ uid: accountUid, name, isRead: reads[index].exists, firstReadAt: reads[index].data()?.firstReadAt ?? null })).sort((a, b) => a.name.localeCompare(b.name, "ar") || a.uid.localeCompare(b.uid));
    const readerCount = rows.filter((row) => row.isRead).length;
    return { eligibleCount: rows.length, readerCount, unreadCount: rows.length - readerCount, readPercentage: rows.length ? readerCount * 100 / rows.length : 0, rows: rows.slice(offset, offset + 30), nextOffset: offset + 30 < rows.length ? offset + 30 : null };
  },
);
