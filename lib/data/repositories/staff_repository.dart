import '../models/pending_action.dart';
import '../services/verification_gate.dart';
import 'dart:convert';
import 'dart:math';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:firebase_core/firebase_core.dart';
import '../../core/constants/staff_roles.dart';
import '../../core/constants/user_role.dart';
import '../../core/errors/app_failure.dart';
import '../../core/utils/phone_number.dart';
import '../models/staff_account.dart';
import '../services/connectivity_guard.dart';
import 'principal_action_repository.dart';
import '../../core/school/school_db.dart';

part 'staff_creation.dart';

/// Staff records; rules are the boundary. A second Firebase app creates logins
/// so the Principal stays signed in. Termination: AccountExitRepository.
class StaffRepository {
  static const _secondaryAppName = 'staff-creator';

  final FirebaseFirestore _firestore;
  final FirebaseAuth _auth;

  StaffRepository({
    FirebaseFirestore? firestore,
    FirebaseAuth? auth,
  })  : _firestore = firestore ?? SchoolDb.firestore,
        _auth = auth ?? FirebaseAuth.instance;

  CollectionReference<Map<String, dynamic>> get _staff =>
      _firestore.collection('staff');

  /// The signed-in user's own staff record, or null if they are not staff.
  /// [cacheFirst]: a restored session reads the saved copy, so it opens
  /// offline; the live watch then corrects it.
  Future<StaffAccount?> getStaffById(String uid,
      {bool cacheFirst = false}) async {
    final doc = await _read(_staff.doc(uid), cacheFirst);
    if (!doc.exists) return null;
    return StaffAccount.fromFirestore(doc);
  }

  /// Own record, live, so role changes apply.
  Stream<StaffAccount?> watchStaffById(String uid) {
    return _staff.doc(uid).snapshots().map(
          (doc) => doc.exists ? StaffAccount.fromFirestore(doc) : null,
        );
  }

  /// Saves the signed-in person's own phone number. The rules let anyone on
  /// the staff change this one field of their own record.
  Future<void> updateOwnPhone(String phone) async {
    await ConnectivityGuard.requireOnline();
    final uid = _auth.currentUser?.uid;
    if (uid == null) {
      throw const UnauthorizedActionFailure('Please sign in again.');
    }
    final error = validatePhone(phone);
    if (error != null) throw StaffManagementFailure(error);
    try {
      await _staff.doc(uid).update({
        'phone': phone.trim(),
        'updatedAt': FieldValue.serverTimestamp(),
        'updatedBy': uid,
      });
    } catch (e) {
      throw _mapWriteError(e);
    }
  }

  /// Sets exactly [roles]; rules limit who and what.
  Future<void> setRoles({
    required String staffId,
    required List<StaffRole> roles,
  }) async {
    await ConnectivityGuard.requireOnline();
    final uid = _auth.currentUser?.uid;
    if (uid == null) {
      throw const UnauthorizedActionFailure('Please sign in again.');
    }
    final unique = roles.toSet().toList();
    if (unique.length > StaffRole.maxPerPerson) {
      throw const StaffManagementFailure(
        'A person can hold at most ${StaffRole.maxPerPerson} roles.',
      );
    }
    await const VerificationGate().holdLazy(
      PendingType.staffRoles,
      target: staffId,
      summary: () async => 'Roles of ${await recordLabel('staff/$staffId')}',
      payload: () => {
      'staffId': staffId,
      'roles': [for (final r in roles) r.id],
    },
    );
    try {
      await _staff.doc(staffId).update({
        'roles': [for (final r in unique) r.id],
        'updatedAt': FieldValue.serverTimestamp(),
        'updatedBy': uid,
      });
    } catch (e) {
      throw _mapWriteError(e);
    }
  }

  /// All staff, newest first (Principal level).
  Stream<List<StaffAccount>> watchAllStaff() {
    return _staff.orderBy('createdAt', descending: true).snapshots().map(
          (snap) => snap.docs.map(StaffAccount.fromFirestore).toList(),
        );
  }

  /// The active Principal and Deputy: who the Registrar may ask to sign.
  Future<List<StaffAccount>> signers() async {
    try {
      final snap = await _staff
          .where('role', whereIn: [
            UserRole.principal.name,
            UserRole.deputyPrincipal.name,
          ])
          .where('status', isEqualTo: 'active')
          .get();
      return snap.docs.map(StaffAccount.fromFirestore).toList();
    } on FirebaseException {
      throw const UnknownFailure('Could not load who can sign. Try again.');
    }
  }

