import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import '../../../shared/widgets/app_background.dart';
import 'guardian_activities_view.dart';

class StudentActivitiesScreen extends StatelessWidget {
  const StudentActivitiesScreen({required this.studentId, super.key});
  final String studentId;
  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: const Text('الأنشطة'), leading: IconButton(onPressed: () => context.pop(), icon: const Icon(Icons.arrow_back_rounded))),
    body: AppBackground(child: GuardianActivitiesView(studentId: studentId)),
  );
}
