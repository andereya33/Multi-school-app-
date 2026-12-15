import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';

import '../../core/errors/app_failure.dart';
import '../models/intake.dart';
import '../models/pending_action.dart';
import '../services/connectivity_guard.dart';
import '../services/verification_gate.dart';
import '../../core/school/school_db.dart';

/// `intakes/{label}`: admission intakes. The Registrar creates them, closes
/// and reopens admission, marks them UHPAB-verified (which closes them for
/// good) and types each series' set. The Registrar and assistants read. An
/// assistant's change waits for the Registrar while Auto-verify is off
/// ([VerificationGate]).
class IntakeRepository {
  static const _gate = VerificationGate();

  final FirebaseFirestore _firestore;
  final FirebaseAuth _auth;

  IntakeRepository({FirebaseFirestore? firestore, FirebaseAuth? auth})
      : _firestore = firestore ?? SchoolDb.firestore,
        _auth = auth ?? FirebaseAuth.instance;

  CollectionReference<Map<String, dynamic>> get _intakes =>
      _firestore.collection('intakes');

  /// Newest first.
  Stream<List<Intake>> watchAll() => _intakes
      .orderBy('createdAt', descending: true)
      .snapshots()
      .map((snap) => [
            for (final doc in snap.docs) Intake.fromMap(doc.id, doc.data()),
          ]);

  /// One intake by label; null if there is none.
  Future<Intake?> get(String id) async {
    await ConnectivityGuard.requireOnline();
    try {
      final doc = await _intakes.doc(id).get();
      final data = doc.data();
      return data == null ? null : Intake.fromMap(doc.id, data);
    } on FirebaseException {
      throw const UnknownFailure(
        'Could not load the intake. Check your connection and permissions.',
      );
    }
  }

  /// Opens a new intake, with admission open. [label] must be as returned by
  /// [Intake.normalizeLabel]; a label already in use is refused.
  Future<void> create(String label) async {
    final uid = _uid();
    final doc = _intakes.doc(label);
    await _write(() async {
      if ((await doc.get()).exists) {
        throw UnknownFailure('The intake $label already exists.');
      }
      await _gate.hold(
        PendingType.intakeCreate,
        target: 'intakes',
        summary: 'Open the intake $label',
        payload: () => {'label': label},
      );
      await doc.set({
        'label': label,
        'admissionOpen': true,
        'uhpabVerified': false,
        'sets': <String, dynamic>{},
        'createdBy': uid,
        'createdAt': FieldValue.serverTimestamp(),
      });
    });
  }

  /// Closes or reopens admission. A verified intake cannot be reopened.
  Future<void> setAdmissionOpen(Intake intake, bool open) async {
    if (open && !intake.canReopen) {
      throw const UnknownFailure(
        'UHPAB has verified this intake, so it stays closed.',
      );
    }
    await _gate.hold(
      PendingType.intakeAdmission,
      target: 'intakes',
      summary: '${open ? 'Reopen' : 'Close'} admission to ${intake.label}',
      payload: () => {'intakeId': intake.id, 'open': open},
    );
    await _edit(intake.id, {'admissionOpen': open});
  }

  /// UHPAB has finished verifying the intake: closes it for good.
  Future<void> markVerified(Intake intake) async {
    await _gate.hold(
      PendingType.intakeVerify,
      target: 'intakes',
      summary: 'Mark ${intake.label} as UHPAB verified (closes it for good)',
      payload: () => {'intakeId': intake.id},
    );
    await _edit(intake.id, {'uhpabVerified': true, 'admissionOpen': false});
  }

  /// Types the set for each series; a series left out keeps no set.
  Future<void> setSets(Intake intake, Map<SetSeries, num> sets) async {
    final typed = {for (final e in sets.entries) e.key.name: e.value};
    await _gate.hold(
      PendingType.intakeSets,
      target: 'intakes',
      summary: 'Sets for ${intake.label}: '
          '${typed.isEmpty ? 'none' : typed.entries.map((e) => '${e.key} ${e.value}').join(', ')}',
      payload: () => {'intakeId': intake.id, 'sets': typed},
    );
    await _edit(intake.id, {'sets': typed});
  }

  Future<void> _edit(String id, Map<String, dynamic> fields) {
    final uid = _uid();
    return _write(
      () => _intakes.doc(id).update({
        ...fields,
        'updatedBy': uid,
        'updatedAt': FieldValue.serverTimestamp(),
      }),
    );
  }

  String _uid() {
    final uid = _auth.currentUser?.uid;
    if (uid == null) {
      throw const UnauthorizedActionFailure('Please sign in again.');
    }
    return uid;
  }

  Future<void> _write(Future<void> Function() action) async {
    await ConnectivityGuard.requireOnline();
    try {
      await action();
    } on FirebaseException {
      throw const UnknownFailure(
        'Could not save. Check your connection and permissions.',
      );
    }
  }
}
