import { createHash } from "node:crypto";
import { getFirestore } from "firebase-admin/firestore";
import { HttpsError, onCall } from "firebase-functions/v2/https";
import { SchoolAnnouncementSchema } from "@takween/contracts";
import { announcementMatchesChild, getActiveAnnouncementChildren } from "./get-my-guardian-announcements";

function identifier(value: unknown) {
  if (typeof value !== "string" || !value || value.length > 200 || value.includes("/") || value === "." || value === "..") throw new HttpsError("invalid-argument", "Invalid identifier.");
  return value;
}

export const markGuardianAnnouncementRead = onCall(
  { region: "me-central2", memory: "512MiB", minInstances: 0, cors: true },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError("unauthenticated", "Authentication required.");
    const input = request.data as Record<string, unknown> | null;
    const orgId = identifier(input?.orgId);
    const announcementId = identifier(input?.announcementId);
    const children = await getActiveAnnouncementChildren(request);
    const db = getFirestore();
    const announcementRef = db.doc(`orgs/${orgId}/schoolAnnouncements/${announcementId}`);
    const readRef = announcementRef.collection("guardianReads").doc(createHash("sha256").update(uid).digest("hex"));
    await db.runTransaction(async (tx) => {
      const [snapshot, read] = await Promise.all([tx.get(announcementRef), tx.get(readRef)]);
      const parsed = SchoolAnnouncementSchema.safeParse({ ...snapshot.data(), id: snapshot.id });
      if (!snapshot.exists || !parsed.success) throw new HttpsError("permission-denied", "Announcement unavailable.");
      const announcement = parsed.data;
      if (announcement.orgId !== orgId || !children.some((child) => announcementMatchesChild(announcement, child, Date.now()))) throw new HttpsError("permission-denied", "Announcement unavailable.");
      const now = Date.now();
      if (read.exists) tx.update(readRef, { lastReadAt: now });
      else tx.create(readRef, { uid, firstReadAt: now, lastReadAt: now });
    });
    return { ok: true };
  },
);
