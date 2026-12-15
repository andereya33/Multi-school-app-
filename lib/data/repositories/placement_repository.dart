import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';
import '../../core/errors/app_failure.dart';
import '../models/pending_action.dart';
import '../services/verification_gate.dart';
import '../../core/utils/student_number.dart';
import '../models/placement.dart';
import '../services/connectivity_guard.dart';
import '../../core/school/school_db.dart';

/// One doc per student; opened by number, not listed.
class PlacementRepository {
  static const _gate = VerificationGate();

  FirebaseFirestore get _firestore => SchoolDb.firestore;

  DocumentReference<Map<String, dynamic>> _doc(String studentNumber) => _firestore
      .collection('student_placements')
      .doc(StudentNumber.bioKey(studentNumber));

  /// For a placement not yet saved.
  String newId() => _firestore.collection('student_placements').doc().id;

  Stream<List<Placement>> watch(String studentNumber) =>
      _doc(studentNumber).snapshots().map((snapshot) {
        final map = snapshot.data()?['placements'] as Map? ?? const {};
        return Placement.sorted([
          for (final e in map.entries)
            Placement.fromMap(e.key as String, e.value as Map),
        ]);
      });

  Future<void> save(String studentNumber, Placement placement) async {
    await _gate.hold(
      PendingType.placementSave,
      target: 'student_placements',
      summary: 'Placement at ${placement.hospital} for $studentNumber',
      payload: () => {
        'studentNumber': studentNumber,
        'id': placement.id,
        'placement': placement.toMap(),
      },
    );
    await _set(studentNumber, placement.id, placement.toMap());
  }

  Future<void> delete(String studentNumber, String id) async {
    await _gate.hold(
      PendingType.placementDelete,
      target: 'student_placements',
      summary: 'Remove a placement of $studentNumber',
      payload: () => {'studentNumber': studentNumber, 'id': id},
    );
    await _set(studentNumber, id, FieldValue.delete());
  }

  /// Writes one placement and leaves the others alone.
  Future<void> _set(String studentNumber, String id, Object value) async {
    await ConnectivityGuard.requireOnline();
    final uid = FirebaseAuth.instance.currentUser?.uid;
    if (uid == null) {
      throw const UnauthorizedActionFailure('Please sign in again.');
    }
    try {
      await _doc(studentNumber).set(
        {
          'studentNumber': studentNumber,
          'placements': {id: value},
          'updatedBy': uid,
          'updatedAt': FieldValue.serverTimestamp(),
        },
        SetOptions(
          mergeFields: [
            'studentNumber',
            FieldPath(['placements', id]),
            'updatedBy',
            'updatedAt',
          ],
        ),
      );
    } on FirebaseException {
      throw const CourseworkFailure(
        'Could not save. Check your connection and permissions.',
      );
    }
  }
}
