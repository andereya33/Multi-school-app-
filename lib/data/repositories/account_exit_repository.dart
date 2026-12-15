import '../models/pending_action.dart';
import '../services/verification_gate.dart';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';
import '../../core/errors/app_failure.dart';
import '../models/content_item.dart';
import '../models/departed_work.dart';
import '../models/termination.dart';
import '../models/tutor_account.dart';
import '../services/connectivity_guard.dart';
import '../../core/school/school_db.dart';

/// Terminate, reinstate, clear, and handle files; rules decide who.
class AccountExitRepository {
  FirebaseFirestore get _firestore => SchoolDb.firestore;

  CollectionReference<Map<String, dynamic>> get _staff =>
      _firestore.collection('staff');
  CollectionReference<Map<String, dynamic>> get _tutors =>
      _firestore.collection('tutors');
  CollectionReference<Map<String, dynamic>> get _content =>
      _firestore.collection('content_items');

  /// Under Firestore's limit of 500 writes in a batch.
  static const _batchSize = 400;

  String get _uid {
    final uid = FirebaseAuth.instance.currentUser?.uid;
    if (uid == null) {
      throw const UnauthorizedActionFailure('Please sign in again.');
    }
    return uid;
  }

  Map<String, dynamic> _termination(TerminationReason reason, String note) {
    final text = note.trim();
    return {
      'status': 'terminated',
      'terminatedAt': FieldValue.serverTimestamp(),
      'terminatedBy': _uid,
      'terminationReason': reason.name,
      if (text.isNotEmpty) 'terminationNote': text,
    };
  }

  /// A reinstated person starts fresh: the termination stamp is removed.
  Map<String, dynamic> _reinstatement() => {
        'status': 'active',
        'reinstatedAt': FieldValue.serverTimestamp(),
        'reinstatedBy': _uid,
        'terminatedAt': FieldValue.delete(),
        'terminatedBy': FieldValue.delete(),
        'terminationReason': FieldValue.delete(),
        'terminationNote': FieldValue.delete(),
      };

  Map<String, dynamic> _staffStamp() => {
        'updatedAt': FieldValue.serverTimestamp(),
        'updatedBy': _uid,
      };

  Future<void> terminateStaff(
    String staffId,
    TerminationReason reason,
    String note,
  ) =>
      _run(
        () => _staff
            .doc(staffId)
            .update({..._termination(reason, note), ..._staffStamp()}),
      );

  Future<void> reinstateStaff(String staffId) => _run(
        () => _staff
            .doc(staffId)
            .update({..._reinstatement(), ..._staffStamp()}),
      );

  Future<void> clearStaff(String staffId) async {
    await ConnectivityGuard.requireOnline();
    await const VerificationGate().holdLazy(
      PendingType.staffClear,
      target: staffId,
      summary: () async => 
        'Clear ${await recordLabel('staff/$staffId')} from the Archive',
      payload: () => {'staffId': staffId},
    );
    await _run(() => _staff.doc(staffId).delete());
  }

  /// Ends the account, then holds files. The tutor's assignments stay as the
  /// record of what they taught; they have no effect while terminated.
  ///
  /// With [holdFilesNow] false only the account ends: the Leading Director
  /// cannot read the school's files, so the Principal or Deputy holds them
  /// afterwards from the Archive.
  Future<void> terminateTutor(
    TutorAccount tutor,
    TerminationReason reason,
    String note, {
    bool holdFilesNow = true,
  }) async {
    await ConnectivityGuard.requireOnline();
    await _run(
      () => _tutors.doc(tutor.id).update(_termination(reason, note)),
    );
    if (!holdFilesNow) return;
    try {
      await holdFiles(tutor);
    } on AppFailure {
      throw const StaffManagementFailure(
        'The tutor is terminated, but some files could not be moved. '
        'Open the Archive and choose "Hold files".',
      );
    }
  }

  /// Files first, while the account can still change them.
  Future<void> resign(TutorAccount tutor) async {
    await ConnectivityGuard.requireOnline();
    await holdFiles(tutor);
    await _run(
      () => _tutors
          .doc(tutor.id)
          .update(_termination(TerminationReason.resigned, '')),
    );
  }

  /// Holds all unheld files; safe to repeat.
  Future<void> holdFiles(TutorAccount tutor) async {
    await ConnectivityGuard.requireOnline();
    await const VerificationGate().holdLazy(
      PendingType.tutorHoldFiles,
      target: tutor.id,
      summary: () async => 'Hold the files of ${tutor.name}',
      payload: () => {'tutorId': tutor.id, 'name': tutor.name},
    );
    await _holdFiles(tutor);
  }

  Future<void> _holdFiles(TutorAccount tutor) => _run(() async {
        final found = await _content
            .where('uploadedByTutorId', isEqualTo: tutor.id)
            .get();
        final free = [
          for (final d in found.docs)
            if (d.data()['heldBySchool'] != true) d.reference,
        ];
        for (var i = 0; i < free.length; i += _batchSize) {
          final batch = _firestore.batch();
          for (final file in free.skip(i).take(_batchSize)) {
            batch.update(file, {
              'heldBySchool': true,
              'formerTutorId': tutor.id,
              'formerTutorName': tutor.name,
              'heldAt': FieldValue.serverTimestamp(),
            });
          }
          await batch.commit();
        }
      });

