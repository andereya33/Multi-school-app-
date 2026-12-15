import 'package:cloud_firestore/cloud_firestore.dart';
import '../models/student_record.dart';
import '../models/student_status.dart';
import '../../core/constants/academic_structure.dart';
import '../../core/utils/student_number.dart';
import '../../core/errors/app_failure.dart';
import '../models/pending_action.dart';
import '../services/connectivity_guard.dart';
import '../services/student_status_hold.dart';
import '../services/verification_gate.dart';
import '../../core/school/school_db.dart';

/// Admission and lookup. Check number format before [findByStudentNumber].
class StudentRepository {
  static const _gate = VerificationGate();

  final FirebaseFirestore _firestore;

  StudentRepository({FirebaseFirestore? firestore})
      : _firestore = firestore ?? SchoolDb.firestore;

  CollectionReference<Map<String, dynamic>> get _students =>
      _firestore.collection('students');

  /// One document per student number: the public way in, and the reservation
  /// that keeps numbers unique (see the `student_numbers` rules).
  CollectionReference<Map<String, dynamic>> get _numbers =>
      _firestore.collection('student_numbers');

  /// The number's document in `student_numbers`, for a normalized number.
  DocumentReference<Map<String, dynamic>> numberRef(String normalized) =>
      _numbers.doc(StudentNumber.bioKey(normalized));

  /// The Registrar's, or an assistant's (it waits for approval while the
  /// Registrar's Auto-verify is off). [studentNumber] stored as typed.
  Future<StudentRecord> createStudentRecord({
    required String studentNumber,
    required String name,
    required ProgramType programType,
    required int year,
    required int semester,
    required String intake,
    num? setNumber,
  }) async {
    await ConnectivityGuard.requireOnline();
    final normalized = StudentNumber.normalize(studentNumber);

    // No duplicate numbers.
    final existing = await findByStudentNumber(normalized);
    if (existing != null) {
      throw UnknownFailure(
        'A student record already exists for number $normalized.',
      );
    }

    await _gate.hold(
      PendingType.studentAdmit,
      target: 'students',
      summary: 'Register $name as $normalized (intake $intake)',
      payload: () => {
        'studentNumber': normalized,
        'name': name,
        'programType': programType.name,
        'year': year,
        'semester': semester,
        'intake': intake,
        'setNumber': setNumber,
      },
    );

    final record = StudentRecord(
      id: '',
      studentNumber: normalized,
      name: name,
      programType: programType,
      year: year,
      semester: semester,
      status: StudentStatus.active,
      admittedAt: DateTime.now(),
      intake: intake,
      setNumber: setNumber,
    );

    try {
      // A new person's ID is the ID of their first record. The record and the
      // reservation of its number are written together: if the number was
      // taken a moment ago, the whole batch is refused and nothing is saved.
      final docRef = _students.doc();
      final batch = _firestore.batch();
      batch.set(docRef, {...record.toFirestore(), 'personId': docRef.id});
      batch.set(numberRef(normalized), {
        'studentNumber': normalized,
        'studentId': docRef.id,
      });
      await batch.commit();
      final snapshot = await docRef.get();
      return StudentRecord.fromFirestore(snapshot);
    } on FirebaseException {
      throw const UnknownFailure(
        'Could not admit the student. The number may be taken or the '
        'intake closed. Check it and your connection.',
      );
    }
  }

  /// One record by its ID; null if there is none.
  Future<StudentRecord?> getById(String id) async {
    try {
      final snapshot = await _students.doc(id).get();
      return snapshot.exists ? StudentRecord.fromFirestore(snapshot) : null;
    } on FirebaseException {
      throw const UnknownFailure(
        'Could not load the student. Check your connection and permissions.',
      );
    }
  }

  /// Exact lookup; null if not found. Reads the number's document, then the
  /// student it points at, so it needs no permission to list students.
  Future<StudentRecord?> findByStudentNumber(String studentNumber) async {
    final normalized = StudentNumber.normalize(studentNumber);
    final entry = await numberRef(normalized).get();
    final studentId = entry.data()?['studentId'];
    if (studentId is! String || studentId.isEmpty) return null;

    final snapshot = await _students.doc(studentId).get();
    if (!snapshot.exists) return null;
    return StudentRecord.fromFirestore(snapshot);
  }

  /// Student numbers that start with [prefix], for suggesting the next one.
  /// Staff only: listing students is not open to the public.
  Future<List<String>> numbersWithPrefix(String prefix) async {
    final head = StudentNumber.normalize(prefix);
    try {
      final query = await _students
          .where('studentNumber', isGreaterThanOrEqualTo: head)
          .where('studentNumber', isLessThan: '$head\uf8ff')
          .get();
      return [
        for (final doc in query.docs) doc.data()['studentNumber'] as String,
      ];
    } on FirebaseException {
      throw const UnknownFailure(
        'Could not look up the existing numbers. Check your connection.',
      );
    }
  }

  /// Every student whose set is [set]. Staff only (listing is not public).
  Future<List<StudentRecord>> inSet(num set) async {
    try {
      final query = await _students.where('setNumber', isEqualTo: set).get();
      return [for (final doc in query.docs) StudentRecord.fromFirestore(doc)];
    } on FirebaseException {
      throw const UnknownFailure(
        'Could not look up the set. Check your connection.',
      );
    }
  }

  /// The Registrar and assistants (the secretary) type these; blank clears.
  /// [setNumber] may be x.5 after a pushback.
  Future<void> updateSetAndNsin({
    required String studentId,
    num? setNumber,
    String? uhpabNsin,
  }) async {
    await ConnectivityGuard.requireOnline();
    try {
      await _students.doc(studentId).update({
        'setNumber': setNumber ?? FieldValue.delete(),
        'uhpabNsin': uhpabNsin == null || uhpabNsin.isEmpty
            ? FieldValue.delete()
            : uhpabNsin,
      });
    } on FirebaseException {
      throw const UnknownFailure(
        'Could not save. Check your connection and permissions.',
      );
    }
  }

  /// The Registrar, or an assistant (it waits for approval while the
  /// Registrar's Auto-verify is off), sets status; never deleted. A transfer out needs
  /// [transferLetter]; a leave needs [leaveReason] and [leaveSemesters] (the
  /// rules refuse it otherwise). The details belong to their status alone, so
  /// any other status clears them.
  Future<void> updateStudentStatus({
    required String studentId,
    required StudentStatus status,
    String? transferLetter,
    String? leaveReason,
    int? leaveSemesters,
  }) async {
    await ConnectivityGuard.requireOnline();
    await holdStatusChange(
      studentId: studentId,
      status: status,
      transferLetter: transferLetter,
      leaveReason: leaveReason,
      leaveSemesters: leaveSemesters,
    );
    final transferred = status == StudentStatus.transferredOut;
    final onLeave = status == StudentStatus.onLeave;
    await _students.doc(studentId).update({
      'status': status.name,
      'transferLetter': transferred && transferLetter != null
          ? transferLetter
          : FieldValue.delete(),
      'leaveReason':
          onLeave && leaveReason != null ? leaveReason : FieldValue.delete(),
      'leaveSemesters': onLeave && leaveSemesters != null
          ? leaveSemesters
          : FieldValue.delete(),
    });
  }

  Stream<List<StudentRecord>> watchAllStudents() {
    return _students.snapshots().map(
          (snap) => snap.docs.map(StudentRecord.fromFirestore).toList(),
        );
  }
}
