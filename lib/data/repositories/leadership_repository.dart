import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';

import '../../core/errors/app_failure.dart';
import '../models/leader_replacement.dart';
import '../models/termination.dart';
import '../services/connectivity_guard.dart';
import 'principal_action_repository.dart';
import '../../core/school/school_db.dart';

/// Handover, replacing a lost Leading Director, and removing or reinstating a
/// Director.
/// Each change is one batch; the rules re-check every side of it.
class LeadershipRepository {
  final FirebaseFirestore _firestore;
  final FirebaseAuth _auth;

  LeadershipRepository({FirebaseFirestore? firestore, FirebaseAuth? auth})
      : _firestore = firestore ?? SchoolDb.firestore,
        _auth = auth ?? FirebaseAuth.instance;

  CollectionReference<Map<String, dynamic>> get _staff =>
      _firestore.collection('staff');
  CollectionReference<Map<String, dynamic>> get _proposals =>
      _firestore.collection('leader_replacements');
  DocumentReference<Map<String, dynamic>> get _roster =>
      _firestore.collection('director_roster').doc('current');

  String get _uid {
    final uid = _auth.currentUser?.uid;
    if (uid == null) {
      throw const UnauthorizedActionFailure('Please sign in again.');
    }
    return uid;
  }

  Map<String, dynamic> _stamp(Map<String, dynamic> changes) => {
        ...changes,
        'updatedAt': FieldValue.serverTimestamp(),
        'updatedBy': _uid,
      };

  Stream<List<LeaderReplacement>> watchOpenReplacements() => _proposals
      .where('state', isEqualTo: 'open')
      .snapshots()
      .map((s) => [
            for (final d in s.docs) LeaderReplacement.fromMap(d.id, d.data()),
          ]);

  /// The Leading Director passes "leading" to another Director.
  Future<void> handOver(String toUid) => _guard(() async {
        final batch = _firestore.batch()
          ..update(
            _staff.doc(_uid),
            _stamp({'leading': false, 'handedTo': toUid}),
          )
          ..update(_staff.doc(toUid), _stamp({'leading': true}));
        await batch.commit();
      });

  /// The Leading Director removes another Director.
  Future<void> removeDirector(String uid, Termination termination) =>
      _guard(() async {
        // The rules need the Director on the roster to take them off it.
        await PrincipalActionRepository(firestore: _firestore, auth: _auth)
            .syncRoster();
        final batch = _firestore.batch()
          ..update(
            _staff.doc(uid),
            _stamp({
              'status': 'terminated',
              'terminatedAt': FieldValue.serverTimestamp(),
              'terminatedBy': _uid,
              'terminationReason': termination.reason.name,
              if (termination.note.isNotEmpty)
                'terminationNote': termination.note,
            }),
          )
          ..update(_roster, {
            'uids': FieldValue.arrayRemove([uid]),
          });
        await batch.commit();
      });

  /// The Leading Director brings a removed Director back.
  Future<void> reinstateDirector(String uid) => _guard(() async {
        // Creates the roster if this is somehow the first change to it.
        await PrincipalActionRepository(firestore: _firestore, auth: _auth)
            .syncRoster();
        final batch = _firestore.batch()
          ..update(
            _staff.doc(uid),
            _stamp({
              'status': 'active',
              'reinstatedAt': FieldValue.serverTimestamp(),
              'reinstatedBy': _uid,
              'terminatedAt': FieldValue.delete(),
              'terminatedBy': FieldValue.delete(),
              'terminationReason': FieldValue.delete(),
              'terminationNote': FieldValue.delete(),
            }),
          )
          ..update(_roster, {
            'uids': FieldValue.arrayUnion([uid]),
          });
        await batch.commit();
      });

  /// Returns the id of the new proposal.
  Future<String> proposeReplacement({
    required String leaderUid,
    required String candidateUid,
    required String note,
  }) =>
      _guard(() async {
        final ref = await _proposals.add({
          'leaderUid': leaderUid,
          'candidateUid': candidateUid,
          'note': note.trim(),
          'approvals': [_uid],
          'state': 'open',
          'createdBy': _uid,
          'createdAt': FieldValue.serverTimestamp(),
        });
        return ref.id;
      });

  Future<void> approve(String proposalId) =>
      _guard(() => _proposals.doc(proposalId).update({
            'approvals': FieldValue.arrayUnion([_uid]),
          }));

  Future<void> cancel(String proposalId) =>
      _guard(() => _proposals.doc(proposalId).update({
            'state': 'cancelled',
            'closedAt': FieldValue.serverTimestamp(),
          }));

  /// Moves "leading" to the proposed Director once all others have approved.
  Future<void> execute(LeaderReplacement proposal) => _guard(() async {
        Map<String, dynamic> change(bool leading) => _stamp({
              'leading': leading,
              'replacementProposal': proposal.id,
            });
        final batch = _firestore.batch()
          ..update(_staff.doc(proposal.leaderUid), change(false))
          ..update(_staff.doc(proposal.candidateUid), change(true))
          ..update(_proposals.doc(proposal.id), {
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
