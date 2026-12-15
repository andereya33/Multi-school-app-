import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';
import '../../core/errors/app_failure.dart';
import '../models/pending_action.dart';
import '../services/verification_gate.dart';
import '../../core/utils/student_number.dart';
import '../models/coursework.dart';
import '../services/connectivity_guard.dart';
import '../../core/school/school_db.dart';

/// `coursework`: private working record. `student_results`: published only,
/// readable by number, not listable.
class CourseworkRepository {
  static const _gate = VerificationGate();

  final FirebaseFirestore? _injectedFirestore;
  final FirebaseAuth? _injectedAuth;

  CourseworkRepository({FirebaseFirestore? firestore, FirebaseAuth? auth})
      : _injectedFirestore = firestore,
        _injectedAuth = auth;

  FirebaseFirestore get _firestore =>
      _injectedFirestore ?? SchoolDb.firestore;

  CollectionReference<Map<String, dynamic>> get _coursework =>
      _firestore.collection('coursework');

  DocumentReference<Map<String, dynamic>> _results(String studentNumber) => _firestore
      .collection('student_results')
      .doc(StudentNumber.bioKey(studentNumber));

  /// Students handled per batch: two writes each, under Firestore's 500.
  static const _batchSize = 200;

  Future<List<CourseworkEntry>> _fetch(
    String field,
    String value,
  ) async {
    try {
      final found = await _coursework.where(field, isEqualTo: value).get();
      return [for (final d in found.docs) CourseworkEntry.fromMap(d.data())];
    } on FirebaseException {
      throw const CourseworkFailure(
        'Could not load the coursework. Check your connection and try again.',
      );
    }
  }

  Future<List<CourseworkEntry>> forSubject(String subjectId) =>
      _fetch('subjectId', subjectId);

  Future<List<CourseworkEntry>> forStudent(String studentNumber) async =>
      _sorted(await _fetch('studentNumber', studentNumber));

  /// What the student sees, newest class first.
  Stream<List<CourseworkEntry>> watchPublished(String studentNumber) =>
      _results(studentNumber).snapshots().map((snapshot) {
        final subjects = snapshot.data()?['subjects'] as Map? ?? const {};
        return _sorted([
          for (final entry in subjects.entries)
            CourseworkEntry.fromMap({
              ...Map<String, dynamic>.from(entry.value as Map),
              'studentNumber': studentNumber,
              'subjectId': entry.key as String,
              'published': true,
            }),
        ]);
      });

  static List<CourseworkEntry> _sorted(List<CourseworkEntry> entries) =>
      entries
        ..sort((a, b) {
          if (a.year != b.year) return b.year - a.year;
          if (a.semester != b.semester) return b.semester - a.semester;
          return a.subjectName.compareTo(b.subjectName);
        });

  /// Saves without changing what students see.
  Future<void> saveDrafts(List<CourseworkEntry> entries) => _write(
        PendingType.courseworkDrafts,
        entries,
        (batch, entry, uid) => _setDraft(batch, entry, uid),
        requireOnline: false,
      );

  /// Saves and shows the marks to each student. Every entry must be complete.
  Future<void> publish(List<CourseworkEntry> entries) {
    assert(entries.every((e) => e.marks.isComplete));
    return _write(PendingType.courseworkPublish, entries,
        (batch, entry, uid) {
      _setDraft(
        batch,
        entry.copyWith(published: true, pendingChanges: false),
        uid,
      );
      _setResult(batch, entry, uid, {
        'subjectName': entry.subjectName,
        'programType': entry.programType,
        'year': entry.year,
        'semester': entry.semester,
        'marks': entry.marks.values,
      });
    });
  }

  /// Hides published results from the students again. The marks are kept.
  Future<void> recall(List<CourseworkEntry> entries) =>
      _write(PendingType.courseworkRecall, entries, (batch, entry, uid) {
        _setDraft(
          batch,
          entry.copyWith(published: false, pendingChanges: false),
          uid,
        );
        _setResult(batch, entry, uid, FieldValue.delete());
      });

  void _setDraft(WriteBatch batch, CourseworkEntry entry, String uid) {
    batch.set(
      _coursework
          .doc('${entry.subjectId}_${StudentNumber.bioKey(entry.studentNumber)}'),
      {
        'studentNumber': entry.studentNumber,
        'subjectId': entry.subjectId,
        'subjectName': entry.subjectName,
        'programType': entry.programType,
        'year': entry.year,
        'semester': entry.semester,
        'marks': entry.marks.values,
        'published': entry.published,
        'pendingChanges': entry.pendingChanges,
        'updatedBy': uid,
        'updatedAt': FieldValue.serverTimestamp(),
      },
    );
  }

  /// Replaces or removes one unit; others untouched.
  void _setResult(
    WriteBatch batch,
    CourseworkEntry entry,
    String uid,
    Object value,
  ) {
    batch.set(
      _results(entry.studentNumber),
      {
        'studentNumber': entry.studentNumber,
        'subjects': {entry.subjectId: value},
        'updatedBy': uid,
        'updatedAt': FieldValue.serverTimestamp(),
      },
      SetOptions(
        mergeFields: [
          'studentNumber',
          FieldPath(['subjects', entry.subjectId]),
          'updatedBy',
          'updatedAt',
        ],
      ),
    );
  }

  Future<void> _write(
    PendingType type,
    List<CourseworkEntry> entries,
    void Function(WriteBatch, CourseworkEntry, String uid) add, {
    bool requireOnline = true,
  }) async {
    // Drafts may wait on the phone; publishing and recalling may not.
    if (requireOnline) await ConnectivityGuard.requireOnline();
    final uid = (_injectedAuth ?? FirebaseAuth.instance).currentUser?.uid;
    if (uid == null) {
      throw const UnauthorizedActionFailure('Please sign in again.');
    }
    await _gate.hold(
      type,
      target: 'coursework',
      summary: '${type.label}: ${entries.length} result(s)',
      payload: () => {
        'entries': [for (final e in entries) e.toMap()],
      },
    );
    try {
      for (var i = 0; i < entries.length; i += _batchSize) {
        final batch = _firestore.batch();
        for (final entry in entries.skip(i).take(_batchSize)) {
          add(batch, entry, uid);
        }
        await batch.commit();
      }
    } on FirebaseException {
      throw const CourseworkFailure(
        'Could not save. Check your connection and permissions.',
      );
    }
  }
}
