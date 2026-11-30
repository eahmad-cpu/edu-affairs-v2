import 'dart:async';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';
import '../../../shared/theme/app_tokens.dart';
import '../../../shared/widgets/app_card.dart';
import '../../../shared/widgets/app_content_container.dart';
import '../../../shared/widgets/app_empty_state.dart';
import '../../../shared/widgets/app_error_state.dart';
import '../../../shared/widgets/app_loading_state.dart';
import '../data/guardian_activities_service.dart';
import 'guardian_activity_registration_form.dart';

class GuardianActivitiesView extends StatefulWidget {
  const GuardianActivitiesView({super.key, this.studentId});
  final String? studentId;
  @override
  State<GuardianActivitiesView> createState() => _GuardianActivitiesViewState();
}

class _GuardianActivitiesViewState extends State<GuardianActivitiesView> {
  final _service = GuardianActivitiesService();
  late Future<List<GuardianActivity>> _future;
  String? _registering;
  String? _uid;
  StreamSubscription<User?>? _authSubscription;

  @override
  void initState() {
    super.initState();
    _uid = FirebaseAuth.instance.currentUser?.uid;
    _future = _service.loadActivities();
    _authSubscription = FirebaseAuth.instance.authStateChanges().listen((user) {
      if (!mounted || user?.uid == _uid) return;
      _uid = user?.uid;
      setState(() { _future = _service.loadActivities(); });
    });
  }
  @override
  void dispose() { _authSubscription?.cancel(); super.dispose(); }
  @override
  void didUpdateWidget(covariant GuardianActivitiesView oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.studentId != widget.studentId) _future = _service.loadActivities();
  }
  Future<void> _reload() async {
    final next = _service.loadActivities();
    setState(() { _future = next; });
    try { await next; } catch (_) { /* FutureBuilder displays the error. */ }
  }

  Future<void> _register(GuardianActivity activity, GuardianActivityStudent student) async {
    if (_registering != null) return;
    setState(() { _registering = '${activity.orgId}:${activity.id}:${student.id}'; });
    try {
      final status = await showDialog<String>(
        context: context,
        barrierDismissible: false,
        builder: (context) => GuardianActivityRegistrationForm(activity: activity, student: student, service: _service),
      );
      if (!mounted) return;
      if (status == null) return;
      final message = switch (status) {
        'CONFIRMED' => 'تم تأكيد التسجيل',
        'WAITLISTED' => 'تم تسجيل الطلب في قائمة الانتظار',
        'PENDING' => 'تم إرسال الطلب وهو بانتظار المراجعة',
        _ => 'حالة التسجيل: ${_registrationStatus(status)}',
      };
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(message)));
      await _reload();
    } catch (error) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('تعذر التسجيل: $error')));
    } finally {
      if (mounted) setState(() { _registering = null; });
    }
  }

  @override
  Widget build(BuildContext context) => SafeArea(
    top: false,
    child: AppContentContainer(child: FutureBuilder<List<GuardianActivity>>(
      future: _future,
      builder: (context, snapshot) {
        if (snapshot.connectionState == ConnectionState.waiting) return const AppLoadingState(message: 'جاري تحميل الأنشطة...');
        if (snapshot.hasError) return AppErrorState(title: 'تعذر تحميل الأنشطة', message: snapshot.error.toString(), onRetry: _reload);
        final visible = (snapshot.data ?? []).where((activity) => widget.studentId == null || activity.students.any((student) => student.id == widget.studentId)).toList();
        if (visible.isEmpty) return AppEmptyState(icon: Icons.event_busy_rounded, title: 'لا توجد أنشطة', message: 'لا توجد أنشطة متاحة حاليًا.', action: OutlinedButton.icon(onPressed: _reload, icon: const Icon(Icons.refresh), label: const Text('تحديث')));
        final groups = <String, List<GuardianActivity>>{'المتاحة': [], 'مشاركات أبنائي': [], 'السابقة': []};
        for (final activity in visible) {
          final students = _studentsFor(activity);
          final registrations = students.where((student) => student.status.isNotEmpty).toList();
          final past = activity.status == 'COMPLETED' || (registrations.isNotEmpty && registrations.every((student) => const {'CANCELLED', 'REJECTED', 'ATTENDED', 'ABSENT', 'COMPLETED'}.contains(student.status)));
          groups[past ? 'السابقة' : registrations.isNotEmpty ? 'مشاركات أبنائي' : 'المتاحة']!.add(activity);
        }
        return RefreshIndicator(onRefresh: _reload, child: ListView(
          physics: const AlwaysScrollableScrollPhysics(), padding: const EdgeInsets.all(AppSpacing.lg),
          children: [for (final section in groups.entries) ...[
            Padding(padding: const EdgeInsets.symmetric(vertical: 12), child: Text(section.key, style: Theme.of(context).textTheme.titleLarge)),
            if (section.value.isEmpty) const Padding(padding: EdgeInsets.only(bottom: 12), child: Text('لا توجد أنشطة في هذا القسم.')),
            for (final activity in section.value) Padding(padding: const EdgeInsets.only(bottom: 12), child: _ActivityCard(activity: activity, students: _studentsFor(activity), busy: _registering != null, onRegister: (student) => _register(activity, student))),
          ]],
        ));
      },
    )),
  );

  List<GuardianActivityStudent> _studentsFor(GuardianActivity activity) => widget.studentId == null ? activity.students : activity.students.where((student) => student.id == widget.studentId).toList();
}

