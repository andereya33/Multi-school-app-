import '../models/pending_action.dart';
import '../services/verification_gate.dart';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';
import '../../core/errors/app_failure.dart';
import '../../core/utils/student_number.dart';
import '../models/publish_rules.dart';
import '../models/student_record.dart';
import '../models/uhpab.dart';
import '../models/uhpab_attempt.dart';
import '../models/uhpab_registration.dart';
import '../services/connectivity_guard.dart';
import '../../core/school/school_db.dart';

/// Publishing a semester's UHPAB results. The Registrar's, or an assistant's with his verification. It
/// reads every student's registration for the semester, works out what the
/// rules do ([evaluatePublish]) and writes it a few students at a time, each
/// student in a batch of their own, so a student is either fully done or
/// untouched and a stopped publish can be run again: finished students then
/// have nothing left to do.
class UhpabPublishRepository {
  final FirebaseFirestore _firestore;
  final FirebaseAuth _auth;

  UhpabPublishRepository({FirebaseFirestore? firestore, FirebaseAuth? auth})
      : _firestore = firestore ?? SchoolDb.firestore,
        _auth = auth ?? FirebaseAuth.instance;

  /// Students read at once while the plan is built.
  static const int _readChunk = 25;

  /// Students written at once while publishing. Each student is still their
  /// own batch, so a stopped publish leaves every student whole or untouched.
  static const int _writeChunk = 10;

  DocumentReference<Map<String, dynamic>> _record(String semesterKey) =>
      _firestore.collection('uhpab_publishes').doc(semesterKey);

  CollectionReference<Map<String, dynamic>> _sittings(String personId) =>
      _firestore
          .collection('uhpab_attempts')
          .doc(personId)
          .collection('sittings');

  DocumentReference<Map<String, dynamic>> _results(String studentNumber) =>
      _firestore
          .collection('uhpab_results')
          .doc(StudentNumber.bioKey(studentNumber));

  /// Whether the publish record for the semester exists.
  Future<bool> isRecorded(String semesterKey) async {
    try {
      return (await _record(semesterKey).get()).exists;
    } on FirebaseException {
      throw const CourseworkFailure(
        'Could not check earlier publishes. Check your connection and '
        'permissions.',
      );
    }
  }

  /// What publishing the semester named by [semesterKey] would do, from what
  /// is stored now. Nothing is written.
  Future<PublishPlan> buildPlan(String semesterKey) async {
    try {
      final snap = await _firestore.collection('students').get();
      final students = [for (final d in snap.docs) StudentRecord.fromFirestore(d)];
      final outcomes = <PublishOutcome>[];
      for (var i = 0; i < students.length; i += _readChunk) {
        final chunk = students.skip(i).take(_readChunk);
        final done = await Future.wait([
          for (final s in chunk) _evaluate(s, semesterKey),
        ]);
        outcomes.addAll(done.whereType<PublishOutcome>());
      }
      outcomes.sort((a, b) =>
          a.student.studentNumber.compareTo(b.student.studentNumber));
      return PublishPlan(outcomes);
    } on FirebaseException {
      throw const CourseworkFailure(
        'Could not read the registrations. Check your connection and '
        'permissions.',
      );
    }
  }

  /// Null when the student has no registration for the semester.
  Future<PublishOutcome?> _evaluate(
    StudentRecord student,
    String semesterKey,
  ) async {
    final registrationDoc = await _firestore
        .collection('uhpab_registration')
        .doc(StudentNumber.bioKey(student.studentNumber))
        .collection('semesters')
        .doc(semesterKey)
        .get();
    final registration = UhpabRegistration.fromRecord(registrationDoc.data());
    if (registration == null) return null;
    final sittings = await _sittings(student.personKey).get();
    final results = await _results(student.studentNumber).get();
    final ledger = AttemptsLedger.merge(
      stored: [for (final d in sittings.docs) UhpabAttempt.fromMap(d.data())],
      units: UhpabResults.fromRecord(results.data()).units,
    );
    return evaluatePublish(PublishStudent(
      id: student.id,
      personId: student.personKey,
      studentNumber: student.studentNumber,
      name: student.name,
      programType: student.programType,
      status: student.status,
      registration: registration,
      ledger: ledger,
    ));
  }

