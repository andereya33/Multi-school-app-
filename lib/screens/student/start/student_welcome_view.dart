import 'dart:async';
import 'package:material_ui/material_ui.dart';
import 'package:provider/provider.dart';

import '../../../data/services/student_topics.dart';
import '../../../providers/auth_provider.dart';
import '../../../providers/student_provider.dart';
import '../../../widgets/common/auth_scaffold.dart';
import 'student_start_widgets.dart';

/// Signed in, no student number yet. Students get their number from the
/// Registrar; until it is linked nothing else is open.
class StudentWelcomeView extends StatelessWidget {
  const StudentWelcomeView({super.key});

  @override
  Widget build(BuildContext context) {
    final student = context.watch<StudentProvider>();
    final uid = context.read<AuthProvider>().firebaseUser?.uid;
    if (student.isAwaitingVerification && uid != null) {
      // So the Registrar's decision reaches this phone. Safe to repeat.
      unawaited(StudentTopics.follow(['user_$uid']));
    }
    return AuthScaffold(
      title: 'School App Student Access',
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          const StartHeading('Welcome to School App'),
          const SizedBox(height: 8),
          if (student.isAwaitingVerification) ...[
            const Text(
              'Your account is waiting for the Registrar to verify it.',
              textAlign: TextAlign.center,
            ),
            const SizedBox(height: 24),
            ElevatedButton(
              onPressed: student.retry,
              child: const Text('Check again'),
            ),
          ] else ...[
            Text(
              student.rejectionReason == null
                  ? 'You need a student number from the Registrar. If you have '
                      'it, enter it below.'
                  : 'The Registrar did not verify your account: '
                      '${student.rejectionReason}',
              textAlign: TextAlign.center,
            ),
            const SizedBox(height: 24),
            ElevatedButton(
              onPressed: student.startClaim,
              child: const Text('I have my student number'),
            ),
          ],
          const StudentSignOutButton(),
        ],
      ),
    );
  }
}
