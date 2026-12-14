import 'package:material_ui/material_ui.dart';
import 'package:provider/provider.dart';

import '../../../core/constants/academic_structure.dart';
import '../../../providers/student_provider.dart';
import '../../../widgets/common/auth_scaffold.dart';
import '../settings/settings_info_row.dart';
import 'student_start_widgets.dart';

/// The matched record. Accept ties the number to this account; Cancel changes
/// nothing.
class StudentConfirmView extends StatelessWidget {
  const StudentConfirmView({super.key});

  @override
  Widget build(BuildContext context) {
    final student = context.watch<StudentProvider>();
    final preview = student.preview;
    if (preview == null) return const SizedBox.shrink();

    final track = ProgramType.values
        .where((p) => p.name == preview.programType)
        .map((p) => kTrackDefinitions[p]?.label)
        .firstOrNull;

    return AuthScaffold(
      title: 'School App Student Access',
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          const StartHeading('Is this you?'),
          const SizedBox(height: 16),
          Card(
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  SettingsInfoRow(label: 'Name', value: preview.name),
                  SettingsInfoRow(
                    label: 'Student number',
                    value: preview.studentNumber,
                  ),
                  if (track != null)
                    SettingsInfoRow(label: 'Programme', value: track),
                ],
              ),
            ),
          ),
          if (student.lastError != null) StartError(student.lastError!),
          const SizedBox(height: 24),
          ElevatedButton(
            onPressed: student.isBusy ? null : student.acceptClaim,
            child: const Text('Yes, this is me'),
          ),
          TextButton(
            onPressed: student.isBusy ? null : student.cancelClaim,
            child: const Text('Cancel'),
          ),
        ],
      ),
    );
  }
}
