"use client";

import type { AnnouncementAudienceOptions } from "@/lib/staff-announcements";
import { Button } from "@/components/ui/button";

type Student = AnnouncementAudienceOptions["students"][number];
type ClassItem = { id: string; title: string; schoolId: string; academicYearId: string; gradeId?: string };

export function AnnouncementStudentSelector(props: {
  students: Student[];
  selectedIds: string[];
  schools: Array<{ id: string; name: string }>;
  selectedSchoolIds: string[];
  classes: ClassItem[];
  grades: AnnouncementAudienceOptions["grades"];
  search: string;
  gradeId: string;
  classId: string;
  loading: boolean;
  hasMore: boolean;
  onSearch: (value: string) => void;
  onGrade: (value: string) => void;
  onClass: (value: string) => void;
  onToggle: (id: string) => void;
  onMore: () => void;
}) {
  const classes = props.classes.filter((item) => props.selectedSchoolIds.includes(item.schoolId));
  const gradeIds = [...new Set([...classes.map((item) => item.gradeId ?? ""), ...props.grades.map((item) => item.id)].filter(Boolean))];
  const studentsById = new Map(props.students.map((student) => [student.id, student]));
  const normalizedSearch = props.search.trim().toLocaleLowerCase("ar");
  const visible = props.students
    .filter((student) => props.selectedSchoolIds.includes(student.schoolId))
    .filter((student) => !props.gradeId || student.gradeId === props.gradeId)
    .filter((student) => !props.classId || student.classId === props.classId)
    .filter((student) => !normalizedSearch || student.name.toLocaleLowerCase("ar").includes(normalizedSearch))
    .sort((a, b) => a.name.localeCompare(b.name, "ar"));
  const classLabel = (student: Student) => classes.find((item) => item.id === student.classId && item.schoolId === student.schoolId && item.academicYearId === student.academicYearId)?.title || student.classId || "الفصل غير متاح";
  const schoolLabel = (student: Student) => props.schools.find((school) => school.id === student.schoolId)?.name || "المدرسة غير متاحة";

  return <div className="space-y-3">
    <label className="grid gap-1 text-sm"><span>البحث باسم الطالب</span><input value={props.search} onChange={(event) => props.onSearch(event.target.value)} placeholder="اكتب اسم الطالب" className="h-10 rounded-lg border bg-background px-3" /></label>
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="grid gap-1 text-sm"><span>الصف</span><select className="h-10 rounded-lg border bg-background px-3" value={props.gradeId} onChange={(event) => props.onGrade(event.target.value)}><option value="">جميع الصفوف</option>{gradeIds.map((gradeId) => <option key={gradeId} value={gradeId}>{props.grades.find((grade) => grade.id === gradeId)?.name || gradeId}</option>)}</select></label>
      <label className="grid gap-1 text-sm"><span>الفصل</span><select className="h-10 rounded-lg border bg-background px-3" value={props.classId} onChange={(event) => props.onClass(event.target.value)}><option value="">جميع الفصول</option>{classes.filter((item) => !props.gradeId || item.gradeId === props.gradeId).map((item) => <option key={`${item.schoolId}:${item.academicYearId}:${item.id}`} value={item.id}>{item.title} — {props.schools.find((school) => school.id === item.schoolId)?.name || "المدرسة"}</option>)}</select></label>
    </div>
    {props.selectedIds.length ? <div className="flex flex-wrap gap-2" aria-label="الطلاب المحددون">{props.selectedIds.map((id) => <button type="button" key={id} onClick={() => props.onToggle(id)} className="rounded-full border bg-primary/10 px-3 py-1 text-sm text-primary" aria-label={`إزالة ${studentsById.get(id)?.name || "الطالب"}`}>{studentsById.get(id)?.name || (props.loading ? "جارٍ تحميل الاسم…" : "الاسم غير متاح")} ×</button>)}</div> : null}
    <div className="grid gap-2 sm:grid-cols-2">{visible.map((student) => <label key={student.id} className="flex items-start gap-2 rounded-lg border p-3 text-sm"><input type="checkbox" checked={props.selectedIds.includes(student.id)} onChange={() => props.onToggle(student.id)} /><span><span className="block font-medium">{student.name}</span><span className="text-xs text-muted-foreground">{schoolLabel(student)} • {classLabel(student)}</span></span></label>)}</div>
    {!visible.length && !props.loading ? <p className="text-sm text-muted-foreground">لا يوجد طلاب مطابقون ضمن النتائج المحمّلة.</p> : null}
    {props.hasMore ? <p className="text-xs text-muted-foreground">البحث يشمل النتائج المحمّلة؛ حمّل المزيد للبحث في بقية الطلاب.</p> : null}
    {props.hasMore ? <Button type="button" size="sm" variant="outline" disabled={props.loading} onClick={props.onMore}>تحميل المزيد من الطلاب</Button> : null}
    {props.loading ? <p role="status" className="text-sm text-muted-foreground">جارٍ تحميل الطلاب…</p> : null}
  </div>;
}
