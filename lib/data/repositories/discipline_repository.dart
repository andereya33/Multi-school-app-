import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';
import '../../core/errors/app_failure.dart';
import '../models/pending_action.dart';
import '../services/verification_gate.dart';
import '../../core/utils/student_number.dart';
import '../models/discipline_case.dart';
import '../services/connectivity_guard.dart';
import '../../core/school/school_db.dart';

/// `discipline_cases`: private record. `student_discipline`: visible cases
/// only.
class DisciplineRepository {
  static const _gate = VerificationGate();

  FirebaseFirestore get _firestore => SchoolDb.firestore;

  CollectionReference<Map<String, dynamic>> get _cases =>
      _firestore.collection('discipline_cases');

  DocumentReference<Map<String, dynamic>> _visible(String studentNumber) => _firestore
      .collection('student_discipline')
      .doc(StudentNumber.bioKey(studentNumber));

  /// For a case not yet saved.
  String newId() => _cases.doc().id;

  /// Every case against a student. Staff only.
  Stream<List<DisciplineCase>> watch(String studentNumber) => _cases
      .where('studentNumber', isEqualTo: studentNumber)
      .snapshots()
      .map((found) => DisciplineCase.sorted([
            for (final d in found.docs)
              DisciplineCase.fromMap(d.id, studentNumber, d.data()),
          ]));

  /// Every case in the school. The Registrar side and Principal level only;
  /// used for counts, never shown by name.
  Stream<List<DisciplineCase>> watchAllCases() => _cases.snapshots().map(
        (found) => DisciplineCase.sorted([
          for (final d in found.docs)
            DisciplineCase.fromMap(
              d.id,
              d.data()['studentNumber'] as String? ?? '',
              d.data(),
            ),
        ]),
      );

  /// What the student sees.
  Stream<List<DisciplineCase>> watchVisible(String studentNumber) =>
      _visible(studentNumber).snapshots().map((snapshot) {
        final cases = snapshot.data()?['cases'] as Map? ?? const {};
        return DisciplineCase.sorted([
          for (final e in cases.entries)
            DisciplineCase.fromMap(e.key as String, studentNumber, e.value as Map),
        ]);
      });

  /// Saves and shows or hides it; cases are never deleted.
  Future<void> save(DisciplineCase item) async {
    await ConnectivityGuard.requireOnline();
    final uid = FirebaseAuth.instance.currentUser?.uid;
    if (uid == null) {
      throw const UnauthorizedActionFailure('Please sign in again.');
    }
    await _gate.hold(
      PendingType.disciplineSave,
      target: 'discipline_cases/${item.id}',
      summary: 'Disciplinary case for ${item.studentNumber}',
      payload: () => {
        'id': item.id,
        'studentNumber': item.studentNumber,
        ...item.toStudentMap(),
        'visible': item.visible,
      },
    );
    final stamp = {
      'updatedBy': uid,
      'updatedAt': FieldValue.serverTimestamp(),
    };
    final batch = _firestore.batch()
      ..set(_cases.doc(item.id), {
        'studentNumber': item.studentNumber,
        ...item.toStudentMap(),
        'visible': item.visible,
        ...stamp,
      })
      ..set(
        _visible(item.studentNumber),
        {
          'studentNumber': item.studentNumber,
          'cases': {
            item.id: item.visible ? item.toStudentMap() : FieldValue.delete(),
          },
          ...stamp,
        },
        SetOptions(
          mergeFields: [
            'studentNumber',
            FieldPath(['cases', item.id]),
            'updatedBy',
            'updatedAt',
          ],
        ),
      );
    try {
      await batch.commit();
    } on FirebaseException {
      throw const CourseworkFailure(
        'Could not save. Check your connection and permissions.',
      );
    }
  }
}
