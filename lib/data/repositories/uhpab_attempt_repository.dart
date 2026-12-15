import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';
import '../../core/errors/app_failure.dart';
import '../../core/utils/student_number.dart';
import '../models/pending_action.dart';
import '../models/uhpab.dart';
import '../models/uhpab_attempt.dart';
import '../models/uhpab_registration.dart';
import '../services/verification_gate.dart';
import '../services/connectivity_guard.dart';
import '../../core/school/school_db.dart';

/// The attempts ledger and the per-paper registration. The Registrar writes. A
/// Registrar assistant writes while Auto-verify is on; with it off the change
/// is sent to the Registrar for approval ([VerificationGate]) and carried out
/// by this same method when approved. Publishing is not here: it is the
/// Registrar's alone. Read by staff only.
///
/// The ledger is kept under the person's ID, so a pushback or a return from
/// leave (a new student number) keeps the attempts already used. A
/// registration belongs to one student number and one semester.
class UhpabAttemptRepository {
  final FirebaseFirestore _firestore = SchoolDb.firestore;

  CollectionReference<Map<String, dynamic>> _sittings(String personId) =>
      _firestore
          .collection('uhpab_attempts')
          .doc(personId)
          .collection('sittings');

  CollectionReference<Map<String, dynamic>> _registrations(
    String studentNumber,
  ) =>
      _firestore
          .collection('uhpab_registration')
          .doc(StudentNumber.bioKey(studentNumber))
          .collection('semesters');

  DocumentReference<Map<String, dynamic>> _results(String studentNumber) =>
      _firestore
          .collection('uhpab_results')
          .doc(StudentNumber.bioKey(studentNumber));

  /// The stored entries only; [AttemptsLedger.merge] adds the old marks.
  Stream<List<UhpabAttempt>> watchStored(String personId) =>
      _sittings(personId).snapshots().map(
            (s) => [for (final d in s.docs) UhpabAttempt.fromMap(d.data())],
          );

  /// Every semester's registration, so a later semester never hides an
  /// earlier one.
  Stream<List<UhpabRegistration>> watchRegistrations(String studentNumber) =>
      _registrations(studentNumber).snapshots().map(
            (s) => [
              for (final d in s.docs)
                if (UhpabRegistration.fromRecord(d.data()) case final r?) r,
            ],
          );

  static const _gate = VerificationGate();

  /// Replaces the registration of the semester named in [registration].
  Future<void> saveRegistration(
    String studentNumber,
    UhpabRegistration registration,
  ) async {
    await _gate.hold(
      PendingType.uhpabRegistrationSave,
      target: 'uhpab_registration',
      summary: '${PendingType.uhpabRegistrationSave.label}: '
          '${registration.papers.length} paper(s) for $studentNumber, '
          'semester ${registration.semesterKey}',
      payload: () => {
        'studentNumber': studentNumber,
        'registration': registration.toMap(),
      },
    );
    await _write((uid) => _registrations(studentNumber)
            .doc(registration.semesterKey)
            .set({
          'studentNumber': studentNumber,
          ...registration.toMap(),
          'updatedBy': uid,
          'updatedAt': FieldValue.serverTimestamp(),
        }));
  }

  /// Adds [attempt] to the person's ledger. A paper that was sat also becomes
  /// the student's draft mark in `uhpab_results` (under the current student
  /// number), so what the student is shown, once published, is the latest
  /// sitting; it stays unpublished until the Registrar publishes it.
  ///
  /// An entry that already exists is never overwritten: an assistant's
  /// proposal can be approved after the same sitting was recorded.
  Future<void> recordSitting({
    required String personId,
    required String studentNumber,
    required UhpabAttempt attempt,
  }) async {
    await _gate.hold(
      PendingType.uhpabSittingSave,
      target: 'uhpab_attempts',
      summary: '${PendingType.uhpabSittingSave.label}: '
          '${attempt.subjectName} for $studentNumber (${attempt.summary})',
      payload: () => {
        'personId': personId,
        'studentNumber': studentNumber,
        'attempt': attempt.toMap(),
      },
    );
    await _write((uid) {
      final ref = _sittings(personId).doc(attempt.id);
      final draft = _draftMark(studentNumber, attempt, uid);
      return _firestore.runTransaction((transaction) async {
        if ((await transaction.get(ref)).exists) {
          throw const CourseworkFailure(
            'This sitting is already recorded. Correct the mark in the '
            'history if it is wrong.',
          );
        }
        transaction.set(ref, {
          'personId': personId,
          'studentNumber': studentNumber,
          ...attempt.toMap(),
          'updatedBy': uid,
          'updatedAt': FieldValue.serverTimestamp(),
        });
        if (draft != null) {
          transaction.set(draft.ref, draft.data, draft.options);
        }
      });
    });
  }