  /// A Registrar's or Bursar's own assistants: staff holding [role]. The
  /// query itself is what the rules check, so it must stay `array-contains`.
  Stream<List<StaffAccount>> watchAssistants(StaffRole role) {
    return _staff
        .where('roles', arrayContains: role.id)
        .snapshots()
        .map((snap) => snap.docs.map(StaffAccount.fromFirestore).toList());
  }

  /// Directors and the Principal: all a Director may list.
  Stream<List<StaffAccount>> watchDirectorsAndPrincipal() {
    return _staff
        .where('role', whereIn: [
          UserRole.director.name,
          UserRole.principal.name,
          UserRole.deputyPrincipal.name,
        ])
        .snapshots()
        .map((snap) => snap.docs.map(StaffAccount.fromFirestore).toList());
  }

  /// A Director corrects their own name.
  Future<void> updateOwnName(String name) async {
    await ConnectivityGuard.requireOnline();
    final uid = _auth.currentUser?.uid;
    if (uid == null) {
      throw const UnauthorizedActionFailure('Please sign in again.');
    }
    try {
      await _staff.doc(uid).update({
        'name': name.trim(),
        'updatedAt': FieldValue.serverTimestamp(),
        'updatedBy': uid,
      });
    } catch (e) {
      throw _mapWriteError(e);
    }
  }

  /// Sends (or re-sends) the set-your-password email to a staff member.
  Future<void> resendInvite(String email) async {
    await ConnectivityGuard.requireOnline();
    try {
      await _auth.sendPasswordResetEmail(email: email);
    } on FirebaseAuthException catch (e) {
      throw StaffManagementFailure(
        'The invite email could not be sent (${e.message ?? e.code}).',
      );
    }
  }

  /// Suspend or reactivate others (see rules).
  Future<void> setStatus({
    required String staffId,
    required StaffStatus status,
  }) async {
    await ConnectivityGuard.requireOnline();
    await const VerificationGate().holdLazy(
      PendingType.staffStatus,
      target: staffId,
      summary: () async => 
        '${status == StaffStatus.suspended ? 'Suspend' : 'Reactivate'} '
        '${await recordLabel('staff/$staffId')}',
      payload: () => {'staffId': staffId, 'status': status.name},
    );
    final uid = _auth.currentUser?.uid;
    if (uid == null) {
      throw const UnauthorizedActionFailure('Please sign in again.');
    }
    try {
      await _staff.doc(staffId).update({
        'status': status.name,
        'updatedAt': FieldValue.serverTimestamp(),
        'updatedBy': uid,
      });
    } catch (e) {
      throw _mapWriteError(e);
    }
  }

  /// Edit name and position only (see rules).
  Future<void> updateDetails({
    required String staffId,
    required String name,
    String? position,
  }) async {
    await ConnectivityGuard.requireOnline();
    final uid = _auth.currentUser?.uid;
    if (uid == null) {
      throw const UnauthorizedActionFailure('Please sign in again.');
    }
    final cleanName = name.trim();
    if (cleanName.length < 2 || cleanName.length > 100) {
      throw const StaffManagementFailure(
        'Enter the full name (2 to 100 characters).',
      );
    }
    final title = position?.trim();
    if (title != null && (title.length < 2 || title.length > 60)) {
      throw const StaffManagementFailure('Choose a position.');
    }
    await const VerificationGate().holdLazy(
      PendingType.staffDetails,
      target: staffId,
      summary: () async => 'Edit ${await recordLabel('staff/$staffId')}',
      payload: () => {
      'staffId': staffId,
      'name': name,
      'position': position,
    },
    );
    try {
      await _staff.doc(staffId).update({
        'name': cleanName,
        if (title != null) 'position': title,
        'updatedAt': FieldValue.serverTimestamp(),
        'updatedBy': uid,
      });
    } catch (e) {
      throw _mapWriteError(e);
    }
  }

  AppFailure _mapWriteError(Object e) {
    if (e is FirebaseException && e.code == 'permission-denied') {
      return const UnauthorizedActionFailure(
        'Only the Principal or Deputy Principal can do that.',
      );
    }
    if (e is AppFailure) return e;
    return const StaffManagementFailure(
      'Could not complete that action. Please try again.',
    );
  }

  Future<DocumentSnapshot<Map<String, dynamic>>> _read(
    DocumentReference<Map<String, dynamic>> ref,
    bool cacheFirst,
  ) async {
    if (cacheFirst) {
      try {
        final cached = await ref.get(const GetOptions(source: Source.cache));
        if (cached.exists) return cached;
      } on FirebaseException {
        // Nothing saved: ask the server.
      }
    }
    return ref.get();
  }
}
