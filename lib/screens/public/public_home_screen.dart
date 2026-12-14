import 'package:material_ui/material_ui.dart';
import 'package:go_router/go_router.dart';
import 'package:provider/provider.dart';
import '../../core/constants/user_role.dart';
import '../../core/router/app_routes.dart';
import '../../data/models/public_post.dart';
import '../../providers/auth_provider.dart';
import '../registrar/timetables/timetable_list_screen.dart';
import 'public_feed.dart';

/// Public Space, open without sign-in. Staff and tutors can post; log and
/// review by role.
class PublicHomeScreen extends StatefulWidget {
  const PublicHomeScreen({super.key});

  @override
  State<PublicHomeScreen> createState() => _PublicHomeScreenState();
}

class _PublicHomeScreenState extends State<PublicHomeScreen> {
  // null = "All". Calendar is the `event` category.
  static const List<(String, PublicCategory?)> _tabs = [
    ('All', null),
    ('Announcements', PublicCategory.announcement),
    ('Calendar', PublicCategory.event),
    ('Sports', PublicCategory.sports),
    ('Graduations', PublicCategory.graduation),
    ('Performances', PublicCategory.performance),
    ('Gallery', PublicCategory.gallery),
    ('Info', PublicCategory.info),
  ];

  // Bumped after a new post so every feed reloads.
  int _refreshToken = 0;

  Future<void> _newPost() async {
    final posted = await context.push<bool>(AppRoutes.publicNew);
    if (posted == true && mounted) setState(() => _refreshToken++);
  }

  Future<void> _review() async {
    await context.push(AppRoutes.publicReview);
    if (mounted) setState(() => _refreshToken++);
  }

  Future<void> _openLog() async {
    await context.push(AppRoutes.publicLog);
    if (mounted) setState(() => _refreshToken++);
  }

  @override
  Widget build(BuildContext context) {
    final auth = context.watch<AuthProvider>();
    final canPost = auth.canPostPublicly;
    final canReadLog = auth.isUsableStaffSession &&
        auth.resolvedRole!.canReadPublicLog;
    final canReview =
        auth.isUsableStaffSession && auth.resolvedRole!.canModeratePublic;

    return DefaultTabController(
      length: _tabs.length + 1,
      child: Scaffold(
        appBar: AppBar(
          title: const Text('School App Public Space'),
          actions: [
            if (canReadLog)
              IconButton(
                icon: const Icon(Icons.history),
                tooltip: 'Post log',
                onPressed: _openLog,
              ),
            if (canReview)
              IconButton(
                icon: const Icon(Icons.fact_check),
                tooltip: 'Review tutor posts',
                onPressed: _review,
              ),
          ],
          bottom: TabBar(
            isScrollable: true,
            tabAlignment: TabAlignment.start,
            tabs: [
              for (final t in _tabs) Tab(text: t.$1),
              const Tab(text: 'Timetables'),
            ],
          ),
        ),
        floatingActionButton: canPost
            ? FloatingActionButton.extended(
                onPressed: _newPost,
                icon: const Icon(Icons.add),
                label: const Text('New post'),
              )
            : null,
        body: TabBarView(
          children: [
            for (final t in _tabs)
              Feed(category: t.$2, refreshToken: _refreshToken),
            const TimetableListBody(mode: TimetableListMode.everyone),
          ],
        ),
      ),
    );
  }
}
