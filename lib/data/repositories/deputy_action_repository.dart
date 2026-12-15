import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';

import '../../core/errors/app_failure.dart';
import '../models/deputy_termination.dart';
import '../models/termination.dart';
import '../services/connectivity_guard.dart';
import 'principal_action_repository.dart';
import '../../core/school/school_db.dart';

/// What the Directors do about the Deputy: only all of them together can
/// terminate. The rules re-check every write.
class DeputyActionRepository {
  final FirebaseFirestore _firestore;
  final FirebaseAuth _auth;

  DeputyActionRepository({FirebaseFirestore? firestore, FirebaseAuth? auth})
      : _firestore = firestore ?? SchoolDb.firestore,
        _auth = auth ?? FirebaseAuth.instance;

  CollectionReference<Map<String, dynamic>> get _staff =>
      _firestore.collection('staff');
  CollectionReference<Map<String, dynamic>> get _proposals =>
      _firestore.collection('deputy_terminations');

  String get _uid {
    final uid = _auth.currentUser?.uid;
    if (uid == null) {
      throw const UnauthorizedActionFailure('Please sign in again.');
    }
    return uid;
  }

  Stream<DeputyTermination?> watchOpen() => _proposals
      .where('state', isEqualTo: 'open')
      .limit(1)
      .snapshots()
      .map((s) => s.docs.isEmpty
          ? null
          : DeputyTermination.fromMap(s.docs.first.id, s.docs.first.data()));

  /// Leading Director only. Returns the id of the new proposal.
  Future<String> propose({
    required String deputyUid,
    required Termination termination,
  }) =>
      _guard(() async {
        final me = _uid;
        // Every Director must be on the roster so approvals count them.
        await PrincipalActionRepository(firestore: _firestore, auth: _auth)
            .syncRoster();
        final open = await _proposals.where('state', isEqualTo: 'open').get();
        if (open.docs.isNotEmpty) {
          throw const StaffManagementFailure(
            'A termination of the Deputy is already waiting for approval.',
          );
        }
        final ref = await _proposals.add({
          'deputyUid': deputyUid,
          'reason': termination.reason.name,
          'note': termination.note,
          'approvals': [me],
          'state': 'open',
          'createdBy': me,
          'createdAt': FieldValue.serverTimestamp(),
        });
        return ref.id;
      });

  Future<void> approve(String proposalId) => _guard(() => _proposals
      .doc(proposalId)
      .update({
        'approvals': FieldValue.arrayUnion([_uid]),
      }));

  Future<void> cancel(String proposalId) =>
      _guard(() => _proposals.doc(proposalId).update({
            'state': 'cancelled',
            'closedAt': FieldValue.serverTimestamp(),
          }));

  /// Terminates the Deputy and closes the proposal in one batch.
  Future<void> execute(DeputyTermination proposal) => _guard(() async {
        final me = _uid;
        await PrincipalActionRepository(firestore: _firestore, auth: _auth)
            .syncRoster();
        final batch = _firestore.batch();
        batch.update(_staff.doc(proposal.deputyUid), {
          'status': 'terminated',
          'terminatedAt': FieldValue.serverTimestamp(),
          'terminatedBy': me,
          'terminationReason': proposal.reason.name,
          if (proposal.note.isNotEmpty) 'terminationNote': proposal.note,
          'terminationProposal': proposal.id,
          'updatedAt': FieldValue.serverTimestamp(),
          'updatedBy': me,
        });
        batch.update(_proposals.doc(proposal.id), {
          'state': 'executed',
          'closedAt': FieldValue.serverTimestamp(),
        });
        await batch.commit();
      });

  Future<T> _guard<T>(Future<T> Function() action) async {
    await ConnectivityGuard.requireOnline();
    try {
      return await action();
    } on AppFailure {
      rethrow;
    } on FirebaseException catch (e) {
      throw StaffManagementFailure(
        e.code == 'permission-denied'
            ? 'You are not allowed to do that.'
            : 'Could not reach the school server. Please try again.',
      );
    }
  }
}
