import 'package:flutter/material.dart';
import '../data/guardian_activities_service.dart';

class GuardianActivityRegistrationForm extends StatefulWidget {
  const GuardianActivityRegistrationForm({super.key, required this.activity, required this.student, required this.service});
  final GuardianActivity activity;
  final GuardianActivityStudent student;
  final GuardianActivitiesService service;
  @override
  State<GuardianActivityRegistrationForm> createState() => _GuardianActivityRegistrationFormState();
}

class _GuardianActivityRegistrationFormState extends State<GuardianActivityRegistrationForm> {
  final Map<String, Object> _answers = {};
  bool _consent = false;
  bool _submitting = false;
  String? _error;

  Future<void> _submit() async {
    if (_submitting) return;
    final answers = <Map<String, dynamic>>[];
    for (final question in widget.activity.questions) {
      final answer = _answers[question.key];
      final blank = answer == null || (answer is String && answer.trim().isEmpty) || (answer is List && answer.isEmpty);
      if (blank) {
        if (question.requiredAnswer) { setState(() { _error = 'يرجى الإجابة عن السؤال: ${question.title}'; }); return; }
        continue;
      }
      Object? value = answer;
      if (question.kind == 'NUMBER') {
        final number = num.tryParse((answer as String).trim());
        if (number == null || !number.isFinite) { setState(() { _error = 'يرجى إدخال رقم صحيح للسؤال: ${question.title}'; }); return; }
        value = number;
      } else if (question.kind == 'TEXT') {
        final text = (answer as String).trim();
        if (text.length > 4000) { setState(() { _error = 'الإجابة طويلة جدًا: ${question.title}'; }); return; }
        value = text;
      }
      answers.add({'questionKey': question.key, 'value': value});
    }
    if (widget.activity.requiresConsent && !_consent) { setState(() { _error = 'يرجى الموافقة على إقرار ولي الأمر.'; }); return; }
    setState(() { _submitting = true; _error = null; });
    try {
      final status = await widget.service.register(activity: widget.activity, student: widget.student, consent: _consent, answers: answers);
      if (mounted) Navigator.of(context).pop(status);
    } catch (error) {
      if (mounted) setState(() { _error = 'تعذر التسجيل: $error'; });
    } finally {
      if (mounted) setState(() { _submitting = false; });
    }
  }

  @override
  Widget build(BuildContext context) => PopScope(
    canPop: !_submitting,
    child: AlertDialog(
      title: const Text('نموذج تسجيل النشاط'),
      content: SizedBox(width: 520, child: SingleChildScrollView(child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, mainAxisSize: MainAxisSize.min, children: [
        Text('الطالب: ${widget.student.name}'),
        if (widget.student.wouldWaitlist) const Padding(padding: EdgeInsets.only(top: 8), child: Text('سيُسجل الطلب في قائمة الانتظار إذا ظلت المقاعد ممتلئة.')),
        for (var index = 0; index < widget.activity.questions.length; index++) _question(widget.activity.questions[index], index),
        if (widget.activity.requiresConsent) CheckboxListTile(
          contentPadding: EdgeInsets.zero,
          value: _consent, onChanged: _submitting ? null : (value) => setState(() { _consent = value == true; }),
          title: Text(widget.activity.consentText.isEmpty ? 'أوافق على تسجيل الطالب في النشاط.' : widget.activity.consentText),
          subtitle: const Text('الموافقة مطلوبة لإتمام التسجيل'),
          controlAffinity: ListTileControlAffinity.leading,
        ),
        if (_error != null) Padding(padding: const EdgeInsets.only(top: 12), child: Text(_error!, style: TextStyle(color: Theme.of(context).colorScheme.error))),
      ]))),
      actions: [
        TextButton(onPressed: _submitting ? null : () => Navigator.of(context).pop(), child: const Text('إلغاء')),
        FilledButton(onPressed: _submitting ? null : _submit, child: Text(_submitting ? 'جارٍ التسجيل...' : 'تأكيد التسجيل')),
      ],
    ),
  );

  Widget _question(GuardianActivityQuestion question, int index) {
    final label = '${index + 1}. ${question.title}${question.requiredAnswer ? ' *' : ''}';
    final answer = _answers[question.key];
    Widget field;
    switch (question.kind) {
      case 'TEXT':
      case 'NUMBER':
        field = TextFormField(
          enabled: !_submitting,
          keyboardType: question.kind == 'NUMBER' ? const TextInputType.numberWithOptions(decimal: true, signed: true) : TextInputType.multiline,
          maxLines: question.kind == 'TEXT' ? 3 : 1,
          decoration: const InputDecoration(border: OutlineInputBorder()),
          onChanged: (value) { _answers[question.key] = value; },
        );
        break;
      case 'YES_NO':
        field = DropdownButtonFormField<bool>(
          initialValue: answer is bool ? answer : null,
          decoration: const InputDecoration(border: OutlineInputBorder()),
          items: const [DropdownMenuItem(value: true, child: Text('نعم')), DropdownMenuItem(value: false, child: Text('لا'))],
          onChanged: _submitting ? null : (value) => setState(() { if (value != null) _answers[question.key] = value; }),
        );
        break;
      case 'CHOICE':
        field = DropdownButtonFormField<String>(
          initialValue: answer is String ? answer : null,
          decoration: const InputDecoration(border: OutlineInputBorder()),
          items: question.options.map((option) => DropdownMenuItem(value: option, child: Text(option))).toList(),
          onChanged: _submitting ? null : (value) => setState(() { if (value != null) _answers[question.key] = value; }),
        );
        break;
      default:
        final selected = answer is List<String> ? answer : <String>[];
        field = Column(children: question.options.map((option) => CheckboxListTile(
          contentPadding: EdgeInsets.zero, title: Text(option), value: selected.contains(option),
          onChanged: _submitting ? null : (checked) => setState(() { _answers[question.key] = checked == true ? [...selected, option] : selected.where((value) => value != option).toList(); }),
          controlAffinity: ListTileControlAffinity.leading,
        )).toList());
    }
    return Padding(padding: const EdgeInsets.only(top: 16), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      Text(label, style: const TextStyle(fontWeight: FontWeight.bold)),
      if (question.description.isNotEmpty) Text(question.description),
      const SizedBox(height: 8), field,
    ]));
  }
}
