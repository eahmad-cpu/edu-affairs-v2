import 'package:flutter/material.dart';
import '../../activities/presentation/guardian_activities_view.dart';

/// The activities tab within the announcements and activities destination.
class ParentAnnouncementsScreen extends StatelessWidget {
  const ParentAnnouncementsScreen({super.key});
  @override
  Widget build(BuildContext context) => const Scaffold(
    backgroundColor: Colors.transparent,
    body: GuardianActivitiesView(),
  );
}
