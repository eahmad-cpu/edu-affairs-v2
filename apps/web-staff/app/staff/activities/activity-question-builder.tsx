"use client";

import { SchoolActivityQuestionSchema, type SchoolActivityQuestion } from "@takween/contracts";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

const kinds: { value: SchoolActivityQuestion["kind"]; label: string }[] = [
  { value: "TEXT", label: "نص" }, { value: "NUMBER", label: "رقم" },
  { value: "YES_NO", label: "نعم أو لا" }, { value: "CHOICE", label: "اختيار واحد" },
  { value: "MULTI_CHOICE", label: "اختيارات متعددة" },
];
const field = "w-full rounded-xl border border-input bg-background px-3 py-2 text-sm";

export function validateActivityQuestions(questions: SchoolActivityQuestion[]): SchoolActivityQuestion[] {
  if (questions.length > 100) throw new Error("الحد الأقصى 100 سؤال.");
  const keys = new Set<string>();
  return questions.map((question, index) => {
    const result = SchoolActivityQuestionSchema.safeParse({ ...question, title: question.title.trim(), order: index });
    if (!result.success) throw new Error(`تحقق من بيانات السؤال ${index + 1} وعنوانه.`);
    const item = result.data;
    if (!item.key.trim() || item.key !== item.key.trim() || item.key.length > 200 || keys.has(item.key)) throw new Error("مفاتيح الأسئلة يجب أن تكون صالحة وفريدة.");
    keys.add(item.key);
    if (item.title.length > 1000) throw new Error(`عنوان السؤال ${index + 1} طويل جدًا.`);
    if (item.options.length > 100 || item.options.some((option) => !option.trim() || option.length > 500) || new Set(item.options).size !== item.options.length || ((item.kind === "CHOICE" || item.kind === "MULTI_CHOICE") && item.options.length === 0)) throw new Error(`تحقق من خيارات السؤال ${index + 1}: يجب أن تكون غير فارغة وفريدة.`);
    return item;
  });
}

function move<T>(items: T[], from: number, to: number): T[] {
  if (to < 0 || to >= items.length) return items;
  const next = [...items];
  [next[from], next[to]] = [next[to], next[from]];
  return next;
}

export function ActivityQuestionBuilder({ questions, onChange, disabled = false }: { questions: SchoolActivityQuestion[]; onChange: (questions: SchoolActivityQuestion[]) => void; disabled?: boolean }) {
  const update = (index: number, patch: Partial<SchoolActivityQuestion>) => onChange(questions.map((question, i) => i === index ? { ...question, ...patch } : question));
  return <Card dir="rtl">
    <CardHeader><CardTitle>أسئلة استمارة التسجيل</CardTitle></CardHeader>
    <CardContent className="space-y-4">
      {disabled && <p className="text-sm text-muted-foreground">يمكن تعديل الأسئلة في المسودة فقط وقبل وجود أي تسجيلات، حفاظًا على الإجابات السابقة.</p>}
      {questions.map((question, index) => <div key={question.key} className="space-y-3 rounded-xl border p-4">
        <div className="flex flex-wrap items-center gap-2"><strong>السؤال {index + 1}</strong>
          <Button type="button" variant="outline" disabled={disabled || index === 0} onClick={() => onChange(move(questions, index, index - 1))}>أعلى</Button>
          <Button type="button" variant="outline" disabled={disabled || index === questions.length - 1} onClick={() => onChange(move(questions, index, index + 1))}>أسفل</Button>
          <Button type="button" variant="outline" disabled={disabled} onClick={() => onChange(questions.filter((_, i) => i !== index))}>حذف السؤال</Button>
        </div>
        <label className="block text-sm">عنوان السؤال <input className={field} value={question.title} disabled={disabled} onChange={(event) => update(index, { title: event.target.value })} /></label>
        <label className="block text-sm">وصف اختياري <input className={field} value={question.description ?? ""} disabled={disabled} onChange={(event) => update(index, { description: event.target.value })} /></label>
        <label className="block text-sm">نوع الإجابة <select className={field} value={question.kind} disabled={disabled} onChange={(event) => update(index, { kind: event.target.value as SchoolActivityQuestion["kind"] })}>{kinds.map((kind) => <option key={kind.value} value={kind.value}>{kind.label}</option>)}</select></label>
        <label className="flex gap-2 text-sm"><input type="checkbox" checked={question.required} disabled={disabled} onChange={(event) => update(index, { required: event.target.checked })} /> إجابة مطلوبة</label>
        {(question.kind === "CHOICE" || question.kind === "MULTI_CHOICE") && <div className="space-y-2"><p className="text-sm font-medium">خيارات الإجابة</p>
          {question.options.map((option, optionIndex) => <div key={optionIndex} className="flex flex-wrap gap-2">
            <input aria-label={`الخيار ${optionIndex + 1}`} className={`${field} flex-1`} value={option} disabled={disabled} onChange={(event) => update(index, { options: question.options.map((value, i) => i === optionIndex ? event.target.value : value) })} />
            <Button type="button" variant="outline" disabled={disabled || optionIndex === 0} onClick={() => update(index, { options: move(question.options, optionIndex, optionIndex - 1) })}>أعلى</Button>
            <Button type="button" variant="outline" disabled={disabled || optionIndex === question.options.length - 1} onClick={() => update(index, { options: move(question.options, optionIndex, optionIndex + 1) })}>أسفل</Button>
            <Button type="button" variant="outline" disabled={disabled} onClick={() => update(index, { options: question.options.filter((_, i) => i !== optionIndex) })}>حذف</Button>
          </div>)}
          <Button type="button" variant="outline" disabled={disabled || question.options.length >= 100} onClick={() => update(index, { options: [...question.options, ""] })}>إضافة خيار</Button>
        </div>}
      </div>)}
      <Button type="button" variant="outline" disabled={disabled || questions.length >= 100} onClick={() => onChange([...questions, { key: `q_${crypto.randomUUID()}`, title: "", kind: "TEXT", required: false, options: [], order: questions.length }])}>إضافة سؤال</Button>
    </CardContent>
  </Card>;
}