class _ActivityCard extends StatelessWidget {
  const _ActivityCard({required this.activity, required this.students, required this.busy, required this.onRegister});
  final GuardianActivity activity;
  final List<GuardianActivityStudent> students;
  final bool busy;
  final ValueChanged<GuardianActivityStudent> onRegister;

  @override
  Widget build(BuildContext context) {
    final now = DateTime.now().millisecondsSinceEpoch;
    final windowOpen = activity.registrationEligible && activity.status == 'REGISTRATION_OPEN' && (activity.registrationOpensAt == null || activity.registrationOpensAt! <= now) && (activity.registrationClosesAt == null || activity.registrationClosesAt! >= now);
    return AppCard(child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Row(children: [Expanded(child: Text(activity.title.isEmpty ? 'نشاط مدرسي' : activity.title, style: Theme.of(context).textTheme.titleMedium)), Chip(label: Text(_activityStatus(activity.status)))]),
      if (activity.shortDescription.isNotEmpty) Text(activity.shortDescription),
      if (activity.description.isNotEmpty) Padding(padding: const EdgeInsets.only(top: 8), child: Text(activity.description)),
      if (activity.startsAt != null) Padding(padding: const EdgeInsets.only(top: 8), child: Text('بداية النشاط: ${_date(activity.startsAt!)}')),
      if (activity.registrationClosesAt != null) Text('نهاية التسجيل: ${_date(activity.registrationClosesAt!)}'),
      if (activity.locationTitle.isNotEmpty) Text('المكان: ${activity.locationTitle}'),
      if (!activity.formAvailable) const Text('نموذج التسجيل غير متاح حاليًا، يرجى التواصل مع المدرسة.'),
      const SizedBox(height: 8),
      for (final student in students) ...[
        const Divider(),
        Text(student.name.isEmpty ? 'الطالب' : student.name, style: const TextStyle(fontWeight: FontWeight.bold)),
        Text(student.status.isEmpty ? 'لم يتم التسجيل' : 'حالة التسجيل: ${_registrationStatus(student.status)}'),
        if (student.attendanceStatus == 'PRESENT') const Text('الحضور: حاضر') else if (student.attendanceStatus == 'ABSENT') const Text('الحضور: غائب') else const Text('الحضور: لم يسجل بعد'),
        if (student.result != null) Text('النتيجة: ${_resultText(student.result!)}'),
        if (student.result == null && student.status.isNotEmpty) const Text('لا توجد نتيجة منشورة بعد.'),
        if (student.result?['hasCertificate'] == true) _CertificateButton(activity: activity, student: student),
        if (windowOpen && student.canRegister) Align(alignment: AlignmentDirectional.centerStart, child: OutlinedButton.icon(onPressed: busy ? null : () => onRegister(student), icon: const Icon(Icons.how_to_reg), label: Text(student.wouldWaitlist ? 'التسجيل في قائمة الانتظار' : 'تسجيل الطالب'))),
      ],
    ]));
  }
}

