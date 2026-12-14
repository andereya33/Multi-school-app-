import 'package:material_ui/material_ui.dart';
import 'package:provider/provider.dart';

import '../../../providers/student_provider.dart';
import '../../../widgets/common/app_loading_indicator.dart';
import '../../../widgets/common/auth_scaffold.dart';
import 'student_awaiting_view.dart';
import 'student_claim_view.dart';
import 'student_confirm_view.dart';
import 'student_pin_views.dart';
import 'student_reset_pin_view.dart';
import 'student_sign_in_view.dart';
import 'student_start_widgets.dart';
import 'student_verify_email_view.dart';
import 'student_welcome_view.dart';

/// The one Student entry. The sign-in decides which step shows: sign in,
/// verify email, Welcome, claim, confirm, set PIN or enter PIN. The router
/// moves a student on to the dashboard once everything is done.
class StudentStartScreen extends StatelessWidget {
  const StudentStartScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final student = context.watch<StudentProvider>();

    if (student.isRestoring) {
      return const Scaffold(body: AppLoadingIndicator(message: 'Loading…'));
    }

    return switch (student.stage) {
      StudentStage.signedOut => const StudentSignInView(),
      StudentStage.checking ||
      StudentStage.active =>
        const Scaffold(body: AppLoadingIndicator(message: 'Loading your account…')),
      StudentStage.verifyEmail => const StudentVerifyEmailView(),
      StudentStage.welcome => const StudentWelcomeView(),
      StudentStage.claim => const StudentClaimView(),
      StudentStage.confirm => const StudentConfirmView(),
      StudentStage.awaitingRegistrar => const StudentAwaitingView(),
      StudentStage.setPin => const StudentSetPinView(),
      StudentStage.enterPin => const StudentEnterPinView(),
      StudentStage.resetPin => const StudentResetPinView(),
      StudentStage.error => const _StudentErrorView(),
    };
  }
}

class _StudentErrorView extends StatelessWidget {
  const _StudentErrorView();

  @override
  Widget build(BuildContext context) {
    final student = context.watch<StudentProvider>();
    return AuthScaffold(
      title: 'School App Student Access',
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(
            student.lastError?.message ?? 'Something went wrong. Try again.',
            textAlign: TextAlign.center,
          ),
          const SizedBox(height: 24),
          ElevatedButton(
            onPressed: student.retry,
            child: const Text('Try again'),
          ),
          const SizedBox(height: 8),
          const StudentSignOutButton(),
        ],
      ),
    );
  }
}
