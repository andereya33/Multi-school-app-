import '../models/pending_action.dart';
import '../services/verification_gate.dart';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';
import '../../core/errors/app_failure.dart';
import '../services/connectivity_guard.dart';
import '../../core/school/school_db.dart';

/// Whether staff and tutors may register themselves (`system/registration`).
/// No record means open. The rules refuse new tutor records and staff
/// applications while it is closed, so hiding the buttons is only a courtesy.
class RegistrationRepository {
  DocumentReference<Map<String, dynamic>> get _doc =>
      SchoolDb.firestore.collection('system').doc('registration');

  /// Missing or unreadable data counts as open.
  static bool isOpen(Map<String, dynamic>? data) => data?['open'] != false;

  /// Live state, for the Principal's switch.
  Stream<bool> watchOpen() => _doc.snapshots().map((s) => isOpen(s.data()));

  /// One read, for the screens that offer Register. A failed read counts as
  /// open: the rules decide, not this.
  Future<bool> fetchOpen() async {
    try {
      return isOpen((await _doc.get()).data());
    } on FirebaseException {
      return true;
    }
  }

  /// Like [fetchOpen], but null when the switch cannot be read (offline), so
  /// the entry screen can tell "open" from "could not check".
  Future<bool?> fetchOpenOrNull() async {
    try {
      return isOpen((await _doc.get()).data());
    } on FirebaseException {
      return null;
    }
  }

  /// Principal or Deputy only (rules).
  Future<void> setOpen(bool open) async {
    await ConnectivityGuard.requireOnline();
    await const VerificationGate().holdLazy(
      PendingType.registrationSwitch,
      target: 'registration',
      summary: () async => '${open ? 'Open' : 'Close'} self-registration',
      payload: () => {'open': open},
    );
    final uid = FirebaseAuth.instance.currentUser?.uid;
    if (uid == null) {
      throw const UnauthorizedActionFailure('Please sign in again.');
    }
    try {
      await _doc.set({
        'open': open,
        'changedBy': uid,
        'changedAt': FieldValue.serverTimestamp(),
      });
    } on FirebaseException {
      throw const UnknownFailure(
        'Could not change registration. Only the Principal or Deputy can.',
      );
    }
  }
}