  /// A reinstated tutor starts fresh: the old assignments and the audit
  /// sign-off are cleared, so the Registrar assigns subjects again.
  Future<void> reinstateTutor(String tutorId) => _run(() async {
        final old = await _firestore
            .collection('tutor_assignments')
            .where('tutorId', isEqualTo: tutorId)
            .get();
        final batch = _firestore.batch()
          ..update(_tutors.doc(tutorId), {
            ..._reinstatement(),
            'auditReviewedAt': FieldValue.delete(),
            'auditReviewedBy': FieldValue.delete(),
            'auditNote': FieldValue.delete(),
          });
        for (final a in old.docs) {
          batch.delete(a.reference);
        }
        await batch.commit();
      });

  /// Registrar: signs off the audit of a departed tutor's work.
  /// The Registrar's, or an assistant's (it waits for approval while Auto-verify
  /// is off).
  Future<void> markAuditReviewed(String tutorId, String note) async {
    await ConnectivityGuard.requireOnline();
    await const VerificationGate().holdLazy(
      PendingType.tutorAudit,
      target: tutorId,
      summary: () async =>
          'Sign off the audit of ${await recordLabel('tutors/$tutorId')}',
      payload: () => {'tutorId': tutorId, 'note': note},
    );
    await _run(
      () => _tutors.doc(tutorId).update({
        'auditReviewedAt': FieldValue.serverTimestamp(),
        'auditReviewedBy': _uid,
        if (note.trim().isNotEmpty) 'auditNote': note.trim(),
      }),
    );
  }

  /// Everything a departed tutor left on record, for the Registrar's audit.
  Future<DepartedWork> loadDepartedWork(String tutorId) async {
    await ConnectivityGuard.requireOnline();
    try {
      final files = await _content
          .where('formerTutorId', isEqualTo: tutorId)
          .get();
      final assignments = await _firestore
          .collection('tutor_assignments')
          .where('tutorId', isEqualTo: tutorId)
          .count()
          .get();
      final reports = await _firestore
          .collection('discipline_reports')
          .where('reportedBy', isEqualTo: tutorId)
          .count()
          .get();
      final posts = await _firestore
          .collection('public_posts')
          .where('authorId', isEqualTo: tutorId)
          .count()
          .get();
      return DepartedWork(
        files: [
          for (final d in files.docs)
            DepartedFile(
              id: d.id,
              name: d.data()['fileName'] as String? ?? 'File',
              subjectId: d.data()['subjectId'] as String? ?? '',
              topic: d.data()['topic'] as String?,
              held: d.data()['heldBySchool'] == true,
            ),
        ],
        assignments: assignments.count ?? 0,
        reports: reports.count ?? 0,
        posts: posts.count ?? 0,
      );
    } on FirebaseException {
      throw const StaffManagementFailure(
        'Could not load this tutor\'s work. Check your connection and try '
        'again.',
      );
    }
  }

  /// Removes the record. The tutor's files stay with the school.
  /// Files are held first, so nothing is left without an owner. One request
  /// covers both steps.
  Future<void> clearTutor(TutorAccount tutor) async {
    await ConnectivityGuard.requireOnline();
    await const VerificationGate().holdLazy(
      PendingType.tutorClear,
      target: tutor.id,
      summary: () async => 'Clear the tutor ${tutor.name} from the Archive',
      payload: () => {'tutorId': tutor.id, 'name': tutor.name},
    );
    await _holdFiles(tutor);
    await _run(() => _tutors.doc(tutor.id).delete());
  }

  /// Files waiting for a new tutor.
  Stream<List<ContentItem>> watchHeldFiles() => _content
      .where('heldBySchool', isEqualTo: true)
      .snapshots()
      .map((s) => s.docs.map(ContentItem.fromFirestore).toList()
        ..sort((a, b) => b.uploadedAt.compareTo(a.uploadedAt)));

  /// Registrar: gives a held file to an active tutor assigned to its subject.
  /// The Registrar's, or an assistant's (it waits for approval while Auto-verify
  /// is off).
  Future<void> handOver(String contentId, String tutorId) async {
    await ConnectivityGuard.requireOnline();
    await const VerificationGate().holdLazy(
      PendingType.heldHandOver,
      target: contentId,
      summary: () async =>
          'Hand over ${await recordLabel('content_items/$contentId', field: 'fileName', fallback: 'a held file')} '
          'to ${await recordLabel('tutors/$tutorId')}',
      payload: () => {'contentId': contentId, 'tutorId': tutorId},
    );
    await _run(
      () => _content.doc(contentId).update({
        'uploadedByTutorId': tutorId,
        'heldBySchool': false,
        'handedOverAt': FieldValue.serverTimestamp(),
        'handedOverBy': _uid,
      }),
    );
  }

  Future<void> _run(Future<void> Function() action) async {
    await ConnectivityGuard.requireOnline();
    try {
      await action();
    } on FirebaseException catch (e) {
      throw StaffManagementFailure(
        e.code == 'permission-denied'
            ? 'You do not have permission to do that.'
            : 'Could not save. Check your connection and try again.',
      );
    }
  }
}
