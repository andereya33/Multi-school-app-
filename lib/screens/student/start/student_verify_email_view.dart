import 'package:material_ui/material_ui.dart';
import 'package:provider/provider.dart';

import '../../../providers/student_provider.dart';
import '../../../widgets/common/auth_scaffold.dart';
import '../../../widgets/common/app_error_display.dart';
import 'student_start_widgets.dart';

/// An email sign-in must be verified before the student number is asked for.
class StudentVerifyEmailView extends StatefulWidget {
  const StudentVerifyEmailView({super.key});

  @override
  State<StudentVerifyEmailView> createState() => _StudentVerifyEmailViewState();
}

class _StudentVerifyEmailViewState extends State<StudentVerifyEmailView> {
  String? _note;

  @override
  Widget build(BuildContext context) {
    final student = context.watch<StudentProvider>();
    final error = student.lastError;

    return AuthScaffold(
      title: 'School App Student Access',
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          const StartHeading('Verify your email'),
          const SizedBox(height: 8),
          const Text(
            'We sent a link to your email address. Open it, then come back '
            'and tap the button below.',
            textAlign: TextAlign.center,
          ),
          if (error != null) AppInlineError(failure: error),
          if (_note != null) ...[
            const SizedBox(height: 8),
            Text(_note!, textAlign: TextAlign.center),
          ],
          const SizedBox(height: 24),
          ElevatedButton(
            onPressed: student.isBusy
                ? null
                : () async {
                    final ok =
                        await context.read<StudentProvider>().checkEmailVerified();
                    if (!ok && mounted) {
                      setState(() => _note = 'Not verified yet.');
                    }
                  },
            child: const Text('I have verified my email'),
          ),
          TextButton(
            onPressed: student.isBusy
                ? null
                : () async {
                    await context.read<StudentProvider>().resendVerification();
                    if (mounted) setState(() => _note = 'Link sent again.');
                  },
            child: const Text('Send the link again'),
          ),
          const StudentSignOutButton(),
        ],
      ),
    );
  }
}