  /// Publishes [plan], then writes the record that the Registrar confirmed the
  /// marks were verified. [onProgress] gets the students done so far.
  Future<void> publish({
    required String semesterKey,
    required PublishPlan plan,
    void Function(int done, int total)? onProgress,
  }) async {
    await ConnectivityGuard.requireOnline();
    final uid = _auth.currentUser?.uid;
    if (uid == null) {
      throw const UnauthorizedActionFailure('Please sign in again.');
    }
    // The record of a semester can be written once only (rules), so a second
    // publish is stopped before it touches any student.
    if (await isRecorded(semesterKey)) {
      throw const CourseworkFailure(
        'This semester has already been published.',
      );
    }
    await const VerificationGate().hold(
      PendingType.resultsPublish,
      target: semesterKey,
      summary: 'Publish results of $semesterKey: ${plan.headline}',
      payload: () => {'semesterKey': semesterKey, 'headline': plan.headline},
    );
    final work = plan.work;
    try {
      var done = 0;
      for (var i = 0; i < work.length; i += _writeChunk) {
        await Future.wait([
          for (final outcome in work.skip(i).take(_writeChunk))
            _publishStudent(outcome, semesterKey, uid).then((_) {
              done++;
              onProgress?.call(done, work.length);
            }),
        ]);
      }
    } on FirebaseException {
      throw const CourseworkFailure(
        'Publishing stopped. Nothing is lost. Run Publish again to '
        'finish the remaining students.',
      );
    }
    try {
      await _record(semesterKey).set({
        'semesterKey': semesterKey,
        'verified': true,
        'headline': plan.headline,
        'students': work.length,
        'pushbacks': plan.withChange(PublishChange.pushback).length,
        'terminations': plan.withChange(PublishChange.termination).length,
        'completed': plan.withChange(PublishChange.completed).length,
        'retakeStudents': plan.withChange(PublishChange.retake).length,
        'retakePapers': plan.retakePapers,
        'missedPapers': plan.missedPapers,
        'publishedBy': uid,
        'publishedAt': FieldValue.serverTimestamp(),
      });
    } on FirebaseException {
      throw const CourseworkFailure(
        'All students were published, but the record could not be '
        'saved. Open Publish again; if the semester shows as published, '
        'nothing more is needed.',
      );
    }
  }

  /// One student in one batch: missed papers added, sittings published, marks
  /// made visible, the status changed and every change logged.
  Future<void> _publishStudent(
    PublishOutcome o,
    String semesterKey,
    String uid,
  ) {
    final s = o.student;
    final batch = _firestore.batch();
    final stamp = {'updatedBy': uid, 'updatedAt': FieldValue.serverTimestamp()};
    for (final m in o.missed) {
      batch.set(_sittings(s.personId).doc(m.id), {
        'personId': s.personId,
        'studentNumber': s.studentNumber,
        ...m.toMap(),
        ...stamp,
      });
    }
    for (final a in o.toPublish) {
      batch.update(_sittings(s.personId).doc(a.id), {
        'published': true,
        ...stamp,
      });
      if (a.mark != null) _publishMark(batch, s.studentNumber, a, uid);
    }
    if (o.change.status != null) {
      batch.update(_firestore.collection('students').doc(s.id), {
        'status': o.change.status!.name,
      });
    }
    for (final entry in o.logEntries(semesterKey)) {
      batch.set(_firestore.collection('lifecycle_log').doc(), {
        ...entry.toMap(),
        'createdBy': uid,
        'createdAt': FieldValue.serverTimestamp(),
      });
    }
    return batch.commit();
  }

  /// Makes the paper's mark visible to the student, leaving other marks alone.
  void _publishMark(
    WriteBatch batch,
    String studentNumber,
    UhpabAttempt a,
    String uid,
  ) {
    final unit = UhpabUnit(
      subjectId: a.subjectId,
      subjectName: a.subjectName,
      year: a.year,
      semester: a.semester,
      mark: a.mark!,
      published: true,
    );
    batch.set(
      _results(studentNumber),
      {
        'studentNumber': studentNumber,
        'units': {a.subjectId: unit.toMap()},
        // What the student sees: only the Registrar can add to this list.
        'publishedUnits': FieldValue.arrayUnion([a.subjectId]),
        'updatedBy': uid,
        'updatedAt': FieldValue.serverTimestamp(),
      },
      SetOptions(
        mergeFields: [
          'studentNumber',
          FieldPath(['units', a.subjectId]),
          'publishedUnits',
          'updatedBy',
          'updatedAt',
        ],
      ),
    );
  }
}
