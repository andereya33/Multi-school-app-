import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';

import '../../core/errors/app_failure.dart';
import '../../core/utils/student_number.dart';
import '../models/pending_action.dart';
import '../models/reentry.dart';
import '../models/student_record.dart';
import '../models/student_status.dart';
import '../services/connectivity_guard.dart';
import '../services/student_status_hold.dart';
import '../services/verification_gate.dart';
import 'student_bio_repository.dart';
import '../../core/school/school_db.dart';

/// Re-entering a held student (pushed back, or back from leave) under a new
/// record and student number, and the movement history. Fees, coursework,
/// attendance, discipline and placements belong to the old number and so
/// start fresh; exam attempts follow the person
/// (`personId`) and carry over, and the bio data is copied to the new number
/// because the parents' fee check reads it by student number. The Registrar's,
/// or an assistant's (it waits for approval while Auto-verify is off).
class StudentReentryRepository {
  static const _gate = VerificationGate();

  final FirebaseFirestore _firestore;
  final FirebaseAuth _auth;

  StudentReentryRepository({FirebaseFirestore? firestore, FirebaseAuth? auth})
      : _firestore = firestore ?? SchoolDb.firestore,
        _auth = auth ?? FirebaseAuth.instance;

  CollectionReference<Map<String, dynamic>> get _students =>
      _firestore.collection('students');

  DocumentReference<Map<String, dynamic>> _numberRef(String number) =>
      _firestore
          .collection('student_numbers')
          .doc(StudentNumber.bioKey(number));

  CollectionReference<Map<String, dynamic>> _events(String personId) =>
      _firestore
          .collection('student_movements')
          .doc(personId)
          .collection('events');

  DocumentReference<Map<String, dynamic>> _bio(String studentNumber) =>
      _firestore
          .collection('student_bio')
          .doc(StudentNumber.bioKey(studentNumber));

  /// Students who wait to be re-entered: pushed back or on leave, and not
  /// already replaced. Only these are read, not every student.
  Future<List<StudentRecord>> held() async {
    try {
      final snap = await _students.where('status', whereIn: [
        for (final kind in ReentryKind.values) kind.fromStatus.name,
      ]).get();
      return [
        for (final d in snap.docs)
          if (d.data()['movedTo'] == null) StudentRecord.fromFirestore(d),
      ];
    } on FirebaseException {
      throw const UnknownFailure(
        'Could not load the students waiting for re-entry. Check your '
        'connection and permissions.',
      );
    }
  }

  /// Creates the new record, copies the bio data to the new number, closes the
  /// old record (archived, pointing at the new number), writes the movement
  /// history, all together. Returns the new record's ID.
  Future<String> reenter({
    required StudentRecord from,
    required String newNumber,
    required String intake,
    required num setNumber,
    required int year,
    required int semester,
    required String reason,
  }) async {
    await ConnectivityGuard.requireOnline();
    final uid = _auth.currentUser?.uid;
    if (uid == null) {
      throw const UnauthorizedActionFailure('Please sign in again.');
    }
    final kind = ReentryKind.forStatus(from.status);
    if (kind == null) {
      throw const UnknownFailure(
        'Only a pushed-back student or one on leave can be re-entered.',
      );
    }
    final number = StudentNumber.normalize(newNumber);
    if (number.length < 3) {
      throw const UnknownFailure('Type the new student number.');
    }
    try {
      final taken = await _numberRef(number).get();
      if (taken.exists) {
        throw UnknownFailure('A student record already exists for $number.');
      }
      await _gate.hold(
        PendingType.studentReenter,
        target: 'students',
        summary: 'Re-enter ${from.name} (${from.studentNumber}) as $number',
        payload: () => {
          'fromId': from.id,
          'newNumber': number,
          'intake': intake,
          'setNumber': setNumber,
          'year': year,
          'semester': semester,
          'reason': reason,
        },
      );
      final oldBio = (await _bio(from.studentNumber).get()).data();
      final bio = StudentBioRepository.copyable(oldBio);
      final officialPhoto = oldBio?['officialPhoto'];
      final person = from.personKey;
      final record = StudentRecord(
        id: '',
        studentNumber: number,
        name: from.name,
        programType: from.programType,
        year: year,
        semester: semester,
        status: StudentStatus.active,
        // The person's admission, not the day they were placed again.
        admittedAt: from.admittedAt,
        intake: intake,
        setNumber: setNumber,
        personId: person,
        reentryOf: from.id,
      );
      final created = _students.doc();
      final batch = _firestore.batch();
      batch.set(created, record.toFirestore());
      // The new number is reserved in the same batch (see student_numbers).
      batch.set(_numberRef(number), {
        'studentNumber': number,
        'studentId': created.id,
      });
      if (bio != null) {
        batch.set(_bio(number), {
          ...bio,
          if (officialPhoto != null) 'officialPhoto': officialPhoto,
          'updatedBy': uid,
          'updatedAt': FieldValue.serverTimestamp(),
        });
      }
      batch.update(_students.doc(from.id), {
        'status': StudentStatus.archived.name,
        'movedTo': number,
        'movedToId': created.id,
      });
      batch.set(_events(person).doc(), {
        ...MovementEntry(
          kind: kind == ReentryKind.pushback
              ? MovementKind.pushback
              : MovementKind.returnFromLeave,
          personId: person,
          studentName: from.name,
          fromNumber: from.studentNumber,
          toNumber: number,
          fromSet: from.setNumber,
          toSet: setNumber,
          toYear: year,
          toSemester: semester,
          reason: reason,
        ).toMap(),
        'createdBy': uid,
        'createdAt': FieldValue.serverTimestamp(),
      });
      await batch.commit();
      return created.id;
    } on FirebaseException {
      throw const UnknownFailure(
        'Could not re-enter the student. Check your connection and that '
        'they are still waiting for re-entry.',
      );
    }
  }

