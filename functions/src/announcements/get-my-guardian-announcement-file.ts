import { getFirestore } from "firebase-admin/firestore";
import { getStorage } from "firebase-admin/storage";
import { HttpsError, onCall } from "firebase-functions/v2/https";
import { SchoolAnnouncementSchema } from "@takween/contracts";
import { announcementMatchesChild, getActiveAnnouncementChildren } from "./get-my-guardian-announcements";

function identifier(value: unknown): string {
  if (typeof value !== "string" || !value || value.length > 200 || value.includes("/") || value === "." || value === "..") {
    throw new HttpsError("invalid-argument", "Invalid identifier.");
  }
  return value;
}

export const getMyGuardianAnnouncementFile = onCall(
  { region: "me-central2", memory: "512MiB", minInstances: 0, cors: true },
  async (request) => {
    if (!request.auth?.uid) throw new HttpsError("unauthenticated", "Authentication required.");
    const input = request.data as Record<string, unknown> | null;
    const orgId = identifier(input?.orgId);
    const announcementId = identifier(input?.announcementId);
    const fileId = identifier(input?.fileId);
    const children = await getActiveAnnouncementChildren(request);
    if (!children.some((child) => child.orgId === orgId)) throw new HttpsError("permission-denied", "Announcement unavailable.");
    const snapshot = await getFirestore().doc(`orgs/${orgId}/schoolAnnouncements/${announcementId}`).get();
    const parsed = SchoolAnnouncementSchema.safeParse({ ...snapshot.data(), id: snapshot.id });
    if (!snapshot.exists || !parsed.success) {
      throw new HttpsError("permission-denied", "Announcement unavailable.");
    }
    const announcement = parsed.data;
    if (announcement.orgId !== orgId || !children.some((child) => announcementMatchesChild(announcement, child, Date.now()))) {
      throw new HttpsError("permission-denied", "Announcement unavailable.");
    }
    const file = [announcement.mainImageFile, ...announcement.storedAttachments].find((entry) => entry?.id === fileId);
    const expectedPath = `orgs/${orgId}/schoolAnnouncements/${announcementId}/uploads/${fileId}`;
    if (!file || file.storagePath !== expectedPath) throw new HttpsError("not-found", "File unavailable.");
    const expiresAt = Math.min(Date.now() + 5 * 60_000, announcement.publicationEndsAt ?? Number.MAX_SAFE_INTEGER);
    if (expiresAt <= Date.now()) throw new HttpsError("permission-denied", "Announcement unavailable.");
    const inline = file.contentType === "application/pdf" || ["image/jpeg", "image/png", "image/webp"].includes(file.contentType);
    const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 150) || "attachment";
    const [url] = await getStorage().bucket().file(expectedPath).getSignedUrl({
      version: "v4", action: "read", expires: expiresAt,
      responseDisposition: `${inline ? "inline" : "attachment"}; filename="${safeName}"`,
    });
    return { url, expiresAt };
  },
);