class _CertificateButton extends StatefulWidget {
  const _CertificateButton({required this.activity, required this.student});
  final GuardianActivity activity;
  final GuardianActivityStudent student;
  @override
  State<_CertificateButton> createState() => _CertificateButtonState();
}

class _CertificateButtonState extends State<_CertificateButton> {
  bool _loading = false;
  String? _error;
  Future<void> _open() async {
    setState(() { _loading = true; _error = null; });
    try {
      final uri = await GuardianActivitiesService().certificateUrl(widget.activity, widget.student);
      if (!await launchUrl(uri, mode: LaunchMode.externalApplication)) throw StateError('تعذر فتح الشهادة');
    } catch (_) {
      if (mounted) setState(() { _error = 'تعذر فتح الشهادة. يرجى المحاولة أو التواصل مع المدرسة.'; });
    } finally {
      if (mounted) setState(() { _loading = false; });
    }
  }
  @override
  Widget build(BuildContext context) => Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
    TextButton.icon(onPressed: _loading ? null : _open, icon: _loading ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2)) : const Icon(Icons.workspace_premium_outlined), label: const Text('فتح الشهادة')),
    if (_error != null) Text(_error!, style: TextStyle(color: Theme.of(context).colorScheme.error)),
  ]);
}

String _activityStatus(String status) => switch (status) {
  'PUBLISHED' => 'منشور', 'REGISTRATION_OPEN' => 'التسجيل مفتوح', 'REGISTRATION_CLOSED' => 'انتهى التسجيل',
  'IN_PROGRESS' => 'النشاط قائم', 'COMPLETED' => 'مكتمل', _ => status,
};
String _registrationStatus(String status) => switch (status) {
  'PENDING' => 'بانتظار المراجعة', 'CONFIRMED' => 'مؤكد', 'WAITLISTED' => 'قائمة الانتظار', 'REJECTED' => 'مرفوض',
  'CANCELLED' => 'ملغي', 'ATTENDED' => 'حضر', 'ABSENT' => 'غائب', 'COMPLETED' => 'مكتمل', _ => status,
};
String _resultText(Map<String, dynamic> result) {
  final title = result['title'];
  final type = result['resultType'];
  final fallback = switch (type) {
    'PARTICIPATION' => 'مشاركة', 'WINNER' => 'فائز', 'RANK' || 'RANKED' => 'مركز',
    'SCORE' => 'درجة', 'CERTIFICATE' => 'شهادة', 'HONORABLE_MENTION' => 'تميز', _ => 'متاحة',
  };
  final value = title is String && title.isNotEmpty ? title : fallback;
  final score = result['score'];
  final maxScore = result['maxScore'];
  final note = result['note'];
  final rank = result['rank'];
  return '$value${rank is num ? ' • المركز $rank' : ''}${score is num ? ' • $score${maxScore is num ? ' / $maxScore' : ''}' : ''}${note is String && note.isNotEmpty ? ' • $note' : ''}';
}
String _date(int timestamp) {
  final date = DateTime.fromMillisecondsSinceEpoch(timestamp);
  return '${date.year}/${date.month}/${date.day} ${date.hour.toString().padLeft(2, '0')}:${date.minute.toString().padLeft(2, '0')}';
}
