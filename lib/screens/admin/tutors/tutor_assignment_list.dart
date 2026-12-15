import 'package:material_ui/material_ui.dart';
import '../../../core/errors/app_failure.dart';
import '../../../data/models/tutor_assignment.dart';
import '../../../data/repositories/tutor_repository.dart';
import '../../../providers/tutor_provider.dart';
import '../../../core/school/school_db.dart';

/// A tutor's subjects, each with a Remove button. Removing moves the
/// assignment to the Trash, or sends it to the Registrar for approval while
/// his Auto-verify is off.
class TutorAssignmentList extends StatefulWidget {
  final String tutorId;
  final TutorProvider tutorProvider;

  const TutorAssignmentList({
    super.key,
    required this.tutorId,
    required this.tutorProvider,
  });

  @override
  State<TutorAssignmentList> createState() => _TutorAssignmentListState();
}

class _TutorAssignmentListState extends State<TutorAssignmentList> {
  late final Stream<List<TutorAssignment>> _assignments =
      TutorRepository().watchAssignmentsForTutor(widget.tutorId);

  Future<String> _subjectName(String subjectId) async {
    try {
      final doc = await SchoolDb.firestore
          .collection('subjects')
          .doc(subjectId)
          .get();
      return doc.data()?['name'] as String? ?? 'Subject';
    } on FirebaseException {
      return 'Subject';
    }
  }

  Future<void> _remove(TutorAssignment a, String name) async {
    final messenger = ScaffoldMessenger.of(context);
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (c) => AlertDialog(
        title: Text('Remove $name?'),
        content: const Text(
          'The tutor stops teaching this subject. The assignment goes '
          'to Trash.',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(c).pop(false),
            child: const Text('Cancel'),
          ),
          FilledButton(
            onPressed: () => Navigator.of(c).pop(true),
            child: const Text('Remove'),
          ),
        ],
      ),
    );
    if (confirmed != true) return;
    try {
      await widget.tutorProvider.removeAssignment(a.id);
      messenger.showSnackBar(SnackBar(content: Text('$name removed.')));
    } on AppFailure catch (e) {
      // Includes "sent for approval".
      messenger.showSnackBar(SnackBar(content: Text(e.message)));
    }
  }

  @override
  Widget build(BuildContext context) {
    return StreamBuilder<List<TutorAssignment>>(
      stream: _assignments,
      builder: (context, snapshot) {
        final items = snapshot.data ?? const <TutorAssignment>[];
        if (items.isEmpty) return const SizedBox.shrink();
        return Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            const Text('Subjects', style: TextStyle(fontWeight: FontWeight.w600)),
            for (final a in items)
              FutureBuilder<String>(
                future: _subjectName(a.subjectId),
                builder: (context, name) {
                  final label = name.data ?? '...';
                  return ListTile(
                    dense: true,
                    contentPadding: EdgeInsets.zero,
                    title: Text(label),
                    subtitle: a.coversWholeSubject
                        ? null
                        : Text('Topics: ${a.topics.join(', ')}'),
                    trailing: IconButton(
                      icon: const Icon(Icons.link_off),
                      tooltip: 'Remove from subject',
                      onPressed: name.hasData ? () => _remove(a, label) : null,
                    ),
                  );
                },
              ),
            const SizedBox(height: 8),
          ],
        );
      },
    );
  }
}
