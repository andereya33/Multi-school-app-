import 'dart:convert';
import 'dart:math';

import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:firebase_core/firebase_core.dart';

import '../../core/errors/app_failure.dart';
import '../models/principal_termination.dart';
import '../models/termination.dart';
import '../services/connectivity_guard.dart';
import '../../core/school/school_db.dart';

/// What Directors do about the Principal. Rules re-check every write.
class PrincipalActionRepository {
  static const _secondaryAppName = 'principal-replacement';

  final FirebaseFirestore _firestore;
  final FirebaseAuth _auth;

  PrincipalActionRepository({FirebaseFirestore? firestore, FirebaseAuth? auth})
      : _firestore = firestore ?? SchoolDb.firestore,
        _auth = auth ?? FirebaseAuth.instance;

  CollectionReference<Map<String, dynamic>> get _staff =>
      _firestore.collection('staff');
  CollectionReference<Map<String, dynamic>> get _proposals =>
      _firestore.collection('principal_terminations');
  DocumentReference<Map<String, dynamic>> get _roster =>
      _firestore.collection('director_roster').doc('current');

  String get _uid {
    final uid = _auth.currentUser?.uid;
    if (uid == null) {
      throw const UnauthorizedActionFailure('Please sign in again.');
    }
    return uid;
  }

  Stream<PrincipalTermination?> watchOpen() => _proposals
      .where('state', isEqualTo: 'open')
      .limit(1)
      .snapshots()
      .map((s) => s.docs.isEmpty
          ? null
          : PrincipalTermination.fromMap(s.docs.first.id, s.docs.first.data()));

  Stream<List<String>> watchRoster() => _roster.snapshots().map(
        (d) => List<String>.from(d.data()?['uids'] as List? ?? const []),
      );

  /// Leading Director only: puts every Director on the roster.
  Future<void> syncRoster() => _guard(() async {
        final me = _uid;
        final current = await _roster.get();
        final listed = <String>{
          ...List<String>.from(current.data()?['uids'] as List? ?? const []),
        };
        if (!current.exists) {
          await _roster.set({
            'uids': [me],
          });
          listed.add(me);
        }
        final directors =
            await _staff.where('role', isEqualTo: 'director').get();
        for (final d in directors.docs) {
          // A removed Director must never return to the roster.
          if (listed.contains(d.id) || d.data()['status'] == 'terminated') {
            continue;
          }
          // One at a time: the rules check each.
          await _roster.update({
            'uids': FieldValue.arrayUnion([d.id]),
          });
        }
      });

  /// Returns the id of the new proposal.
  Future<String> propose({
    required String principalUid,
    required String replacementName,
    required String replacementEmail,
    required Termination termination,
  }) =>
      _guard(() async {
        final me = _uid;
        await syncRoster();
        final open = await _proposals.where('state', isEqualTo: 'open').get();
        if (open.docs.isNotEmpty) {
          throw const StaffManagementFailure(
            'A termination is already waiting for approval.',
          );
        }
        final ref = await _proposals.add({
          'principalUid': principalUid,
          'replacementName': replacementName.trim(),
          'replacementEmail': replacementEmail.trim().toLowerCase(),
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

  /// Terminates the Principal and creates the replacement in one batch, then
  /// emails the replacement. Returns false if only the email failed.
  Future<bool> execute(PrincipalTermination proposal) => _guard(() async {
        final me = _uid;
        await syncRoster();
        final app = await _secondaryApp();
        final auth = FirebaseAuth.instanceFor(app: app);
        try {
          final User user;
          try {
            user = (await auth.createUserWithEmailAndPassword(
              email: proposal.replacementEmail,
              password: _randomPassword(),
            ))
                .user!;
          } on FirebaseAuthException catch (e) {
            throw StaffManagementFailure(
              e.code == 'email-already-in-use'
                  ? 'The replacement email already has an account. Cancel and '
                      'propose again with a different email.'
                  : e.message ?? 'Could not create the account.',
            );
          }
          try {
            final batch = _firestore.batch();
            batch.update(_staff.doc(proposal.principalUid), {
              'status': 'terminated',
              'terminatedAt': FieldValue.serverTimestamp(),
              'terminatedBy': me,
              'terminationReason': proposal.reason.name,
              if (proposal.note.isNotEmpty) 'terminationNote': proposal.note,
              'terminationProposal': proposal.id,
              'updatedAt': FieldValue.serverTimestamp(),
              'updatedBy': me,
            });
            batch.set(_staff.doc(user.uid), {
              'name': proposal.replacementName,
              'email': proposal.replacementEmail,
              'role': 'principal',
              'status': 'active',
              'createdAt': FieldValue.serverTimestamp(),
              'createdBy': me,
            });
            batch.update(_proposals.doc(proposal.id), {
              'state': 'executed',
              'closedAt': FieldValue.serverTimestamp(),
              'newPrincipalUid': user.uid,
            });
            await batch.commit();
          } catch (_) {
            // Nothing was written: remove the login so the email is free.
            await user.delete().catchError((_) {});
            rethrow;
          }
          try {
            await auth.sendPasswordResetEmail(email: proposal.replacementEmail);
            return true;
          } on FirebaseAuthException {
            return false;
          }
        } finally {
          await auth.signOut();
        }
      });

  Future<FirebaseApp> _secondaryApp() async {
    for (final app in Firebase.apps) {
      if (app.name == _secondaryAppName) return app;
    }
    return Firebase.initializeApp(
      name: _secondaryAppName,
      options: Firebase.app().options,
    );
  }

  String _randomPassword() {
    final random = Random.secure();
    return base64UrlEncode(List<int>.generate(24, (_) => random.nextInt(256)));
  }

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
