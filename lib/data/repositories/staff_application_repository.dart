import 'dart:async';
import '../models/pending_action.dart';
import '../services/approval_announcer.dart';
import '../services/verification_gate.dart';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';
import '../../core/constants/staff_roles.dart';
import '../../core/errors/app_failure.dart';
import '../models/staff_application.dart';
import '../services/connectivity_guard.dart';
import '../../core/school/school_db.dart';

/// Staff applications (`staff_applications/{uid}`). The rules decide who may
/// write; Principal level reads them all, an applicant reads their own.
class StaffApplicationRepository {
  final FirebaseFirestore? _injected;
  final FirebaseAuth? _injectedAuth;

  StaffApplicationRepository({FirebaseFirestore? firestore, FirebaseAuth? auth})
      : _injected = firestore,
        _injectedAuth = auth;

  FirebaseAuth get _auth => _injectedAuth ?? FirebaseAuth.instance;

  FirebaseFirestore get _firestore => _injected ?? SchoolDb.firestore;

  DocumentReference<Map<String, dynamic>> _ref(String uid) =>
      _firestore.collection('staff_applications').doc(uid);

  Future<void> create(String uid, Map<String, dynamic> record) =>
      _ref(uid).set(record);

  /// Server copy first, so a person just approved is not shown a stale wait.
  Future<StaffApplication?> getById(String uid) async {
    final doc = await _ref(uid).get();
    return doc.exists ? StaffApplication.fromFirestore(doc) : null;
  }

  /// Own application, live. Null once it is gone (approved).
  Stream<StaffApplication?> watchById(String uid) {
    return _ref(uid)
        .snapshots()
        .where((doc) => doc.exists || !doc.metadata.isFromCache)
        .map((doc) => doc.exists ? StaffApplication.fromFirestore(doc) : null);
  }

  /// Records that the email is confirmed. The rules allow it only when
  /// Firebase's own sign-in token says so.
  Future<void> markVerified(String uid) async {
    await _ref(uid).update({'verified': true});
    unawaited(announceApproval('application', uid));
  }

  /// Waiting applications, oldest first. Principal level only (rules).
  Stream<List<StaffApplication>> watchWaiting() {
    return _firestore
        .collection('staff_applications')
        .where('status', isEqualTo: 'pending')
        .snapshots()
        .map((snap) {
      final list = snap.docs.map(StaffApplication.fromFirestore).toList();
      list.sort((a, b) => (a.createdAt ?? DateTime(2100))
          .compareTo(b.createdAt ?? DateTime(2100)));
      return list;
    });
  }

  /// Creates the staff record and removes the application in one batch. The
  /// name and email stay as given; [position] may be corrected.
  Future<void> approve({
    required StaffApplication application,
    required String position,
    required List<StaffRole> roles,
    bool addToList = false,
  }) async {
    await ConnectivityGuard.requireOnline();
    final uid = _auth.currentUser?.uid;
    if (uid == null) {
      throw const UnauthorizedActionFailure('Please sign in again.');
    }
    final title = position.trim();
    if (title.length < 2 || title.length > 60) {
      throw const StaffManagementFailure('Enter a position (2 to 60 letters).');
    }
    if (StaffApplication.isSeniorTitle(title)) {
      throw const StaffManagementFailure(
        'That position cannot be given here. The Principal adds it.',
      );
    }
    final unique = roles.toSet().toList();
    if (unique.length > StaffRole.maxPerPerson) {
      throw const StaffManagementFailure(
        'A person can hold at most ${StaffRole.maxPerPerson} roles.',
      );
    }
    if (!application.verified) {
      throw const StaffManagementFailure(
        'This person has not confirmed their email yet.',
      );
    }
    await const VerificationGate().holdLazy(
      PendingType.applicationApprove,
      target: application.id,
      summary: () async => 'Approve ${application.name} as ${position.trim()}',
      payload: () => {
      'id': application.id,
      'name': application.name,
      'email': application.email,
      'phone': application.phone,
      'verified': application.verified,
      'position': position.trim(),
      'roles': [for (final r in roles) r.id],
      'addToList': addToList,
    },
    );
    try {
      final batch = _firestore.batch()
        ..set(_firestore.collection('staff').doc(application.id), {
          'name': application.name,
          'email': application.email,
          if (application.phone.trim().isNotEmpty)
            'phone': application.phone.trim(),
          'role': 'staffMember',
          'position': title,
          if (unique.isNotEmpty) 'roles': [for (final r in unique) r.id],
          'status': 'active',
          'createdAt': FieldValue.serverTimestamp(),
          'createdBy': uid,
        })
        ..delete(_ref(application.id));
      await batch.commit();
    } catch (e) {
      throw _mapError(e);
    }
  }

  /// Marks the application rejected, with a reason the applicant can read.
  Future<void> reject(String id, String reason) async {
    await ConnectivityGuard.requireOnline();
    final uid = _auth.currentUser?.uid;
    if (uid == null) {
      throw const UnauthorizedActionFailure('Please sign in again.');
    }
    final text = reason.trim();
    if (text.length < 2 || text.length > 200) {
      throw const StaffManagementFailure(
        'Give a short reason (2 to 200 characters).',
      );
    }
    await const VerificationGate().holdLazy(
      PendingType.applicationReject,
      target: id,
      summary: () async => 
        'Reject ${await recordLabel('staff_applications/$id')}',
      payload: () => {'id': id, 'reason': reason.trim()},
    );
    try {
      await _ref(id).update({
        'status': 'rejected',
        'rejectionReason': text,
        'decidedBy': uid,
        'decidedAt': FieldValue.serverTimestamp(),
      });
    } catch (e) {
      throw _mapError(e);
    }
  }

  /// The applicant corrects a rejected application and applies again.
  Future<void> reapply(
    String uid, {
    required String name,
    required String phone,
    required String position,
    required String description,
    required bool isOther,
  }) async {
    await ConnectivityGuard.requireOnline();
    if (StaffApplication.isSeniorTitle(position)) {
      throw const StaffManagementFailure(
        'That position cannot be applied for. The Principal adds it.',
      );
    }
    try {
      await _ref(uid).update({
        'name': name.trim(),
        'phone': phone.trim(),
        'position': position.trim(),
        'description': description.trim(),
        'isOther': isOther,
        'status': 'pending',
      });
      unawaited(announceApproval('application', uid));
    } catch (e) {
      throw _mapError(e);
    }
  }

  AppFailure _mapError(Object e) {
    if (e is AppFailure) return e;
    if (e is FirebaseException && e.code == 'permission-denied') {
      return const UnauthorizedActionFailure(
        'You cannot do that. Only the Principal or Deputy Principal approves '
        'applications.',
      );
    }
    return const StaffManagementFailure(
      'Could not complete that action. Please try again.',
    );
  }
}
