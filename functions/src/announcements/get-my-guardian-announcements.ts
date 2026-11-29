import { getFirestore } from "firebase-admin/firestore";
import { HttpsError, onCall, type CallableRequest } from "firebase-functions/v2/https";
import { SchoolAnnouncementSchema, isSchoolAnnouncementVisibleAt, type SchoolAnnouncement } from "@takween/contracts";
import { getMyGuardianChildren } from "../guardian/get-my-guardian-children";
import { createHash } from "node:crypto";

type GuardianChild = Awaited<ReturnType<typeof getMyGuardianChildren.run>>["children"][number];

export async function getActiveAnnouncementChildren(request: CallableRequest<unknown>): Promise<GuardianChild[]> {
  if (!request.auth?.uid) throw new HttpsError("unauthenticated", "Authentication required.");
  const { children } = await getMyGuardianChildren.run(request);
  const db = getFirestore();
  const checks = await Promise.all(children.map(async (child) => {
    if (!child.orgId || !child.schoolId) return false;
    const snapshots = await db.collection(`orgs/${child.orgId}/studentEnrollments`)
      .where("studentId", "==", child.studentId).get();
    const active = snapshots.docs.map((doc) => doc.data())
      .filter((item) => item.status === "ACTIVE" && item.isArchived !== true && (!item.orgId || item.orgId === child.orgId))
      .sort((a, b) => (typeof b.updatedAt === "number" ? b.updatedAt : 0) - (typeof a.updatedAt === "number" ? a.updatedAt : 0))[0];
    return !!active && active.isActive !== false && active.active !== false &&
      active.schoolId === child.schoolId && active.academicYearId === child.academicYearId &&
      (active.gradeId ?? "") === child.gradeId && (active.classId ?? "") === child.classId;
  }));
  return children.filter((_, index) => checks[index]);
}

export function announcementMatchesChild(item: SchoolAnnouncement, child: GuardianChild, now: number) {
  if (child.orgId !== item.orgId || !isSchoolAnnouncementVisibleAt(item, now)) return false;
  const schoolIds = item.audience.schoolIds.length ? item.audience.schoolIds : [item.schoolId];
  if (!schoolIds.includes(child.schoolId)) return false;
  if (item.academicYearId && child.academicYearId !== item.academicYearId) return false;
  switch (item.audience.scope) {
    case "SCHOOL": return true;
    case "GRADES": return item.audience.gradeIds.includes(child.gradeId);
    case "CLASSES": return item.audience.classIds.includes(child.classId);
    case "STUDENTS": return item.audience.studentIds.includes(child.studentId);
  }
}

export const getMyGuardianAnnouncements = onCall(
  { region: "me-central2", cors: true, memory: "512MiB", minInstances: 0 },
  async (request) => {
    const activeChildren = await getActiveAnnouncementChildren(request);
    const orgIds = [...new Set(activeChildren.map((child) => child.orgId))];
    const db = getFirestore();
    const snapshots = await Promise.all(orgIds.map((orgId) =>
      db.collection(`orgs/${orgId}/schoolAnnouncements`).where("status", "==", "PUBLISHED").get(),
    ));
    const now = Date.now();
    const items = snapshots.flatMap((snapshot, index) => snapshot.docs.flatMap((doc) => {
      const parsed = SchoolAnnouncementSchema.safeParse({ ...doc.data(), id: doc.id });
      if (!parsed.success) return [];
      const item = parsed.data;
      if (item.orgId !== orgIds[index] || !isSchoolAnnouncementVisibleAt(item, now)) return [];
      const matches = activeChildren.filter((child) => announcementMatchesChild(item, child, now));
      if (!matches.length) return [];
      return [{
        id: item.id, orgId: item.orgId, title: item.title, content: item.content, priority: item.priority,
        imageUrl: item.imageUrl ?? "", attachments: item.attachments,
        mainImageFile: item.mainImageFile ? { id: item.mainImageFile.id, name: item.mainImageFile.name, contentType: item.mainImageFile.contentType, sizeBytes: item.mainImageFile.sizeBytes } : null,
        storedAttachments: item.storedAttachments.map(({ id, name, contentType, sizeBytes }) => ({ id, name, contentType, sizeBytes })),
        publishedAt: item.publishedAt ?? item.createdAt,
        schoolNames: [...new Set(matches.map((child) => child.schoolName).filter(Boolean))],
        children: [...new Set(matches.map((child) => child.studentName).filter(Boolean))],
      }];
    }));
    items.sort((a, b) => b.publishedAt - a.publishedAt);
    const uidKey = createHash("sha256").update(request.auth!.uid).digest("hex");
    const readRefs = items.map((item) => db.doc(`orgs/${item.orgId}/schoolAnnouncements/${item.id}/guardianReads/${uidKey}`));
    const reads: FirebaseFirestore.DocumentSnapshot[] = [];
    for (let offset = 0; offset < readRefs.length; offset += 100) reads.push(...await db.getAll(...readRefs.slice(offset, offset + 100)));
    return { items: items.map((item, index) => ({ ...item, isRead: reads[index].exists })) };
  },
);
