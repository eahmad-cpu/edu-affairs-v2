import 'package:cloud_functions/cloud_functions.dart';
import 'package:firebase_auth/firebase_auth.dart';

class GuardianActivityQuestion {
  const GuardianActivityQuestion({required this.key, required this.title, required this.description, required this.kind, required this.requiredAnswer, required this.options});
  final String key, title, description, kind;
  final bool requiredAnswer;
  final List<String> options;
  factory GuardianActivityQuestion.fromMap(Map<String, dynamic> data) {
    final key = _text(data['key']);
    final title = _text(data['title']);
    final kind = _text(data['kind']);
    final options = data['options'];
    if (key.isEmpty || title.isEmpty || !const {'TEXT', 'NUMBER', 'YES_NO', 'CHOICE', 'MULTI_CHOICE'}.contains(kind) || options is! List || options.any((item) => item is! String)) {
      throw const FormatException('بيانات أسئلة التسجيل غير صالحة.');
    }
    return GuardianActivityQuestion(key: key, title: title, description: _text(data['description']), kind: kind, requiredAnswer: data['required'] == true, options: options.cast<String>().toList());
  }
}

class GuardianActivityStudent {
  const GuardianActivityStudent({required this.id, required this.name, required this.status, required this.attendanceStatus, required this.canRegister, required this.wouldWaitlist, required this.result});
  final String id;
  final String name;
  final String status;
  final String attendanceStatus;
  final bool canRegister;
  final bool wouldWaitlist;
  final Map<String, dynamic>? result;

  factory GuardianActivityStudent.fromMap(Map<String, dynamic> data) => GuardianActivityStudent(
    id: _text(data['studentId']), name: _text(data['studentName']), status: _text(data['registrationStatus']),
    attendanceStatus: _text(data['attendanceStatus']),
    canRegister: data['canRegister'] == true, wouldWaitlist: data['wouldWaitlist'] == true,
    result: data['result'] is Map ? Map<String, dynamic>.from(data['result'] as Map) : null,
  );
}

class GuardianActivity {
  const GuardianActivity({required this.id, required this.orgId, required this.schoolId, required this.title, required this.description, required this.shortDescription, required this.status, required this.startsAt, required this.registrationOpensAt, required this.registrationClosesAt, required this.locationTitle, required this.requiresConsent, required this.consentText, required this.registrationEligible, required this.formAvailable, required this.questions, required this.students});
  final String id, orgId, schoolId, title, description, shortDescription, status, locationTitle, consentText;
  final int? startsAt, registrationOpensAt, registrationClosesAt;
  final bool requiresConsent, registrationEligible, formAvailable;
  final List<GuardianActivityQuestion> questions;
  final List<GuardianActivityStudent> students;

  factory GuardianActivity.fromMap(Map<String, dynamic> data) {
    final students = data['students'];
    if (students is! List) throw const FormatException('بيانات الطلاب في النشاط غير صالحة.');
    final rawQuestions = data['registrationQuestions'] ?? const [];
    if (rawQuestions is! List || rawQuestions.any((item) => item is! Map)) throw const FormatException('أسئلة التسجيل غير متاحة.');
    final activity = GuardianActivity(
      id: _text(data['id']), orgId: _text(data['orgId']), schoolId: _text(data['schoolId']),
      title: _text(data['title']), description: _text(data['description']), shortDescription: _text(data['shortDescription']),
      status: _text(data['status']), startsAt: _number(data['startsAt']), registrationOpensAt: _number(data['registrationOpensAt']),
      registrationClosesAt: _number(data['registrationClosesAt']), locationTitle: _text(data['locationTitle']),
      requiresConsent: data['requiresGuardianConsent'] == true, consentText: _text(data['consentText']),
      registrationEligible: data['registrationEligible'] == true,
      formAvailable: data['registrationFormAvailable'] == true,
      questions: rawQuestions.map((item) => GuardianActivityQuestion.fromMap(Map<String, dynamic>.from(item as Map))).toList(),
      students: students.whereType<Map>().map((item) => GuardianActivityStudent.fromMap(Map<String, dynamic>.from(item))).where((item) => item.id.isNotEmpty).toList(),
    );
    if (activity.id.isEmpty || activity.orgId.isEmpty || activity.schoolId.isEmpty) throw const FormatException('بيانات النشاط غير صالحة.');
    return activity;
  }
}

