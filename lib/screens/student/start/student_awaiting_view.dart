import 'package:material_ui/material_ui.dart';
import 'package:provider/provider.dart';

import '../../../providers/student_provider.dart';
import '../../../widgets/common/auth_scaffold.dart';
import 'student_start_widgets.dart';

/// The details did not match, so the Registrar was asked to check them. The
/// student waits here; the Registrar decides after confirming who they are.
class StudentAwaitingView extends StatelessWidget {
  const StudentAwaitingView({super.key});

  @override
  Widget build(BuildContext context) {
    final student = context.watch<StudentProvider>();

    return AuthScaffold(
      title: 'School App Student Access',
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          const StartHeading('Waiting for the Registrar'),
          const SizedBox(height: 8),
          const Text(
            'The Registrar has been asked to check your details. Visit or '
            'call the Registrar so they can confirm who you are, then tap '
            'the button below.',
            textAlign: TextAlign.center,
          ),
          if (student.lastError != null) StartError(student.lastError!),
          const SizedBox(height: 24),
          ElevatedButton(
            onPressed: student.isBusy ? null : student.retry,
            child: const Text('Check again'),
          ),
        ],
      ),
    );
  }
}
