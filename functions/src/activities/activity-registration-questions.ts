import { HttpsError } from "firebase-functions/v2/https";
import { SchoolActivityQuestionSchema, SchoolActivityRegistrationAnswerSchema, type SchoolActivityQuestion, type SchoolActivityRegistrationAnswer } from "@takween/contracts";

export function parseActivityQuestions(value: unknown): SchoolActivityQuestion[] {
  if (value == null) return [];
  if (!Array.isArray(value) || value.length > 100) throw new HttpsError("failed-precondition", "Invalid activity registration questions.");
  const questions: SchoolActivityQuestion[] = [];
  const keys = new Set<string>();
  for (const raw of value) {
    const parsed = SchoolActivityQuestionSchema.safeParse(raw);
    if (!parsed.success) throw new HttpsError("failed-precondition", "Invalid activity registration question.");
    const question = parsed.data;
    if (!question.key.trim() || question.key !== question.key.trim() || question.key.length > 200 || !question.title.trim() || question.title.length > 1000 || keys.has(question.key) || question.options.length > 100 || question.options.some((option) => !option.trim() || option.length > 500) || new Set(question.options).size !== question.options.length || (["CHOICE", "MULTI_CHOICE"].includes(question.kind) && question.options.length === 0)) throw new HttpsError("failed-precondition", "Invalid activity registration question.");
    keys.add(question.key);
    questions.push(question);
  }
  return questions.sort((left, right) => left.order - right.order);
}

export function validateActivityAnswers(questions: SchoolActivityQuestion[], value: unknown): SchoolActivityRegistrationAnswer[] {
  if (value == null) value = [];
  if (!Array.isArray(value) || value.length > questions.length) throw new HttpsError("invalid-argument", "Invalid registration answers.");
  const byKey = new Map<string, SchoolActivityRegistrationAnswer>();
  const questionByKey = new Map(questions.map((question) => [question.key, question]));
  for (const raw of value) {
    const parsed = SchoolActivityRegistrationAnswerSchema.omit({ questionTitle: true }).strict().safeParse(raw);
    if (!parsed.success) throw new HttpsError("invalid-argument", "Invalid registration answer.");
    const { questionKey, value: answer } = parsed.data;
    const question = questionByKey.get(questionKey);
    if (!question || byKey.has(questionKey)) throw new HttpsError("invalid-argument", "Unknown or duplicate question.");
    let valid = false;
    switch (question.kind) {
      case "TEXT": valid = typeof answer === "string" && answer.trim().length > 0 && answer.length <= 4000; break;
      case "NUMBER": valid = typeof answer === "number" && Number.isFinite(answer); break;
      case "YES_NO": valid = typeof answer === "boolean"; break;
      case "CHOICE": valid = typeof answer === "string" && question.options.includes(answer); break;
      case "MULTI_CHOICE": valid = Array.isArray(answer) && answer.length > 0 && new Set(answer).size === answer.length && answer.every((option) => question.options.includes(option)); break;
    }
    if (!valid) throw new HttpsError("invalid-argument", "Invalid answer for registration question.");
    byKey.set(questionKey, { questionKey, questionTitle: question.title, value: answer });
  }
  if (questions.some((question) => question.required && !byKey.has(question.key))) throw new HttpsError("invalid-argument", "Required registration answer missing.");
  return questions.flatMap((question) => { const answer = byKey.get(question.key); return answer ? [answer] : []; });
}
