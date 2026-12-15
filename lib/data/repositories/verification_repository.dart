import 'dart:async';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';
import '../../core/errors/app_failure.dart';
import '../models/pending_action.dart';
import '../services/approval_announcer.dart';
import '../services/connectivity_guard.dart';
import '../../core/school/school_db.dart';

/// Auto-verify switches and pending actions.
class VerificationRepository {
  FirebaseFirestore get _firestore => SchoolDb.firestore;

  DocumentReference<Map<String, dynamic>> get _switches =>
      _firestore.collection('settings').doc('autoVerify');

  CollectionReference<Map<String, dynamic>> get _actions =>
      _firestore.collection('pending_actions');

  String get _uid {
    final uid = FirebaseAuth.instance.currentUser?.uid;
    if (uid == null) {
      throw const UnauthorizedActionFailure('Please sign in again.');
    }
    return uid;
  }

  Stream<bool> watchAutoVerify(Senior senior) => _switches
      .snapshots()
      .map((doc) => autoVerifyOn(doc.data(), senior));

  Future<void> setAutoVerify(Senior senior, bool on) => _run(
        () => _switches.set(
          {
            senior.name: on,
            'updatedBy': _uid,
            'updatedAt': FieldValue.serverTimestamp(),
          },
          SetOptions(merge: true),
        ),
      );

  /// Waiting proposals for a senior, newest first.
  Stream<List<PendingAction>> watchPending(Senior senior) => _list(
        _actions
            .where('senior', isEqualTo: senior.name)
            .where('status', isEqualTo: PendingStatus.pending.name)
            .orderBy('createdAt', descending: true),
      );

  /// The signed-in assistant's own proposals, newest first.
  Stream<List<PendingAction>> watchMine() => _list(
        _actions
            .where('requestedBy', isEqualTo: _uid)
            .orderBy('createdAt', descending: true)
            .limit(50),
      );

  Stream<List<PendingAction>> _list(Query<Map<String, dynamic>> query) =>
      query.snapshots().map(
            (found) => [
              for (final d in found.docs) PendingAction.fromMap(d.id, d.data()),
            ],
          );

  Future<void> submit({
    required PendingType type,
    required String requesterName,
    required String target,
    required String summary,
    required Map<String, Object?> payload,
  }) async {
    final ref = _actions.doc();
    await _run(
        () => ref.set({
          'senior': type.senior.name,
          'type': type.wire,
          'target': target,
          'summary': summary,
          'payload': payload,
          'requestedBy': _uid,
          'requestedByName': requesterName,
          'status': PendingStatus.pending.name,
          'reason': '',
          'createdAt': FieldValue.serverTimestamp(),
          'decidedBy': null,
          'decidedAt': null,
        }),
      );
    unawaited(announceApproval('requested', ref.id));
  }

  /// Adds the request to [batch] instead of saving it alone, for a change
  /// that must land in the same commit as the record it proposes (a post).
  String queueInBatch(
    WriteBatch batch, {
    required PendingType type,
    required String requesterName,
    required String target,
    required String summary,
    required Map<String, Object?> payload,
  }) {
    final ref = _actions.doc();
    batch.set(ref, {
      'senior': type.senior.name,
      'type': type.wire,
      'target': target,
      'summary': summary,
      'payload': payload,
      'requestedBy': _uid,
      'requestedByName': requesterName,
      'status': PendingStatus.pending.name,
      'reason': '',
      'createdAt': FieldValue.serverTimestamp(),
      'decidedBy': null,
      'decidedAt': null,
    });
    return ref.id;
  }

  Future<void> decide(
    String id,
    PendingStatus status, [
    String reason = '',
  ]) async {
    await _run(
      () => _actions.doc(id).update({
        'status': status.name,
        'reason': reason.trim(),
        'decidedBy': _uid,
        'decidedAt': FieldValue.serverTimestamp(),
      }),
    );
  }

  Future<void> _run(Future<Object?> Function() action) async {
    await ConnectivityGuard.requireOnline();
    try {
      await action();
    } on FirebaseException {
      throw const UnknownFailure(
        'Could not save. Check your connection and permissions.',
      );
    }
  }
}