  /// A transfer out or a termination by the Registrar (or an assistant, whose
  /// change waits for approval while his Auto-verify is off): the status change and
  /// its line in the movement history, in one batch, so neither is ever
  /// written without the other. A transfer out needs [transferLetter], the
  /// UHPAB letter reference (the rules refuse it without).
  Future<void> leave({
    required StudentRecord student,
    required StudentStatus status,
    String? transferLetter,
  }) async {
    await ConnectivityGuard.requireOnline();
    final uid = _auth.currentUser?.uid;
    if (uid == null) {
      throw const UnauthorizedActionFailure('Please sign in again.');
    }
    final entry = MovementEntry.leaving(
      status: status,
      personId: student.personKey,
      studentName: student.name,
      fromNumber: student.studentNumber,
      fromSet: student.setNumber,
      transferLetter: transferLetter,
    );
    if (entry == null) {
      throw const UnknownFailure(
        'Only a transfer out or a termination goes into the movement history.',
      );
    }
    await holdStatusChange(
      studentId: student.id,
      status: status,
      transferLetter: transferLetter,
    );
    try {
      final batch = _firestore.batch();
      batch.update(_students.doc(student.id), {
        'status': status.name,
        'transferLetter': status == StudentStatus.transferredOut &&
                transferLetter != null
            ? transferLetter
            : FieldValue.delete(),
        // Leave details belong to the on-leave status alone.
        'leaveReason': FieldValue.delete(),
        'leaveSemesters': FieldValue.delete(),
      });
      batch.set(_events(student.personKey).doc(), {
        ...entry.toMap(),
        'createdBy': uid,
        'createdAt': FieldValue.serverTimestamp(),
      });
      await batch.commit();
    } on FirebaseException {
      throw const UnknownFailure(
        'Could not change the status. Check your connection and permissions.',
      );
    }
  }

  /// Every movement of one person, oldest first.
  Future<List<MovementEntry>> movementsOf(String personId) async {
    try {
      final snap = await _events(personId).get();
      final rows = [
        for (final d in snap.docs)
          (
            at: (d.data()['createdAt'] as Timestamp?)?.toDate() ??
                DateTime.fromMillisecondsSinceEpoch(0),
            entry: MovementEntry.fromMap(d.data()),
          ),
      ]..sort((a, b) => a.at.compareTo(b.at));
      return [
        for (final r in rows)
          if (r.entry != null) r.entry!,
      ];
    } on FirebaseException {
      throw const UnknownFailure('Could not load the movement history.');
    }
  }

  /// Every record of one person (one per student number), oldest first.
  Future<List<StudentRecord>> recordsOf(String personId) async {
    try {
      final byPerson =
          await _students.where('personId', isEqualTo: personId).get();
      final records = [
        for (final d in byPerson.docs) StudentRecord.fromFirestore(d),
      ];
      // A record made before person links existed has no `personId`; its own
      // ID is the person's.
      if (!records.any((r) => r.id == personId)) {
        final first = await _students.doc(personId).get();
        if (first.exists) records.add(StudentRecord.fromFirestore(first));
      }
      return records..sort((a, b) => a.admittedAt.compareTo(b.admittedAt));
    } on FirebaseException {
      throw const UnknownFailure('Could not load the student records.');
    }
  }

  /// The latest automatic change logged for the person when results were
  /// published (a pushback, for example), with its reason; null if none.
  Future<String?> latestLoggedReason(String personId, String kind) async {
    try {
      final snap = await _firestore
          .collection('lifecycle_log')
          .where('personId', isEqualTo: personId)
          .get();
      String? reason;
      DateTime? latest;
      for (final d in snap.docs) {
        final data = d.data();
        if (data['kind'] != kind) continue;
        final at = (data['createdAt'] as Timestamp?)?.toDate();
        if (at == null) continue;
        if (latest == null || at.isAfter(latest)) {
          latest = at;
          reason = data['reason'] as String?;
        }
      }
      return reason;
    } on FirebaseException {
      return null;
    }
  }
}