  /// Corrects the mark of a sat entry. With [latest] (the paper's most recent
  /// sitting) the mark in `uhpab_results` is corrected too. A [published]
  /// entry (or one already [flagged]) is flagged `corrected`, which the rules
  /// require, and its mark stays visible to the student.
  Future<void> correctSitting({
    required String personId,
    required String studentNumber,
    required UhpabAttempt corrected,
    required bool latest,
    bool published = false,
    bool flagged = false,
  }) async {
    await _gate.hold(
      PendingType.uhpabSittingCorrect,
      target: 'uhpab_attempts',
      summary: '${PendingType.uhpabSittingCorrect.label}: '
          '${corrected.subjectName} for $studentNumber '
          '(attempt ${corrected.attempt}, now ${corrected.summary})'
          '${published ? ', already published' : ''}',
      payload: () => {
        'personId': personId,
        'studentNumber': studentNumber,
        'attempt': corrected.toMap(),
        'latest': latest,
        'published': published,
        'flagged': flagged,
      },
    );
    await _write((uid) {
      final batch = _firestore.batch();
      batch.update(_sittings(personId).doc(corrected.id), {
        'outcome': corrected.outcome.name,
        'mark': corrected.mark,
        if (published || flagged) 'corrected': true,
        'updatedBy': uid,
        'updatedAt': FieldValue.serverTimestamp(),
      });
      final draft = latest
          ? _draftMark(studentNumber, corrected, uid, published: published)
          : null;
      if (draft != null) batch.set(draft.ref, draft.data, draft.options);
      return batch.commit();
    });
  }

  /// The write that sets the paper's mark in `uhpab_results` (as a draft
  /// unless [published]) and leaves the student's other marks alone; null for
  /// a missed paper, which has no mark.
  ({
    DocumentReference<Map<String, dynamic>> ref,
    Map<String, Object> data,
    SetOptions options,
  })? _draftMark(
    String studentNumber,
    UhpabAttempt attempt,
    String uid, {
    bool published = false,
  }) {
    final mark = attempt.mark;
    if (mark == null) return null;
    final unit = UhpabUnit(
      subjectId: attempt.subjectId,
      subjectName: attempt.subjectName,
      year: attempt.year,
      semester: attempt.semester,
      mark: mark,
      published: published,
    );
    return (
      ref: _results(studentNumber),
      data: {
        'studentNumber': studentNumber,
        'units': {attempt.subjectId: unit.toMap()},
        // A new draft takes the subject off the published list, so the
        // student sees nothing for it until Publish results. A correction of
        // a published sitting leaves the list alone and stays visible.
        if (!published)
          'publishedUnits': FieldValue.arrayRemove([attempt.subjectId]),
        'updatedBy': uid,
        'updatedAt': FieldValue.serverTimestamp(),
      },
      options: SetOptions(
        mergeFields: [
          'studentNumber',
          FieldPath(['units', attempt.subjectId]),
          if (!published) 'publishedUnits',
          'updatedBy',
          'updatedAt',
        ],
      ),
    );
  }

  Future<void> _write(Future<void> Function(String uid) write) async {
    await ConnectivityGuard.requireOnline();
    final uid = FirebaseAuth.instance.currentUser?.uid;
    if (uid == null) {
      throw const UnauthorizedActionFailure('Please sign in again.');
    }
    try {
      await write(uid);
    } on FirebaseException catch (e) {
      if (e.code == 'permission-denied') {
        throw const CourseworkFailure(
          'Not allowed. Assistants need Auto-verify on to type results or '
          'register papers, and only the Registrar publishes.',
        );
      }
      throw const CourseworkFailure(
        'Could not save. Check your connection and permissions.',
      );
    }
  }
}
