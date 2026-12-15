import '../models/pending_action.dart';
import '../services/verification_gate.dart';
import 'package:cloud_firestore/cloud_firestore.dart';
import '../models/tutor_account.dart';
import '../models/trash_item.dart';
import '../models/tutor_assignment.dart';
import '../models/subject.dart';
import '../services/auth_service.dart';
import 'account_exit_repository.dart';
import 'trash_repository.dart';
import '../services/connectivity_guard.dart';
import '../../core/school/school_db.dart';

/// Tutor accounts and assignments. Tutors cannot self-assign (rules enforce).
class TutorRepository {
  final FirebaseFirestore _firestore;
  final AuthService _authService;

  TutorRepository({
    FirebaseFirestore? firestore,
    AuthService? authService,
  })  : _firestore = firestore ?? SchoolDb.firestore,
        _authService = authService ?? AuthService();

  CollectionReference<Map<String, dynamic>> get _tutors =>
      _firestore.collection('tutors');

  CollectionReference<Map<String, dynamic>> get _assignments =>
      _firestore.collection('tutor_assignments');

  /// Creates login and a pending account, with no assignments. The Principal
  /// or Deputy approves before the tutor can do anything.
  Future<TutorAccount> registerTutor({
    required String name,
    required String email,
    required String phone,
    required String password,
    Future<void> Function()? beforeRecord,
  }) async {
    final user = await _authService.registerWithEmail(
      email: email,
      password: password,
    );
    await beforeRecord?.call();
    return createPendingTutor(
      uid: user.uid,
      name: name,
      email: email,
      phone: phone,
    );
  }

  /// The pending record for a login that already exists (a Google sign-in
  /// with no account yet).
  Future<TutorAccount> createPendingTutor({
    required String uid,
    required String name,
    required String email,
    required String phone,
  }) async {
    final account = TutorAccount(
      id: uid,
      name: name,
      email: email,
      phone: phone.trim(),
      status: AccountStatus.pending,
      registeredAt: DateTime.now(),
    );
    await _tutors.doc(uid).set(account.toFirestore());
    return account;
  }

  /// [cacheFirst]: a restored session reads the saved copy, so it opens
  /// offline.
  Future<TutorAccount?> getTutorById(String tutorId,
      {bool cacheFirst = false}) async {
    final ref = _tutors.doc(tutorId);
    DocumentSnapshot<Map<String, dynamic>>? doc;
    if (cacheFirst) {
      try {
        final cached = await ref.get(const GetOptions(source: Source.cache));
        if (cached.exists) doc = cached;
      } on FirebaseException {
        // Nothing saved: ask the server.
      }
    }
    doc ??= await ref.get();
    if (!doc.exists) return null;
    return TutorAccount.fromFirestore(doc);
  }

  /// Own record, live: approval, suspension or removal apply at once.
  Stream<TutorAccount?> watchTutorById(String tutorId) {
    // A missing record from the offline copy is not proof of removal.
    return _tutors
        .doc(tutorId)
        .snapshots()
        .where((doc) => doc.exists || !doc.metadata.isFromCache)
        .map((doc) => doc.exists ? TutorAccount.fromFirestore(doc) : null);
  }

  /// Rejects a pending registration by removing the record (Principal or
  /// Deputy; rules allow it only while pending).
  Future<void> rejectTutor(String tutorId) async {
    await ConnectivityGuard.requireOnline();
    await const VerificationGate().holdLazy(
      PendingType.tutorReject,
      target: tutorId,
      summary: () async => 
        'Reject the tutor ${await recordLabel('tutors/$tutorId')}',
      payload: () => {'tutorId': tutorId},
    );
    await _tutors.doc(tutorId).delete();
  }

  Stream<List<TutorAccount>> watchAllTutors() {
    return _tutors.snapshots().map(
          (snap) => snap.docs.map(TutorAccount.fromFirestore).toList(),
        );
  }

