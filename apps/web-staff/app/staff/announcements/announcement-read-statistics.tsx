"use client";

import { useEffect, useState } from "react";
import { httpsCallable } from "firebase/functions";
import { functions } from "@/lib/firebase";
import { Button } from "@/components/ui/button";

type Statistics = {
  eligibleCount: number;
  readerCount: number;
  unreadCount: number;
  readPercentage: number;
  rows: Array<{ uid: string; name: string; isRead: boolean; firstReadAt: number | null }>;
  nextOffset: number | null;
};
const callable = httpsCallable<{ orgId: string; announcementId: string; offset: number }, Statistics>(functions, "getStaffAnnouncementReadStatistics");

export function AnnouncementReadStatistics({ orgId, announcementId, title, onClose }: { orgId: string; announcementId: string; title: string; onClose: () => void }) {
  const [offset, setOffset] = useState(0);
  const [data, setData] = useState<Statistics | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let active = true;
    setLoading(true); setError("");
    void callable({ orgId, announcementId, offset }).then((result) => { if (active) setData(result.data); })
      .catch((reason: unknown) => { if (active) { setData(null); setError(reason instanceof Error ? reason.message : "تعذر تحميل الإحصاءات."); } })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [orgId, announcementId, offset]);
  return <div role="dialog" aria-modal="true" aria-label="إحصاءات قراءة الإعلان" className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm"><div className="max-h-[90dvh] w-full max-w-3xl space-y-4 overflow-y-auto rounded-2xl bg-background p-5 shadow-xl" dir="rtl"><div className="flex items-center justify-between"><h2 className="text-lg font-bold">إحصاءات القراءة: {title}</h2><Button type="button" variant="ghost" onClick={onClose}>إغلاق</Button></div>{loading ? <p role="status">جارٍ تحميل الإحصاءات…</p> : null}{error ? <p role="alert" className="text-destructive">{error}</p> : null}{data && !loading ? <><div className="grid grid-cols-2 gap-3 md:grid-cols-4">{[["أولياء الأمور المؤهلون", data.eligibleCount], ["قرأوا الإعلان", data.readerCount], ["لم يقرأوا", data.unreadCount], ["نسبة القراءة", `${data.readPercentage.toFixed(1)}%`]].map(([label, value]) => <div key={label} className="rounded-xl border p-3"><p className="text-xs text-muted-foreground">{label}</p><p className="mt-1 font-bold">{value}</p></div>)}</div><p className="text-xs text-muted-foreground">تعكس الإحصاءات الأهلية الحالية وقت تحميل الصفحة.</p><div className="space-y-2">{data.rows.map((row) => <div key={row.uid} className="flex flex-wrap justify-between gap-2 rounded-xl border p-3 text-sm"><span>{row.name}</span><span>{row.isRead ? `تمت القراءة${row.firstReadAt ? ` • ${new Date(row.firstReadAt).toLocaleString("ar-SA")}` : ""}` : "لم يُقرأ"}</span></div>)}{!data.rows.length ? <p className="text-sm text-muted-foreground">لا يوجد أولياء أمور مؤهلون.</p> : null}</div><div className="flex gap-2"><Button type="button" variant="outline" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - 30))}>السابق</Button><Button type="button" variant="outline" disabled={data.nextOffset === null} onClick={() => { if (data.nextOffset !== null) setOffset(data.nextOffset); }}>التالي</Button></div></> : null}</div></div>;
}
