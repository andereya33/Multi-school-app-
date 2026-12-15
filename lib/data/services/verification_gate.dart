import 'package:firebase_auth/firebase_auth.dart';
import '../../core/errors/app_failure.dart';
import '../models/pending_action.dart';
import '../repositories/verification_repository.dart';
import 'connectivity_guard.dart';
import '../../core/school/school_db.dart';

/// Call before a write an assistant or the Deputy may make: returns if allowed, else queues it
/// and throws [SentForApproval].
class VerificationGate {
  const VerificationGate();

  Future<void> hold(
    PendingType type, {
    required String target,
    required String summary,
    required Map<String, Object?> Function() payload,
  }) =>
      holdLazy(
        type,
        target: target,
        summary: () async => summary,
        payload: payload,
      );

  /// As [hold], but [summary] is built only if the change is really queued.
  Future<void> holdLazy(
    PendingType type, {
    required String target,
    required Future<String> Function() summary,
    required Map<String, Object?> Function() payload,
  }) async {
    final staff = await _waiting(type);
    if (staff == null) return;
    final text = await summary();
    await VerificationRepository().submit(
      type: type,
      requesterName: staff['name'] as String,
      target: target,
      summary: text.length > 300 ? text.substring(0, 300) : text,
      payload: payload(),
    );
    throw SentForApproval(type.senior.label);
  }

  /// True if the signed-in person's [type] change must wait for approval now.
  /// For a change that has to be written before it can be queued (a post with
  /// its files); [holdLazy] does the same check and queues the request.
  Future<bool> waits(PendingType type) async => await _waiting(type) != null;

  /// The signed-in person's name if their [type] change must wait, else null.
  /// For a change saved with its request in one batch.
  Future<String?> waitingName(PendingType type) async =>
      (await _waiting(type))?['name'] as String?;

  /// The signed-in staff record if their [type] change must wait, else null.
  Future<Map<String, dynamic>?> _waiting(PendingType type) async {
    final uid = FirebaseAuth.instance.currentUser?.uid;
    if (uid == null) return null; // The repository reports this itself.
    final firestore = SchoolDb.firestore;
    final Map<String, dynamic>? staff;
    final Map<String, dynamic>? switches;
    try {
      staff = (await firestore.collection('staff').doc(uid).get()).data();
      if (staff == null ||
          !(type.senior == Senior.principal
              ? staff['role'] == type.senior.assistantRole
              : (staff['roles'] as List? ?? const [])
                  .contains(type.senior.assistantRole))) {
        return null;
      }
      switches =
          (await firestore.collection('settings').doc('autoVerify').get())
              .data();
    } on FirebaseException {
      // Offline, the approval check cannot run, so the action waits for a
      // connection; otherwise the rules still decide.
      await ConnectivityGuard.requireOnline();
      return null;
    }
    if (!needsVerification(
      senior: type.senior,
      role: staff['role'] as String?,
      roles: staff['roles'] as List? ?? const [],
      switches: switches,
    )) {
      return null;
    }
    return staff;
  }
}

/// A record's [field] for a request's summary; [fallback] if unreadable.
Future<String> recordLabel(
  String path, {
  String field = 'name',
  String fallback = 'a record',
}) async {
  try {
    final data = (await SchoolDb.firestore.doc(path).get()).data();
    return data?[field] as String? ?? fallback;
  } on FirebaseException {
    return fallback;
  }
}