  /// Registrar only. ID `{tutorId}_{subjectId}` lets rules check it with
  /// exists(). [topics] empty = whole subject; reassigning replaces them.
  Future<TutorAssignment> assignTutorToSubject({
    required String tutorId,
    required String subjectId,
    List<String> topics = const [],
  }) async {
    await ConnectivityGuard.requireOnline();
    await const VerificationGate().holdLazy(
      PendingType.tutorAssign,
      target: tutorId,
      summary: () async =>
          'Assign tutor ${await recordLabel('tutors/$tutorId')} to '
          '${await recordLabel('subjects/$subjectId')}',
      payload: () => {
        'tutorId': tutorId,
        'subjectId': subjectId,
        'topics': topics,
      },
    );
    final assignmentId = '${tutorId}_$subjectId';
    final assignment = TutorAssignment(
      id: assignmentId,
      tutorId: tutorId,
      subjectId: subjectId,
      assignedAt: DateTime.now(),
      topics: topics,
    );
    await _assignments.doc(assignmentId).set(assignment.toFirestore());
    final snapshot = await _assignments.doc(assignmentId).get();
    return TutorAssignment.fromFirestore(snapshot);
  }

  /// Who teaches a subject.
  Future<List<String>> tutorIdsFor(String subjectId) async {
    final found =
        await _assignments.where('subjectId', isEqualTo: subjectId).get();
    return [for (final doc in found.docs) doc.data()['tutorId'] as String];
  }

  /// Tutors covering [topic]; mirrors coversTopic() in rules.
  Future<List<String>> tutorIdsCovering(String subjectId, String? topic) async {
    final found =
        await _assignments.where('subjectId', isEqualTo: subjectId).get();
    return [
      for (final doc in found.docs)
        if (TutorAssignment.fromFirestore(doc).covers(topic))
          doc.data()['tutorId'] as String,
    ];
  }

  /// Removes one subject to Trash (Registrar); account unchanged.
  Future<void> removeAssignment(String assignmentId) async {
    await ConnectivityGuard.requireOnline();
    await TrashRepository(firestore: _firestore)
        .moveToTrash(kind: TrashKind.tutorAssignment, id: assignmentId);
  }

  /// Own assignments, live; empty = "Not yet assigned".
  Stream<List<TutorAssignment>> watchAssignmentsForTutor(String tutorId) {
    return _assignments
        .where('tutorId', isEqualTo: tutorId)
        .snapshots()
        .map((snap) => snap.docs.map(TutorAssignment.fromFirestore).toList());
  }

  /// Assigned subjects (one read each).
  Future<List<Subject>> getAssignedSubjects(String tutorId) async {
    final assignmentSnap =
        await _assignments.where('tutorId', isEqualTo: tutorId).get();

    if (assignmentSnap.docs.isEmpty) return [];

    final subjectIds = assignmentSnap.docs
        .map((doc) => TutorAssignment.fromFirestore(doc).subjectId)
        .toList();

    final subjects = <Subject>[];
    for (final id in subjectIds) {
      final doc = await _firestore.collection('subjects').doc(id).get();
      if (doc.exists) subjects.add(Subject.fromFirestore(doc));
    }
    return subjects;
  }

  /// Suspend or reactivate; terminate via AccountExitRepository.
  Future<void> updateTutorStatus({
    required String tutorId,
    required AccountStatus status,
  }) async {
    await ConnectivityGuard.requireOnline();
    await const VerificationGate().holdLazy(
      PendingType.tutorStatus,
      target: tutorId,
      summary: () async => 
        '${status == AccountStatus.active ? 'Activate' : 'Suspend'} tutor '
        '${await recordLabel('tutors/$tutorId')}',
      payload: () => {'tutorId': tutorId, 'status': status.name},
    );
    await const VerificationGate().holdLazy(
      PendingType.tutorSuspend,
      target: tutorId,
      summary: () async =>
          '${status == AccountStatus.active ? 'Activate' : 'Suspend'} tutor '
          '${await recordLabel('tutors/$tutorId')}',
      payload: () => {'tutorId': tutorId, 'status': status.name},
    );
    await _tutors.doc(tutorId).update({'status': status.name});
  }

  /// Resignation; files pass to the school.
  Future<void> selfTerminate(String tutorId) async {
    await ConnectivityGuard.requireOnline();
    final tutor = await getTutorById(tutorId);
    if (tutor == null) return;
    await AccountExitRepository().resign(tutor);
  }
}
