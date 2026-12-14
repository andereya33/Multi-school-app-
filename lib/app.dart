import 'package:material_ui/material_ui.dart';
import 'package:provider/provider.dart';

import 'core/router/app_router.dart';
import 'core/theme/app_theme.dart';
import 'providers/auth_provider.dart';
import 'providers/setup_provider.dart';
import 'providers/student_provider.dart';
import 'providers/structure_provider.dart';
import 'providers/tutor_provider.dart';
import 'providers/content_provider.dart';
import 'widgets/common/offline_banner.dart';
import 'widgets/staff/phone_prompt.dart';

/// App root: providers and router, kept apart from main() for testing.
class SchoolApp extends StatelessWidget {
  const SchoolApp({super.key});

  @override
  Widget build(BuildContext context) {
    return MultiProvider(
      providers: [
        // The router guard reads Auth and Student providers, so they live here.
        ChangeNotifierProvider(create: (_) => AuthProvider()),
        ChangeNotifierProvider(create: (_) => SetupProvider()),
        // Follows the sign-in: a student account steps through link and PIN.
        ChangeNotifierProvider(
          create: (context) =>
              StudentProvider()..bindTo(context.read<AuthProvider>()),
        ),
        ChangeNotifierProvider(create: (_) => StructureProvider()),
        ChangeNotifierProvider(create: (_) => TutorProvider()),
        ChangeNotifierProvider(create: (_) => ContentProvider()),
      ],
      child: Builder(
        builder: (context) {
          // Built once per provider pair; refreshListenable handles later
          // changes.
          final router = buildAppRouter(
            authProvider: context.read<AuthProvider>(),
            studentProvider: context.read<StudentProvider>(),
            setupProvider: context.read<SetupProvider>(),
          );

          return MaterialApp.router(
            title: 'School App',
            debugShowCheckedModeBanner: false,
            theme: AppTheme.lightTheme,
            darkTheme: AppTheme.darkTheme,
            // Follow the system light/dark setting live.
            themeMode: ThemeMode.system,
            routerConfig: router,
            builder: (context, child) => OfflineBanner(
              child: PhonePrompt(child: child ?? const SizedBox.shrink()),
            ),
          );
        },
      ),
    );
  }
}