class GuardianActivitiesService {
  GuardianActivitiesService({FirebaseFunctions? functions}) : _functions = functions ?? FirebaseFunctions.instanceFor(region: 'me-central2');
  final FirebaseFunctions _functions;

  Future<Uri> certificateUrl(GuardianActivity activity, GuardianActivityStudent student) async {
    final uid = FirebaseAuth.instance.currentUser?.uid;
    if (uid == null) throw StateError('لم يتم تسجيل الدخول.');
    final response = await _functions.httpsCallable('getMyGuardianActivityCertificate').call({'orgId': activity.orgId, 'activityId': activity.id, 'studentId': student.id});
    if (FirebaseAuth.instance.currentUser?.uid != uid) throw StateError('تغير الحساب.');
    final data = response.data;
    final url = data is Map ? data['url'] : null;
    final uri = url is String ? Uri.tryParse(url) : null;
    if (uri == null || uri.scheme != 'https') throw const FormatException('رابط الشهادة غير صالح.');
    return uri;
  }

  Future<List<GuardianActivity>> loadActivities() async {
    final initialUid = FirebaseAuth.instance.currentUser?.uid;
    if (initialUid == null) throw StateError('لم يتم تسجيل الدخول.');
    final byKey = <String, GuardianActivity>{};
    final seenCursors = <String>{};
    Map<String, dynamic>? cursor;
    do {
      final result = await _functions.httpsCallable('getMyGuardianActivities').call({'cursor': cursor});
      if (FirebaseAuth.instance.currentUser?.uid != initialUid) throw StateError('تغير الحساب أثناء تحميل الأنشطة.');
      final data = result.data;
      if (data is! Map || data['items'] is! List) throw const FormatException('استجابة الأنشطة غير صالحة.');
      for (final item in (data['items'] as List)) {
        if (item is! Map) throw const FormatException('بيانات النشاط غير صالحة.');
        final activity = GuardianActivity.fromMap(Map<String, dynamic>.from(item));
        byKey['${activity.orgId}\u0000${activity.schoolId}\u0000${activity.id}'] = activity;
      }
      final next = data['nextCursor'];
      if (next == null) { cursor = null; } else {
        if (next is! Map || next['groupIndex'] is! int || next['after'] is! String) throw const FormatException('مؤشر صفحة الأنشطة غير صالح.');
        cursor = {'groupIndex': next['groupIndex'], 'after': next['after']};
        final key = '${next['groupIndex']}\u0000${next['after']}';
        if (!seenCursors.add(key)) throw StateError('تكرر مؤشر صفحة الأنشطة.');
      }
    } while (cursor != null);
    final items = byKey.values.toList();
    items.sort((a, b) => (a.startsAt ?? 0).compareTo(b.startsAt ?? 0));
    return items;
  }

  Future<String> register({required GuardianActivity activity, required GuardianActivityStudent student, required bool consent, required List<Map<String, dynamic>> answers}) async {
    final now = DateTime.now().millisecondsSinceEpoch;
    if (!activity.formAvailable || !activity.registrationEligible || activity.status != 'REGISTRATION_OPEN' || !student.canRegister || (activity.registrationOpensAt != null && activity.registrationOpensAt! > now) || (activity.registrationClosesAt != null && activity.registrationClosesAt! < now)) throw StateError('التسجيل غير متاح حاليًا.');
    final result = await _functions.httpsCallable('registerStudentInActivity').call({
      'orgId': activity.orgId, 'activityId': activity.id, 'studentId': student.id, 'guardianConsentAccepted': consent, 'answers': answers,
    });
    final data = result.data;
    if (data is! Map || data['ok'] != true || data['status'] is! String) throw const FormatException('تعذر تأكيد نتيجة التسجيل.');
    return data['status'] as String;
  }
}

String _text(Object? value) => value is String ? value.trim() : '';
int? _number(Object? value) => value is num ? value.toInt() : null;
