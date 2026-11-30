import { getFirestore } from "firebase-admin/firestore";
import { getStorage } from "firebase-admin/storage";
import { HttpsError, onCall } from "firebase-functions/v2/https";
import { activityMatchesChild, getActiveActivityChildren } from "./get-my-guardian-activities";

function identifier(value: unknown): string {
  if (typeof value !== "string" || !value || value.length > 200 || value.includes("/") || value === "." || value === "..") throw new HttpsError("invalid-argument", "Invalid identifier.");
  return value;
}

function certificatePath(value: unknown, bucket: string, prefix: string): string | null {
  if (typeof value !== "string" || value.length > 4096) return null;
  try {
    const uri = new URL(value);
    let path = "";
    if (uri.protocol === "gs:" && uri.hostname === bucket) path = decodeURIComponent(uri.pathname.slice(1));
    else if (uri.protocol === "https:" && uri.hostname === "firebasestorage.googleapis.com") {
      const match = uri.pathname.match(/^\/v0\/b\/([^/]+)\/o\/(.+)$/);
      if (match && decodeURIComponent(match[1]) === bucket) path = decodeURIComponent(match[2]);
    } else if (uri.protocol === "https:" && uri.hostname === "storage.googleapis.com") {
      const parts = uri.pathname.slice(1).split("/");
      if (decodeURIComponent(parts.shift() ?? "") === bucket) path = decodeURIComponent(parts.join("/"));
    }
    if (!path.startsWith(prefix) || path.length <= prefix.length || path.split("/").some((part) => !part || part === "." || part === "..")) return null;
    return path;
  } catch { return null; }
}

export const getMyGuardianActivityCertificate = onCall(
  { region: "me-central2", memory: "512MiB", minInstances: 0, cors: true },
  async (request) => {
    const input = request.data as Record<string, unknown> | null;
    const orgId = identifier(input?.orgId);
    const activityId = identifier(input?.activityId);
    const studentId = identifier(input?.studentId);
    const children = await getActiveActivityChildren(request);
    const child = children.find((entry) => entry.orgId === orgId && entry.studentId === studentId);
    if (!child) throw new HttpsError("permission-denied", "Certificate unavailable.");
    const db = getFirestore();
    const [activity, result] = await db.getAll(db.doc(`orgs/${orgId}/schoolActivities/${activityId}`), db.doc(`orgs/${orgId}/schoolActivityResults/${activityId}_${studentId}`));
    const activityData = activity.data();
    const resultData = result.data();
    if (!activityData || !activityMatchesChild(activityData, child) || !resultData || resultData.activityId !== activityId || resultData.studentId !== studentId || (resultData.orgId && resultData.orgId !== orgId) || (resultData.schoolId && resultData.schoolId !== child.schoolId) || resultData.publishedToGuardian !== true) throw new HttpsError("permission-denied", "Certificate unavailable.");
    const bucket = getStorage().bucket();
    const path = certificatePath(resultData.certificateUrl, bucket.name, `orgs/${orgId}/schoolActivities/${activityId}/certificates/${studentId}/`);
    if (!path) throw new HttpsError("failed-precondition", "This certificate does not have a supported private storage location.");
    const expiresAt = Date.now() + 5 * 60_000;
    const [url] = await bucket.file(path).getSignedUrl({ version: "v4", action: "read", expires: expiresAt });
    return { url, expiresAt };
  },
);
